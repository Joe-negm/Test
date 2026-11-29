// ============================================================================
// Cambridge Math Arena — FULL APP.JS
// ============================================================================

const DEFAULT_SUPABASE_URL = "https://yktszhisgtrzggorhzwo.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlrdHN6aGlzZ3Ryemdnb3JoendvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ4MjYzOTAsImV4cCI6MjExMDQwMjM5MH0.jKaihUD8OoFyQe7hEF8VPytPQg6PfZx0ir6rNJqEwbE";
const STUDENT_EMAIL_DOMAIN = "student.cambridgemath.local";

let supabaseClient = null;
let studentSignupClient = null;
let currentUser = null;
let currentProfile = null;

let allTopics = [];
let allQuestions = [];
let mySolvedQuestionIds = new Set();
let pendingAnswerGroups = [];
let activeTopicId = null;
let teacherStudentsCache = [];
let globalStudentsCache = [];
let activeConversationId = null;
let unreadPollTimer = null;
let myClasses = [];

let activeChallengeId = null;
let challengeRoomInterval = null;
let challengePollInterval = null;
let challengeRealtimeChannel = null;
let cachedChallengeRow = null;
let classmateCache = [];
let summaryPollTimer = null;
let lastChallengeSignature = null;
let hasAutoFocusedOwn = false;

let activeCrosswordId = null;
let crosswordInterval = null;
let crosswordRealtime = null;
let cachedCwRow = null;
let cwQuestionsMap = new Map();

function getSupabaseConfig() {
  const url = DEFAULT_SUPABASE_URL || localStorage.getItem("cm_supabase_url") || "";
  const key = DEFAULT_SUPABASE_ANON_KEY || localStorage.getItem("cm_supabase_key") || "";
  return { url: url.trim(), key: key.trim() };
}
function initSupabase() {
  const { url, key } = getSupabaseConfig();
  const banner = document.getElementById("config-banner");
  if (!url || !key) { banner.classList.remove("hidden"); return false; }
  banner.classList.add("hidden");
  const { createClient } = window.supabase;
  supabaseClient = createClient(url, key);
  studentSignupClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return true;
}
document.addEventListener("DOMContentLoaded", async () => {
  bindStaticEvents();
  if (initSupabase()) await checkSessionAndBoot();
});

function showToast(message, type = "info") {
  const c = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = `toast ${type}`; el.textContent = message; c.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}
function usernameToEmail(u) {
  const clean = u.trim().toLowerCase().replace(/[^a-z0-9_.]/g, "");
  return { clean, email: `${clean}@${STUDENT_EMAIL_DOMAIN}` };
}
function isTeacherSubscriptionActive(p) {
  if (!p) return false;
  if (p.subscription_waived) return true;
  if (!p.trial_ends_at) return false;
  return new Date(p.trial_ends_at) > new Date();
}
function daysLeftInTrial(t) {
  if (!t) return 0;
  return Math.max(0, Math.ceil((new Date(t) - new Date()) / 86400000));
}
// Students with equal scores share a place (1,1,2,3...). List must be sorted by score, high to low.
function assignPlaces(list, key = "score") {
  let place = 0, prev;
  const out = list.map(s => { if (s[key] !== prev) { place++; prev = s[key]; } return { ...s, rank: place }; });
  const counts = {}; out.forEach(s => counts[s.rank] = (counts[s.rank] || 0) + 1);
  return out.map(s => ({ ...s, tied: counts[s.rank] > 1 }));
}
function placeWord(n) {
  if (n <= 3) return ["First", "Second", "Third"][n - 1];
  const v = n % 100, suf = ["th", "st", "nd", "rd"];
  return n + (suf[(v - 20) % 10] || suf[v] || suf[0]);
}
function formatRankMedal(r, tied) {
  const medal = { 1: "🥇 ", 2: "🥈 ", 3: "🥉 " }[r] || "";
  return `<strong>${medal}#${r}</strong>${tied ? ` <span class="tied-tag">tied</span>` : ""}`;
}
function fmtDate(iso) {
  return new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

// Helper to render avatars in the UI
function renderAvatarHtml(profile, size = 40) {
  const name = profile?.full_name || "?";
  const initials = name.split(" ").map(p => p[0]).filter(Boolean).join("").slice(0, 2).toUpperCase() || "?";
  const url = profile?.avatar_url;
  const inner = url ? `<img src="${escapeHtml(url)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />` : `<span style="display:grid;place-items:center;width:100%;height:100%;background:var(--blue);color:#fff;border-radius:50%;font-size:${Math.max(11, Math.round(size * 0.4))}px;font-weight:800;">${initials}</span>`;
  return `<span style="display:inline-block;width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;flex-shrink:0;">${inner}</span>`;
}

async function callAiGrade(questionId, answers) {
  const { data: sessionData } = await supabaseClient.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) return null;
  const cfg = getSupabaseConfig();
  try {
    const resp = await fetch(`${cfg.url}/functions/v1/ai-grade`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}`, "apikey": cfg.key },
      body: JSON.stringify({ question_id: questionId, student_answers: answers }),
    });
    if (!resp.ok) {
      console.error("[ai-grade] HTTP", resp.status, await resp.text().catch(() => ""));
      return { failed: true, status: resp.status };
    }
    return await resp.json();
  } catch (err) { console.error("[ai-grade] network error", err); return { failed: true, status: 0 }; }
}

async function callAiGradeExplanation(questionId, answers, explanation) {
  const { data: sessionData } = await supabaseClient.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) return { failed: true, status: 401 };
  const cfg = getSupabaseConfig();
  try {
    const resp = await fetch(`${cfg.url}/functions/v1/ai-grade-explanation`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}`, "apikey": cfg.key },
      body: JSON.stringify({ question_id: questionId, student_answers: answers, explanation }),
    });
    if (!resp.ok) { console.error("[ai-grade-explanation] HTTP", resp.status, await resp.text().catch(() => "")); return { failed: true, status: resp.status }; }
    return await resp.json();
  } catch (err) { console.error("[ai-grade-explanation] network error", err); return { failed: true, status: 0 }; }
}

async function checkSessionAndBoot() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) { showAuthView(); return; }
  currentUser = session.user;
  const { data: profile, error } = await supabaseClient.from("profiles").select("*").eq("id", currentUser.id).single();
  if (error || !profile) {
    showToast("Could not load profile.", "error");
    await supabaseClient.auth.signOut();
    showAuthView();
    return;
  }
  currentProfile = profile;
  await bootRoleWorkspace();
}
function showAuthView() {
  currentUser = null; currentProfile = null;
  if (unreadPollTimer) clearInterval(unreadPollTimer);
  document.getElementById("auth-section").classList.remove("hidden");
  document.getElementById("app-section").classList.add("hidden");
}
async function bootRoleWorkspace() {
  document.getElementById("auth-section").classList.add("hidden");
  document.getElementById("app-section").classList.remove("hidden");

  const roleBadge = document.getElementById("header-role-badge");
  roleBadge.textContent = currentProfile.role.toUpperCase();
  roleBadge.className = `badge badge-${currentProfile.role}`;
  document.getElementById("header-user-name").textContent = currentProfile.full_name;
  document.getElementById("header-school-badge").textContent = currentProfile.school_name || (currentProfile.role === "owner" ? "Platform Owner" : "");

  const scorePill = document.getElementById("header-score-badge");
  if (currentProfile.role === "student") {
    scorePill.textContent = `${currentProfile.score} pts`;
    scorePill.classList.remove("hidden");
  } else scorePill.classList.add("hidden");

  const nav = document.getElementById("main-nav");
  let tabs = [];
  if (currentProfile.role === "owner") {
    tabs = [
      { id: "owner-schools", label: "🏢 Schools" },
      { id: "owner-questions", label: "🖼️ Questions" },
      { id: "owner-teachers", label: "👩‍🏫 Teachers" },
      { id: "feed", label: "📣 Feed" },
      { id: "ai-grading", label: "🧠 AI Grading" },
      { id: "certificates", label: "🏆 Certificates" },
      { id: "global-dashboard", label: "🌍 Global" },
    ];
  } else if (currentProfile.role === "teacher") {
    tabs = [
      { id: "teacher-class", label: "🏫 Class Dashboard" },
      { id: "teacher-topics", label: "📚 Topics" },
      { id: "feed", label: "📣 Feed" },
      { id: "ai-grading", label: "🧠 AI" },
      { id: "certificates", label: "🏆 Certs" },
      { id: "global-dashboard", label: "🌍 Global" },
    ];
  } else {
    tabs = [
      { id: "student-practice", label: "📐 Practice" },
      { id: "challenges", label: "⚔️ Challenges" },
      { id: "feed", label: "📣 Feed" },
      { id: "class-dashboard", label: "🏫 Class" },
      { id: "certificates", label: "🏆 Certs" },
      { id: "global-dashboard", label: "🌍 Global" },
    ];
  }
  nav.innerHTML = tabs.map((t, i) => `<button class="nav-btn ${i === 0 ? "active" : ""}" data-view="${t.id}">${t.label}</button>`).join("");
  nav.querySelectorAll(".nav-btn").forEach(btn => btn.addEventListener("click", () => switchWorkspaceView(btn.dataset.view)));

  await switchWorkspaceView(tabs[0].id);
  refreshUnreadBadge();
  if (unreadPollTimer) clearInterval(unreadPollTimer);
  unreadPollTimer = setInterval(refreshUnreadBadge, 30000);
}
async function switchWorkspaceView(viewId) {
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === viewId));
  document.querySelectorAll(".view-panel").forEach(p => p.classList.toggle("hidden", p.id !== `view-${viewId}`));

  if (viewId === "owner-schools") await loadOwnerSchoolsView();
  if (viewId === "owner-questions") await loadOwnerQuestionsView();
  if (viewId === "owner-teachers") await loadOwnerTeachersView();
  if (viewId === "feed") await loadFeedView();
  if (viewId === "ai-grading") await loadAiGradingLog();
  if (viewId === "teacher-class") await loadTeacherClassView();
  if (viewId === "teacher-topics") await loadTeacherTopicsView();
  if (viewId === "student-practice") await loadStudentPracticeView();
  if (viewId === "challenges") await loadChallengesView();
  if (viewId === "class-dashboard") await loadStudentClassDashboard();
  if (viewId === "global-dashboard") await loadGlobalDashboard();
  if (viewId === "certificates") await loadCertificatesView();

  const regenBtn = document.getElementById("owner-regenerate-certificates-btn");
  if (regenBtn) regenBtn.classList.toggle("hidden", !(currentProfile.role === "owner" && viewId === "certificates"));
  if (viewId !== "challenges" && summaryPollTimer) { clearInterval(summaryPollTimer); summaryPollTimer = null; }
}

function bindStaticEvents() {
  document.querySelectorAll(".auth-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".auth-tab").forEach(t => t.classList.remove("active"));
      document.querySelectorAll(".auth-form").forEach(f => f.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`${tab.dataset.authTab}-form`).classList.add("active");
    });
  });
  const openConfig = () => {
    const { url, key } = getSupabaseConfig();
    document.getElementById("supabase-url-input").value = url;
    document.getElementById("supabase-key-input").value = key;
    document.getElementById("config-modal").classList.remove("hidden");
  };
  document.getElementById("open-config-btn").addEventListener("click", openConfig);
  document.getElementById("auth-config-trigger").addEventListener("click", openConfig);
  document.getElementById("close-config-modal").addEventListener("click", () => document.getElementById("config-modal").classList.add("hidden"));

  document.getElementById("config-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    localStorage.setItem("cm_supabase_url", document.getElementById("supabase-url-input").value.trim());
    localStorage.setItem("cm_supabase_key", document.getElementById("supabase-key-input").value.trim());
    document.getElementById("config-modal").classList.add("hidden");
    if (initSupabase()) { showToast("Connected!", "success"); await checkSessionAndBoot(); }
  });
  document.getElementById("student-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!supabaseClient) return showToast("Connect Supabase first.", "error");
    const { clean, email } = usernameToEmail(document.getElementById("student-username").value);
    if (!clean) return showToast("Enter a valid username.", "error");
    const { error } = await supabaseClient.auth.signInWithPassword({ email, password: document.getElementById("student-password").value });
    if (error) return showToast("Invalid username or password.", "error");
    showToast("Welcome back!", "success");
    await checkSessionAndBoot();
  });
  document.getElementById("staff-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!supabaseClient) return showToast("Connect Supabase first.", "error");
    const { error } = await supabaseClient.auth.signInWithPassword({ email: document.getElementById("staff-email").value.trim(), password: document.getElementById("staff-password").value });
    if (error) return showToast(error.message, "error");
    showToast("Signed in!", "success");
    await checkSessionAndBoot();
  });
  document.getElementById("teacher-signup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!supabaseClient) return showToast("Connect Supabase first.", "error");
    const { data, error } = await supabaseClient.auth.signUp({
      email: document.getElementById("teacher-email").value.trim(),
      password: document.getElementById("teacher-password").value,
      options: { data: { role: "teacher", full_name: document.getElementById("teacher-name").value.trim(), school_name: document.getElementById("teacher-school").value.trim() } },
    });
    if (error) return showToast(error.message, "error");
    if (data.session) { showToast("Created! Trial active.", "success"); await checkSessionAndBoot(); }
    else showToast("Check email or disable confirmation.", "info");
  });
  document.getElementById("logout-btn").addEventListener("click", async () => {
    await supabaseClient.auth.signOut();
    showToast("Signed out.", "info");
    showAuthView();
  });

  document.getElementById("create-post-form")?.addEventListener("submit", handleCreatePost);
  document.getElementById("post-image-file")?.addEventListener("change", (e) => {
    const file = e.target.files[0];
    const wrap = document.getElementById("post-image-preview-wrap");
    if (!file) return wrap.classList.add("hidden");
    document.getElementById("post-image-preview").src = URL.createObjectURL(file);
    wrap.classList.remove("hidden");
  });

  document.getElementById("create-school-form")?.addEventListener("submit", handleCreateSchool);

  document.getElementById("q-image-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    const wrap = document.getElementById("q-image-preview-wrap");
    if (!file) return wrap.classList.add("hidden");
    document.getElementById("q-image-preview").src = URL.createObjectURL(file);
    wrap.classList.remove("hidden");
  });
  document.getElementById("add-answer-group-btn").addEventListener("click", () => {
    const raw = document.getElementById("new-group-values").value.trim();
    if (!raw) return;
    const values = raw.split(",").map(s => s.trim()).filter(Boolean);
    if (!values.length) return;
    pendingAnswerGroups.push({ values });
    document.getElementById("new-group-values").value = "";
    renderAnswerGroups();
  });
  document.getElementById("new-group-values").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); document.getElementById("add-answer-group-btn").click(); }
  });
  document.getElementById("add-topic-form").addEventListener("submit", handleOwnerCreateTopic);
  document.getElementById("add-question-form").addEventListener("submit", handleOwnerPublishQuestion);
  document.getElementById("owner-questions-filter-topic").addEventListener("change", renderOwnerQuestions);

  document.getElementById("create-student-form").addEventListener("submit", handleTeacherCreateStudent);
  document.getElementById("teacher-class-search").addEventListener("input", renderTeacherClassTable);

  const excelBtn = document.getElementById("export-excel-btn");
  const pdfBtn = document.getElementById("export-pdf-btn");
  if (excelBtn) excelBtn.addEventListener("click", exportClassDashboardExcel);
  if (pdfBtn) pdfBtn.addEventListener("click", exportClassDashboardPDF);

  const regenBtn = document.getElementById("owner-regenerate-certificates-btn");
  if (regenBtn) {
    regenBtn.addEventListener("click", async () => {
      if (!confirm("Generate certificates now?")) return;
      regenBtn.disabled = true; regenBtn.textContent = "Generating…";
      try {
        const { data, error } = await supabaseClient.rpc("generate_weekly_certificates_now");
        if (error) throw error;
        showToast(`Generated ${data ?? 0} certificate(s).`, "success");
        await loadCertificatesView();
      } catch (err) { showToast(err.message || "Failed.", "error"); }
      finally { regenBtn.disabled = false; regenBtn.textContent = "🔄 Regenerate"; }
    });
  }

  document.getElementById("back-to-topics-btn").addEventListener("click", () => {
    activeTopicId = null;
    document.getElementById("student-topic-questions-area").classList.add("hidden");
    document.getElementById("student-topics-grid").classList.remove("hidden");
  });
  document.getElementById("student-q-filter").addEventListener("change", renderStudentTopicQuestions);
  document.getElementById("global-search").addEventListener("input", renderGlobalLeaderboard);

  document.getElementById("close-image-modal").addEventListener("click", () => document.getElementById("image-modal").classList.add("hidden"));
  document.querySelector("#image-modal .modal-backdrop").addEventListener("click", () => document.getElementById("image-modal").classList.add("hidden"));

  document.getElementById("inbox-btn").addEventListener("click", openInbox);
  document.getElementById("close-inbox-modal").addEventListener("click", () => document.getElementById("inbox-modal").classList.add("hidden"));
  document.querySelector("#inbox-modal .modal-backdrop").addEventListener("click", () => document.getElementById("inbox-modal").classList.add("hidden"));
  document.getElementById("inbox-send-form").addEventListener("submit", handleInboxSend);

  document.getElementById("challenge-classmate-search")?.addEventListener("input", renderClassmateList);
  document.getElementById("close-challenge-room")?.addEventListener("click", closeChallengeRoom);
  document.querySelector("#challenge-room-modal .modal-backdrop")?.addEventListener("click", closeChallengeRoom);
  document.getElementById("close-crossword-modal")?.addEventListener("click", closeCrosswordRoom);
  document.querySelector("#crossword-modal .modal-backdrop")?.addEventListener("click", closeCrosswordRoom);

  renderAnswerGroups();
}
function openImageZoom(url) {
  document.getElementById("modal-img").src = url;
  document.getElementById("image-modal").classList.remove("hidden");
}
window.openImageZoom = openImageZoom;

// --- ANSWER GROUPS ---
function renderAnswerGroups() {
  const c = document.getElementById("answer-groups-container");
  if (!c) return;
  if (!pendingAnswerGroups.length) { c.innerHTML = `<p class="muted" style="font-size:0.85rem;margin:0 0 4px;">No answer groups yet.</p>`; return; }
  c.innerHTML = pendingAnswerGroups.map((g, i) => `
    <div class="answer-group-item">
      <span class="required-badge">SLOT ${i + 1}</span>
      ${g.values.map(v => `<span class="answer-chip">${escapeHtml(v)}</span>`).join(" ")}
      <button type="button" class="btn btn-danger btn-sm" onclick="removeAnswerGroup(${i})" style="margin-left:auto;">×</button>
    </div>`).join("");
}
window.removeAnswerGroup = (i) => { pendingAnswerGroups.splice(i, 1); renderAnswerGroups(); };

// --- OWNER: SCHOOL MANAGEMENT ---
async function loadOwnerSchoolsView() {
  const tbody = document.getElementById("owner-schools-tbody");
  tbody.innerHTML = `<tr><td colspan="4" class="muted">Loading…</td></tr>`;
  
  const [schoolsRes, teachersRes, studentsRes] = await Promise.all([
    supabaseClient.from("schools").select("*").order("name"),
    supabaseClient.from("profiles").select("school_id").eq("role", "teacher"),
    supabaseClient.from("profiles").select("school_id").eq("role", "student")
  ]);
  
  const schools = schoolsRes.data || [];
  const tCounts = {};
  (teachersRes.data || []).forEach(t => { if (t.school_id) tCounts[t.school_id] = (tCounts[t.school_id] || 0) + 1; });
  const sCounts = {};
  (studentsRes.data || []).forEach(s => { if (s.school_id) sCounts[s.school_id] = (sCounts[s.school_id] || 0) + 1; });
  
  if (!schools.length) { tbody.innerHTML = `<tr><td colspan="4" class="muted">No schools yet.</td></tr>`; return; }
  
  tbody.innerHTML = schools.map(s => `
    <tr>
      <td><strong>${escapeHtml(s.name)}</strong></td>
      <td>${tCounts[s.id] || 0}</td>
      <td>${sCounts[s.id] || 0}</td>
      <td>
        <button class="btn btn-danger btn-sm" onclick="deleteSchool('${s.id}')">Delete</button>
      </td>
    </tr>
  `).join("");
}

async function handleCreateSchool(e) {
  e.preventDefault();
  const name = document.getElementById("new-school-name").value.trim();
  if (!name) return;
  const { error } = await supabaseClient.rpc("create_school", { p_name: name });
  if (error) return showToast(error.message, "error");
  showToast("School created!", "success");
  e.target.reset();
  await loadOwnerSchoolsView();
}
window.deleteSchool = async (id) => {
  if (!confirm("Delete this school? Teachers and students will be unlinked.")) return;
  const { error } = await supabaseClient.from("schools").delete().eq("id", id);
  if (error) return showToast(error.message, "error");
  showToast("School deleted.", "info");
  await loadOwnerSchoolsView();
};

// --- SHARED: FEED ---
async function loadFeedView() {
  const container = document.getElementById("feed-posts-list");
  container.innerHTML = `<p class="muted">Loading feed…</p>`;

  if (currentProfile.role === "student") {
    const { data: prof } = await supabaseClient.from("profiles").select("questions_solved").eq("id", currentProfile.id).single();
    if (prof) currentProfile.questions_solved = prof.questions_solved;

    const { data: myPosts } = await supabaseClient.from("posts").select("id").eq("author_id", currentProfile.id);
    const postCount = (myPosts || []).length;
    const credits = Math.floor(currentProfile.questions_solved / 10) - postCount;
    
    document.getElementById("create-post-card").classList.remove("hidden");
    const label = document.getElementById("post-credits-label");
    const btn = document.getElementById("submit-post-btn");
    
    if (credits > 0) {
      label.innerHTML = `<strong>You have ${credits} post(s) available!</strong> (Earn 1 post every 10 questions solved).`;
      btn.disabled = false;
    } else {
      const nextAt = (postCount + 1) * 10;
      const needed = nextAt - currentProfile.questions_solved;
      label.textContent = `You need to solve ${needed} more question(s) to earn a new post.`;
      btn.disabled = true;
    }
  } else {
    document.getElementById("create-post-card").classList.add("hidden");
  }

  const { data, error } = await supabaseClient
    .from("posts")
    .select(`id, content, image_url, created_at, author:profiles(id, full_name, avatar_url, role)`)
    .order("created_at", { ascending: false });

  if (error) { container.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`; return; }
  if (!data || !data.length) { container.innerHTML = `<p class="muted">No posts yet.</p>`; return; }

  container.innerHTML = data.map(post => {
    const isAuthor = currentProfile.id === post.author.id;
    const isTeacher = currentProfile.role === "teacher" && post.author.role === "student";
    const canDelete = currentProfile.role === "owner" || isAuthor || isTeacher;

    return `
      <div class="card mb-md post-card">
        <div class="post-header">
          ${renderAvatarHtml(post.author, 40)}
          <div>
            <strong>${escapeHtml(post.author.full_name)}</strong>
            <div class="muted" style="font-size:0.8rem;">${fmtDate(post.created_at)}</div>
          </div>
          ${canDelete ? `<button class="btn btn-danger btn-sm" style="margin-left:auto;" onclick="deletePost('${post.id}')">Delete</button>` : ""}
        </div>
        ${post.content ? `<div class="post-content" style="margin-top:0.75rem;">${escapeHtml(post.content)}</div>` : ""}
        ${post.image_url ? `<img src="${escapeHtml(post.image_url)}" class="post-image" style="max-width:100%; border-radius:8px; margin-top:0.75rem; cursor:zoom-in;" onclick="openImageZoom('${escapeHtml(post.image_url)}')" />` : ""}
      </div>`;
  }).join("");
}

async function handleCreatePost(e) {
  e.preventDefault();
  const btn = document.getElementById("submit-post-btn");
  btn.disabled = true; btn.textContent = "Posting...";
  
  const content = document.getElementById("post-content").value.trim();
  const file = document.getElementById("post-image-file").files[0];
  
  if (!content && !file) {
    showToast("Add some text or an image.", "error");
    btn.disabled = false; btn.textContent = "Post";
    return;
  }
  
  try {
    let imageUrl = null;
    if (file) {
      const ext = file.name.split(".").pop() || "png";
      const path = `${currentProfile.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabaseClient.storage.from("post-images").upload(path, file);
      if (upErr) throw upErr;
      const { data: urlData } = supabaseClient.storage.from("post-images").getPublicUrl(path);
      imageUrl = urlData.publicUrl;
    }
    
    const { error } = await supabaseClient.rpc("create_post", { p_content: content || null, p_image_url: imageUrl });
    if (error) throw error;
    
    showToast("Posted successfully!", "success");
    document.getElementById("create-post-form").reset();
    document.getElementById("post-image-preview-wrap").classList.add("hidden");
    await loadFeedView();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false; btn.textContent = "Post";
  }
}

window.deletePost = async (id) => {
  if (!confirm("Delete this post?")) return;
  const { error } = await supabaseClient.rpc("delete_post", { p_post_id: id });
  if (error) return showToast(error.message, "error");
  showToast("Post deleted.", "info");
  await loadFeedView();
};

// --- OWNER: QUESTIONS ---
async function loadOwnerQuestionsView() {
  const [topicsRes, questionsRes, answersRes] = await Promise.all([
    supabaseClient.from("topics").select("*").order("name"),
    supabaseClient.from("questions").select("*").order("created_at", { ascending: false }),
    supabaseClient.from("question_answers").select("*"),
  ]);
  allTopics = topicsRes.data || [];
  const answerMap = new Map((answersRes.data || []).map(a => [a.question_id, a.answer_groups || []]));
  allQuestions = (questionsRes.data || []).map(q => ({ ...q, answer_groups: answerMap.get(q.id) || [] }));

  document.getElementById("q-topic").innerHTML = allTopics.map(t => `<option value="${t.id}">${escapeHtml(t.icon)} ${escapeHtml(t.name)}</option>`).join("");
  document.getElementById("owner-questions-filter-topic").innerHTML = `<option value="all">All Topics</option>` + allTopics.map(t => `<option value="${t.id}">${escapeHtml(t.icon)} ${escapeHtml(t.name)}</option>`).join("");

  document.getElementById("owner-topics-list").innerHTML = allTopics.map(t => `
    <div class="topic-mini-item">
      <div><strong>${escapeHtml(t.icon)} ${escapeHtml(t.name)}</strong><div class="muted">${escapeHtml(t.stage_group)}</div></div>
      <button class="btn btn-danger btn-sm" onclick="deleteTopic('${t.id}')">Delete</button>
    </div>`).join("");

  renderOwnerQuestions();
}
async function handleOwnerCreateTopic(e) {
  e.preventDefault();
  const { error } = await supabaseClient.from("topics").insert({ name: document.getElementById("topic-name").value.trim(), icon: document.getElementById("topic-icon").value.trim() || "📐", stage_group: document.getElementById("topic-stage").value.trim(), description: document.getElementById("topic-desc").value.trim() });
  if (error) return showToast(error.message, "error");
  showToast("Topic created!", "success");
  e.target.reset(); document.getElementById("topic-icon").value = "📏"; document.getElementById("topic-stage").value = "Primary & Lower Secondary";
  await loadOwnerQuestionsView();
}
window.deleteTopic = async (id) => {
  if (!confirm("Delete topic and all its questions?")) return;
  const { error } = await supabaseClient.from("topics").delete().eq("id", id);
  if (error) return showToast(error.message, "error");
  showToast("Deleted.", "info");
  await loadOwnerQuestionsView();
};

async function handleOwnerPublishQuestion(e) {
  e.preventDefault();
  if (!pendingAnswerGroups.length) return showToast("Add at least one answer group.", "error");
  const file = document.getElementById("q-image-file").files[0];
  if (!file) return showToast("Choose a question image.", "error");
  const needsExp = document.getElementById("q-requires-explanation").checked;
  const keyPoints = document.getElementById("q-explanation-points").value.trim();
  if (needsExp && !keyPoints) return showToast("Write the key points a correct explanation must include.", "error");
  const btn = document.getElementById("publish-question-btn");
  btn.disabled = true; btn.textContent = "Uploading...";
  try {
    const ext = file.name.split(".").pop() || "png";
    const path = `questions/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
    const { error: upErr } = await supabaseClient.storage.from("question-images").upload(path, file, { cacheControl: "3600", upsert: false });
    if (upErr) throw upErr;
    const { data: urlData } = supabaseClient.storage.from("question-images").getPublicUrl(path);
    const { error: rpcErr } = await supabaseClient.rpc("owner_create_question", {
      p_topic_id: document.getElementById("q-topic").value,
      p_title: document.getElementById("q-title").value.trim(),
      p_stage: document.getElementById("q-stage").value,
      p_image_url: urlData.publicUrl,
      p_points: Number(document.getElementById("q-points").value) || 10,
      p_answer_groups: pendingAnswerGroups,
      p_require_multi: pendingAnswerGroups.length > 1,
      p_allow_ai_grading: document.getElementById("q-allow-ai-grading").checked || needsExp,
      p_requires_explanation: needsExp,
      p_explanation_key_points: needsExp ? keyPoints : null,
    });
    if (rpcErr) throw rpcErr;
    showToast("Question published!", "success");
    e.target.reset(); pendingAnswerGroups = []; renderAnswerGroups();
    document.getElementById("q-explanation-points").classList.add("hidden");
    document.getElementById("q-image-preview-wrap").classList.add("hidden");
    await loadOwnerQuestionsView();
  } catch (err) {
    showToast(err.message || "Publish failed.", "error");
  } finally {
    btn.disabled = false; btn.textContent = "Publish Question";
  }
}
function renderOwnerQuestions() {
  const fid = document.getElementById("owner-questions-filter-topic").value;
  const map = new Map(allTopics.map(t => [t.id, t]));
  const filtered = fid === "all" ? allQuestions : allQuestions.filter(q => q.topic_id === fid);
  const c = document.getElementById("owner-questions-list");
  if (!filtered.length) { c.innerHTML = `<p class="muted">No questions yet.</p>`; return; }
  c.innerHTML = filtered.map(q => {
    const topic = map.get(q.topic_id);
    const groups = (q.answer_groups || []).map((g, i) => `
      <div class="group-preview-row">
        <span class="required-badge">SLOT ${i + 1}</span>
        ${(g.values || []).map(v => `<span class="answer-chip">${escapeHtml(v)}</span>`).join(" ")}
      </div>`).join("");
    return `
      <div class="question-card">
        <div class="question-img-box" onclick="openImageZoom('${escapeHtml(q.image_url)}')"><img src="${escapeHtml(q.image_url)}" alt="${escapeHtml(q.title)}" /></div>
        <div class="question-body">
          <div class="question-meta">
            <span class="stage-tag">${escapeHtml(q.stage)}</span>
            <span class="points-tag">${q.points} pts</span>
            ${q.allow_ai_grading ? `<span class="stage-tag" style="background:#fef3c7;color:#92400e;">AI-graded</span>` : ""}
          </div>
          <strong>${escapeHtml(q.title)}</strong>
          <small class="muted">${topic ? escapeHtml(topic.name) : ""}</small>
          <div class="group-preview">${groups}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
            <button class="btn btn-outline btn-sm" onclick="toggleAiGrading('${q.id}', ${!q.allow_ai_grading})">${q.allow_ai_grading ? "Disable AI" : "Enable AI"}</button>
            <button class="btn btn-danger btn-sm" onclick="deleteQuestion('${q.id}')">Delete</button>
          </div>
        </div>
      </div>`;
  }).join("");
}
window.toggleAiGrading = async (id, allow) => {
  const { error } = await supabaseClient.from("questions").update({ allow_ai_grading: allow }).eq("id", id);
  if (error) return showToast(error.message, "error");
  showToast(allow ? "AI enabled." : "AI disabled.", "success");
  await loadOwnerQuestionsView();
};
window.deleteQuestion = async (id) => {
  if (!confirm("Delete question?")) return;
  const { error } = await supabaseClient.from("questions").delete().eq("id", id);
  if (error) return showToast(error.message, "error");
  showToast("Deleted.", "info");
  await loadOwnerQuestionsView();
};

// --- OWNER: TEACHERS ---
async function loadOwnerTeachersView() {
  const { data: profiles, error } = await supabaseClient.from("profiles").select("*").in("role", ["teacher", "student"]).order("created_at", { ascending: false });
  if (error) return showToast(error.message, "error");
  const teachers = (profiles || []).filter(p => p.role === "teacher");
  const students = (profiles || []).filter(p => p.role === "student");
  const counts = {}; students.forEach(s => { counts[s.teacher_id] = (counts[s.teacher_id] || 0) + 1; });

  document.getElementById("owner-stat-teachers").textContent = teachers.length;
  document.getElementById("owner-stat-waived").textContent = teachers.filter(t => t.subscription_waived).length;
  document.getElementById("owner-stat-students").textContent = students.length;

  const tbody = document.getElementById("owner-teachers-tbody");
  if (!teachers.length) { tbody.innerHTML = `<tr><td colspan="6" class="muted">No teachers.</td></tr>`; return; }
  tbody.innerHTML = teachers.map(t => {
    const days = daysLeftInTrial(t.trial_ends_at);
    const badge = t.subscription_waived ? `<span class="badge badge-success">Waived</span>` : days > 0 ? `<span class="badge badge-warning">Trial ${days}d</span>` : `<span class="badge badge-danger">Expired</span>`;
    return `
      <tr>
        <td><strong>${escapeHtml(t.full_name)}</strong><br/><small class="muted">${escapeHtml(t.email || "")}</small></td>
        <td>${escapeHtml(t.school_name || "—")}</td>
        <td>${counts[t.id] || 0}</td>
        <td>${t.trial_ends_at ? new Date(t.trial_ends_at).toLocaleDateString() : "—"}</td>
        <td>${badge}</td>
        <td><button class="btn btn-sm ${t.subscription_waived ? "btn-outline" : "btn-amber"}" onclick="toggleWaiveSubscription('${t.id}', ${!t.subscription_waived})">${t.subscription_waived ? "Revoke" : "Waive"}</button></td>
      </tr>`;
  }).join("");
}
window.toggleWaiveSubscription = async (id, waive) => {
  const { error } = await supabaseClient.from("profiles").update({ subscription_waived: waive }).eq("id", id);
  if (error) return showToast(error.message, "error");
  showToast(waive ? "Waived!" : "Removed.", "success");
  await loadOwnerTeachersView();
};

async function loadAiGradingLog() {
  const tbody = document.getElementById("ai-grading-log-tbody");
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="8" class="muted">Loading…</td></tr>`;
  const { data, error } = await supabaseClient.rpc("get_ai_grading_log", { p_limit: 200 });
  if (error) { tbody.innerHTML = `<tr><td colspan="8" class="muted">${escapeHtml(error.message)}</td></tr>`; return; }
  if (!data || !data.length) { tbody.innerHTML = `<tr><td colspan="8" class="muted">No AI gradings yet.</td></tr>`; return; }
  tbody.innerHTML = data.map(g => `
    <tr>
      <td>${fmtDate(g.created_at)}</td>
      <td>${escapeHtml(g.student_name)}</td>
      <td>${escapeHtml(g.question_title)}</td>
      <td><code style="font-size:0.78rem;">${escapeHtml(JSON.stringify(g.submitted_answers))}</code></td>
      <td>${g.is_correct ? `<span class="badge badge-success">✅ Correct</span>` : `<span class="badge badge-danger">❌ Wrong</span>`}</td>
      <td>${g.confidence != null ? Math.round(g.confidence * 100) + "%" : "—"}</td>
      <td class="hint-cell">${escapeHtml(g.reason || "")}</td>
      <td>${g.consumed ? "✔" : "—"}</td>
    </tr>`).join("");
}

// --- TEACHER: CLASS MANAGEMENT ---
async function loadTeacherClassView() {
  const { data: fresh } = await supabaseClient.from("profiles").select("*").eq("id", currentProfile.id).single();
  if (fresh) currentProfile = fresh;
  const school = document.getElementById("new-student-school");
  if (!school.value) school.value = currentProfile.school_name || "";

  const banner = document.getElementById("teacher-trial-banner");
  const active = isTeacherSubscriptionActive(currentProfile);
  const days = daysLeftInTrial(currentProfile.trial_ends_at);
  if (currentProfile.subscription_waived) { banner.className = "trial-banner trial-waived"; banner.innerHTML = `<span>✅ Fee Waived</span>`; }
  else if (active) { banner.className = "trial-banner trial-active"; banner.innerHTML = `<span>🎁 Trial: <strong>${days} day(s)</strong> left</span>`; }
  else { banner.className = "trial-banner trial-expired"; banner.innerHTML = `<span>⚠️ Trial expired.</span>`; }
  document.getElementById("create-student-btn").disabled = !active;

  const { data: classes } = await supabaseClient.from("classes").select("*").eq("teacher_id", currentProfile.id);
  myClasses = classes || [];
  document.getElementById("teacher-classes-list").innerHTML = myClasses.length 
    ? myClasses.map(c => `<div class="topic-mini-item"><div><strong>${escapeHtml(c.name)}</strong></div><button class="btn btn-danger btn-sm" onclick="deleteClass('${c.id}')">Delete</button></div>`).join("")
    : `<p class="muted" style="font-size:0.85rem;">No classes yet. Create one to group your students.</p>`;

  const { data: students, error } = await supabaseClient.from("profiles").select("*").eq("role", "student").eq("teacher_id", currentProfile.id).order("score", { ascending: false });
  if (error) return showToast(error.message, "error");
  teacherStudentsCache = students || [];
  const count = teacherStudentsCache.length;
  const total = teacherStudentsCache.reduce((a, s) => a + (s.score || 0), 0);
  document.getElementById("teacher-stat-count").textContent = count;
  document.getElementById("teacher-stat-avg").textContent = count ? Math.round(total / count) : 0;
  document.getElementById("teacher-stat-top").textContent = count ? teacherStudentsCache[0].score : 0;
  renderTeacherClassTable();
}

window.promptCreateClass = async () => {
  const name = prompt("Enter class name (e.g. Year 5 Maths):");
  if (!name) return;
  const { error } = await supabaseClient.rpc("create_class", { p_name: name });
  if (error) return showToast(error.message, "error");
  showToast("Class created!", "success");
  await loadTeacherClassView();
};

window.deleteClass = async (id) => {
  if (!confirm("Delete this class? Students will be unassigned.")) return;
  const { error } = await supabaseClient.from("classes").delete().eq("id", id);
  if (error) return showToast(error.message, "error");
  showToast("Class deleted.", "info");
  await loadTeacherClassView();
};

window.changeStudentClass = async (studentId, classId) => {
  const { error } = await supabaseClient.rpc("change_student_class", { p_student_id: studentId, p_class_id: classId || null });
  if (error) return showToast(error.message, "error");
  showToast("Student assigned to class.", "success");
  const s = teacherStudentsCache.find(x => x.id === studentId);
  if (s) s.class_id = classId || null;
};

function renderTeacherClassTable() {
  const q = document.getElementById("teacher-class-search").value.trim().toLowerCase();
  const tbody = document.getElementById("teacher-class-tbody");
  const ranked = assignPlaces(teacherStudentsCache);
  const filtered = q ? ranked.filter(s => s.full_name.toLowerCase().includes(q) || (s.username || "").toLowerCase().includes(q)) : ranked;
  
  if (!filtered.length) { tbody.innerHTML = `<tr><td colspan="7" class="muted">No students.</td></tr>`; return; }
  
  tbody.innerHTML = filtered.map(s => {
    const classOptions = myClasses.map(c => `<option value="${c.id}" ${s.class_id === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("");
    return `
      <tr>
        <td>${formatRankMedal(s.rank, s.tied)}</td>
        <td>${escapeHtml(s.full_name)}</td>
        <td><code>${escapeHtml(s.username || "")}</code></td>
        <td>
          <select class="select-inline" style="padding:0.2rem; font-size:0.8rem;" onchange="changeStudentClass('${s.id}', this.value)">
            <option value="">No Class</option>
            ${classOptions}
          </select>
        </td>
        <td>${s.questions_solved}</td>
        <td><strong>${s.score} pts</strong></td>
        <td class="table-actions">
          <button class="btn btn-outline btn-sm" onclick="openInboxWith('${s.id}')">💬</button>
          <button class="btn btn-danger btn-sm" onclick="deleteStudent('${s.id}', '${escapeHtml(s.full_name).replace(/'/g, "\\'")}')">Delete</button>
        </td>
      </tr>`;
  }).join("");
}

window.deleteStudent = async (id, name) => {
  if (!confirm(`Delete student "${name}"?`)) return;
  const { error } = await supabaseClient.rpc("teacher_delete_student", { p_student_id: id });
  if (error) return showToast(error.message, "error");
  showToast("Deleted.", "success");
  await loadTeacherClassView();
};

async function handleTeacherCreateStudent(e) {
  e.preventDefault();
  if (!isTeacherSubscriptionActive(currentProfile)) return showToast("Trial expired.", "error");
  const { clean, email } = usernameToEmail(document.getElementById("new-student-username").value);
  if (clean.length < 3) return showToast("Username 3+ chars.", "error");
  const btn = document.getElementById("create-student-btn");
  btn.disabled = true; btn.textContent = "Creating...";
  try {
    const { data: existing } = await supabaseClient.from("profiles").select("id").eq("username", clean).maybeSingle();
    if (existing) throw new Error(`Username "${clean}" taken.`);
    const { error } = await studentSignupClient.auth.signUp({
      email,
      password: document.getElementById("new-student-password").value,
      options: { data: { role: "student", full_name: document.getElementById("new-student-name").value.trim(), username: clean, school_name: document.getElementById("new-student-school").value.trim(), teacher_id: currentProfile.id, school_id: currentProfile.school_id } },
    });
    if (error) throw error;
    showToast(`Student created! Username: ${clean}`, "success");
    e.target.reset(); document.getElementById("new-student-school").value = currentProfile.school_name || "";
    await loadTeacherClassView();
  } catch (err) { showToast(err.message || "Create failed.", "error"); }
  finally { btn.disabled = false; btn.textContent = "Create Student"; }
}

async function loadTeacherTopicsView() {
  const tbody = document.getElementById("teacher-topics-tbody");
  const { data, error } = await supabaseClient.rpc("teacher_topic_stats");
  if (error) { tbody.innerHTML = `<tr><td colspan="4" class="muted">${escapeHtml(error.message)}</td></tr>`; return; }
  if (!data || !data.length) { tbody.innerHTML = `<tr><td colspan="4" class="muted">No topics.</td></tr>`; return; }
  tbody.innerHTML = data.map(t => `<tr><td><strong>${escapeHtml(t.topic_icon)} ${escapeHtml(t.topic_name)}</strong></td><td>${escapeHtml(t.topic_stage_group)}</td><td>${t.question_count}</td><td>${t.solved_by_class}</td></tr>`).join("");
}

// --- STUDENT: PRACTICE ---
async function loadStudentPracticeView() {
  const [topicsRes, qRes, attRes, profRes, cntRes] = await Promise.all([
    supabaseClient.from("topics").select("*").order("name"),
    supabaseClient.from("questions").select("*").order("created_at", { ascending: true }),
    supabaseClient.from("student_attempts").select("question_id, is_correct").eq("student_id", currentProfile.id).eq("is_correct", true),
    supabaseClient.from("profiles").select("score, questions_solved").eq("id", currentProfile.id).single(),
    supabaseClient.rpc("get_slot_counts_for_questions", { p_question_ids: (await supabaseClient.from("questions").select("id")).data?.map(q => q.id) || [] }),
  ]);
  if (profRes.data) { currentProfile.score = profRes.data.score; currentProfile.questions_solved = profRes.data.questions_solved; }
  document.getElementById("student-my-score").textContent = currentProfile.score;
  document.getElementById("student-my-solved").textContent = currentProfile.questions_solved;
  document.getElementById("header-score-badge").textContent = `${currentProfile.score} pts`;

  const counts = new Map((cntRes.data || []).map(r => [r.question_id, Number(r.slot_count) || 0]));
  allTopics = topicsRes.data || [];
  allQuestions = (qRes.data || []).map(q => ({ ...q, slot_count: counts.get(q.id) || 0 }));
  mySolvedQuestionIds = new Set((attRes.data || []).map(a => a.question_id));
  renderStudentTopicsGrid();
  if (activeTopicId) renderStudentTopicQuestions();
}
function renderStudentTopicsGrid() {
  const grid = document.getElementById("student-topics-grid");
  if (!allTopics.length) { grid.innerHTML = `<p class="muted">No topics.</p>`; return; }
  grid.innerHTML = allTopics.map(t => {
    const tq = allQuestions.filter(q => q.topic_id === t.id);
    const solved = tq.filter(q => mySolvedQuestionIds.has(q.id)).length;
    return `<div class="topic-card" onclick="openStudentTopic('${t.id}')"><div class="topic-icon">${escapeHtml(t.icon)}</div><h3>${escapeHtml(t.name)}</h3><p>${escapeHtml(t.description || t.stage_group)}</p><div class="topic-progress"><span>${tq.length} Qs</span><span>✅ ${solved} Solved</span></div></div>`;
  }).join("");
}
window.openStudentTopic = (id) => {
  activeTopicId = id;
  const t = allTopics.find(x => x.id === id);
  document.getElementById("active-topic-heading").textContent = t ? `${t.icon} ${t.name}` : "Questions";
  document.getElementById("student-topics-grid").classList.add("hidden");
  document.getElementById("student-topic-questions-area").classList.remove("hidden");
  renderStudentTopicQuestions();
};
function renderStudentTopicQuestions() {
  const filter = document.getElementById("student-q-filter").value;
  let qs = allQuestions.filter(q => q.topic_id === activeTopicId);
  if (filter === "solved") qs = qs.filter(q => mySolvedQuestionIds.has(q.id));
  if (filter === "unsolved") qs = qs.filter(q => !mySolvedQuestionIds.has(q.id));
  const c = document.getElementById("student-questions-list");
  if (!qs.length) { c.innerHTML = `<p class="muted">No questions match.</p>`; return; }
  c.innerHTML = qs.map(q => {
    const solved = mySolvedQuestionIds.has(q.id);
    const slots = q.slot_count || 0;
    let inputs = "";
    if (slots > 0) {
      for (let i = 0; i < slots; i++) {
        inputs += `<label class="answer-slot-label">Answer #${i + 1}</label><input type="text" class="answer-slot" data-index="${i}" placeholder="Answer ${i + 1}" ${solved ? "disabled" : ""} />`;
      }
    } else {
      inputs = `<label class="answer-slot-label">Answer</label><input type="text" class="answer-slot" data-index="0" placeholder="Enter your answer..." ${solved ? "disabled" : ""} />`;
    }
    return `
      <div class="question-card ${solved ? "solved" : ""}" id="q-card-${q.id}">
        <div class="question-img-box" onclick="openImageZoom('${escapeHtml(q.image_url)}')"><img src="${escapeHtml(q.image_url)}" alt="${escapeHtml(q.title)}" /></div>
        <div class="question-body">
          <div class="question-meta">
            <span class="stage-tag">${escapeHtml(q.stage)}</span>
            <span class="points-tag">${solved ? "✅ Solved" : `+${q.points} pts`}</span>
            ${slots > 1 ? `<span class="stage-tag">${slots} answers</span>` : ""}
            ${q.requires_explanation ? `<span class="stage-tag" style="background:#dbeafe;color:#1e3a8a;">✍️ Explain</span>` : q.allow_ai_grading ? `<span class="stage-tag" style="background:#fef3c7;color:#92400e;">AI-checked</span>` : ""}
          </div>
          <strong>${escapeHtml(q.title)}</strong>
          <form class="student-answer-form" onsubmit="handleStudentSubmitAnswer(event, '${q.id}')">
            ${inputs}
            ${q.requires_explanation ? `<label class="answer-slot-label">Explain how you got your answer</label><textarea class="explanation-box" rows="3" placeholder="Write your explanation here…" ${solved ? "disabled" : ""}></textarea>` : ""}
            <button type="submit" class="btn btn-primary btn-sm" ${solved ? "disabled" : ""}>${solved ? "✅ Solved" : "Check"}</button>
          </form>
          <div id="feedback-${q.id}" class="attempt-feedback hidden"></div>
        </div>
      </div>`;
  }).join("");
}

window.handleStudentSubmitAnswer = async (e, questionId) => {
  e.preventDefault();
  const form = e.target;
  const feedback = document.getElementById(`feedback-${questionId}`);
  const inputs = Array.from(form.querySelectorAll("input.answer-slot"));
  const answers = inputs.map(i => i.value.trim());
  if (answers.some(a => !a)) return showToast("Fill in every answer box.", "error");
  const payload = JSON.stringify(answers);

  // "Explain your answer" questions: the AI checks the final answer AND the explanation
  const expBox = form.querySelector("textarea.explanation-box");
  if (expBox) {
    const explanation = expBox.value.trim();
    if (explanation.length < 15) return showToast("Please explain your answer in a sentence or two.", "error");
    feedback.classList.remove("hidden", "ok", "bad"); feedback.classList.add("bad");
    feedback.textContent = "🤖 Reading your explanation…";
    const ai = await callAiGradeExplanation(questionId, answers, explanation);
    if (!ai || ai.failed || !ai.ai_grading_id) {
      feedback.textContent = ai && ai.status === 429
        ? "⏳ Too many tries on this question. Please wait a while and try again."
        : `⚠️ AI grading is unavailable right now (error ${(ai && ai.status) || "network"}). Tell your teacher.`;
      return;
    }
    const { data: res, error: resErr } = await supabaseClient.rpc("submit_answer", { p_question_id: questionId, p_answer: payload, p_ai_grading_id: ai.ai_grading_id });
    if (resErr) return showToast(resErr.message, "error");
    if (res.is_correct) {
      onCorrectAnswer(questionId, form, feedback, res);
      if (ai.student_message) showToast(ai.student_message, "success");
      return;
    }
    feedback.textContent = `❌ ${ai.student_message || "Not quite right. Check your answer and explanation."}`;
    return;
  }

  const { data, error } = await supabaseClient.rpc("submit_answer", { p_question_id: questionId, p_answer: payload });
  if (error) return showToast(error.message, "error");

  feedback.classList.remove("hidden", "ok", "bad");
  if (data.is_correct) { onCorrectAnswer(questionId, form, feedback, data); return; }

  if (data.can_ai_grade) {
    feedback.classList.add("bad");
    feedback.textContent = "🤖 Checking if your answer means the same thing…";
    const ai = await callAiGrade(questionId, answers);
    if (ai && ai.is_correct) {
      const { data: retry, error: retryErr } = await supabaseClient.rpc("submit_answer", { p_question_id: questionId, p_answer: payload, p_ai_grading_id: ai.ai_grading_id });
      if (!retryErr && retry.is_correct) {
        onCorrectAnswer(questionId, form, feedback, retry);
        if (ai.reason) showToast(`AI accepted: ${ai.reason}`, "success");
        return;
      }
    }
    feedback.textContent = (ai && ai.failed)
      ? `⚠️ AI grading is unavailable right now (error ${ai.status || "network"}). Tell your teacher.`
      : "❌ Not quite right — the AI didn't find an equivalent answer.";
    return;
  }
  feedback.classList.add("bad");
  feedback.textContent = "❌ Not quite right — try again.";
};

function onCorrectAnswer(questionId, form, feedback, data) {
  mySolvedQuestionIds.add(questionId);
  currentProfile.score = data.new_score;
  currentProfile.questions_solved = data.questions_solved;
  document.getElementById("student-my-score").textContent = data.new_score;
  document.getElementById("student-my-solved").textContent = data.questions_solved;
  document.getElementById("header-score-badge").textContent = `${data.new_score} pts`;
  const card = document.getElementById(`q-card-${questionId}`);
  if (card) card.classList.add("solved");
  form.querySelectorAll("input").forEach(i => i.disabled = true);
  const btn = form.querySelector("button");
  if (btn) { btn.textContent = "✅ Solved"; btn.disabled = true; }
  feedback.classList.add("ok");
  feedback.textContent = data.points_awarded > 0 ? `🎉 Correct! +${data.points_awarded} points!` : `✅ Correct! (Already awarded)`;
  if (data.points_awarded > 0) showToast(`+${data.points_awarded} points!`, "success");
  renderStudentTopicsGrid();
}

async function loadStudentClassDashboard() {
  if (!currentProfile.teacher_id) { document.getElementById("student-class-tbody").innerHTML = `<tr><td colspan="5" class="muted">No teacher assigned.</td></tr>`; return; }
  
  let query = supabaseClient.from("profiles").select("*").eq("role", "student");
  if (currentProfile.class_id) {
    query = query.eq("class_id", currentProfile.class_id);
  } else if (currentProfile.teacher_id) {
    query = query.eq("teacher_id", currentProfile.teacher_id);
  }
  
  const [classRes, teacherRes] = await Promise.all([
    query.order("score", { ascending: false }),
    supabaseClient.from("profiles").select("full_name, school_name").eq("id", currentProfile.teacher_id).maybeSingle(),
  ]);
  const list = assignPlaces(classRes.data || []);
  if (teacherRes.data) document.getElementById("student-class-subtitle").textContent = `Teacher: ${teacherRes.data.full_name} • ${teacherRes.data.school_name || ""}`;
  const idx = list.findIndex(s => s.id === currentProfile.id);
  document.getElementById("student-class-rank-pill").textContent = idx >= 0 ? `Your Class Rank: #${list[idx].rank} of ${list.length}` : "Your Class Rank: #-";
  const tbody = document.getElementById("student-class-tbody");
  if (!list.length) { tbody.innerHTML = `<tr><td colspan="5" class="muted">No classmates.</td></tr>`; return; }
  tbody.innerHTML = list.map((s, i) => {
    const me = s.id === currentProfile.id;
    return `<tr class="${me ? "highlight-me" : ""}"><td>${formatRankMedal(s.rank, s.tied)}</td><td>${escapeHtml(s.full_name)} ${me ? `<span class="badge badge-student">You</span>` : ""}</td><td>${escapeHtml(s.school_name || "—")}</td><td>${s.questions_solved}</td><td><strong>${s.score} pts</strong></td></tr>`;
  }).join("");
}

async function loadGlobalDashboard() {
  const { data, error } = await supabaseClient.from("profiles").select("*").eq("role", "student").order("score", { ascending: false });
  if (error) return showToast(error.message, "error");
  globalStudentsCache = assignPlaces(data || []);
  renderGlobalPodium();
  renderGlobalLeaderboard();
}
function renderGlobalPodium() {
  const p = document.getElementById("global-podium");
  const top = globalStudentsCache.filter(s => s.rank <= 3);
  if (!top.length) { p.innerHTML = ""; return; }
  const medals = { 1: "🥇", 2: "🥈", 3: "🥉" };
  p.innerHTML = top.map(s => `<div class="podium-card rank-${s.rank}">${renderAvatarHtml(s, 72)}<div class="podium-medal">${medals[s.rank]}</div><h4>#${s.rank} ${escapeHtml(s.full_name)}${s.tied ? ` <span class="tied-tag">tied</span>` : ""}</h4><div class="muted">${escapeHtml(s.school_name || "")}</div><div class="podium-score">${s.score} pts</div><small class="muted">${s.questions_solved} solved</small></div>`).join("");
}
function renderGlobalLeaderboard() {
  const q = document.getElementById("global-search").value.trim().toLowerCase();
  const tbody = document.getElementById("global-leaderboard-tbody");
  const filtered = q ? globalStudentsCache.filter(s => s.full_name.toLowerCase().includes(q) || (s.school_name || "").toLowerCase().includes(q)) : globalStudentsCache;
  if (!filtered.length) { tbody.innerHTML = `<tr><td colspan="5" class="muted">No students.</td></tr>`; return; }
  tbody.innerHTML = filtered.map(s => {
    const me = currentProfile && s.id === currentProfile.id;
    return `<tr class="${me ? "highlight-me" : ""}"><td>${formatRankMedal(s.rank, s.tied)}</td><td>${escapeHtml(s.full_name)} ${me ? `<span class="badge badge-student">You</span>` : ""}</td><td>${escapeHtml(s.school_name || "—")}</td><td>${s.questions_solved}</td><td><strong>${s.score} pts</strong></td></tr>`;
  }).join("");
}

// --- INBOX / DMS ---
async function refreshUnreadBadge() {
  if (!currentProfile) return;
  try {
    const { data } = await supabaseClient.rpc("unread_message_count");
    const n = Number(data) || 0;
    const badge = document.getElementById("inbox-badge");
    if (n > 0) { badge.textContent = n; badge.style.display = "inline-block"; }
    else badge.style.display = "none";
  } catch {}
}
async function fetchContacts() {
  const role = currentProfile.role;
  if (role === "owner") { const { data } = await supabaseClient.from("profiles").select("*").in("role", ["teacher", "student"]).order("full_name"); return data || []; }
  if (role === "teacher") {
    const [studRes, ownerRes] = await Promise.all([supabaseClient.from("profiles").select("*").eq("role", "student").eq("teacher_id", currentProfile.id).order("full_name"), supabaseClient.from("profiles").select("*").eq("role", "owner")]);
    return [...(studRes.data || []), ...(ownerRes.data || [])];
  }
  const ids = [currentProfile.teacher_id].filter(Boolean); if (!ids.length) return [];
  const { data } = await supabaseClient.from("profiles").select("*").in("id", ids); return data || [];
}
async function openInbox() {
  document.getElementById("inbox-modal").classList.remove("hidden");
  document.getElementById("inbox-empty-hint").style.display = "block";
  activeConversationId = null;
  await renderContacts(); await renderThread();
}
async function openInboxWith(contactId) {
  document.getElementById("inbox-modal").classList.remove("hidden");
  activeConversationId = contactId;
  await renderContacts(); await renderThread();
}
async function renderContacts() {
  const list = await fetchContacts();
  let unreadMap = new Map();
  try { const { data: unreadRows } = await supabaseClient.rpc("unread_per_sender"); (unreadRows || []).forEach(r => unreadMap.set(r.sender_id, Number(r.unread_count) || 0)); } catch {}
  const c = document.getElementById("inbox-contact-list");
  if (!list.length) { c.innerHTML = `<p class="muted" style="font-size:0.85rem;">No contacts.</p>`; return; }
  c.innerHTML = list.map(u => {
    const isActive = u.id === activeConversationId;
    const unread = unreadMap.get(u.id) || 0;
    const badge = unread > 0 ? `<span class="contact-unread-dot">${unread}</span>` : "";
    const roleIcon = u.role === "owner" ? " 👑" : u.role === "teacher" ? " 👩‍🏫" : "";
    return `<button class="inbox-contact ${isActive ? "active" : ""} ${unread > 0 && !isActive ? "unread" : ""}" onclick="selectContact('${u.id}')">${escapeHtml(u.full_name)}${roleIcon}${badge}</button>`;
  }).join("");
}
window.selectContact = async (id) => {
  activeConversationId = id;
  await renderContacts(); await renderThread();
  await supabaseClient.rpc("mark_conversation_read", { p_other_id: id });
  refreshUnreadBadge();
};
async function renderThread() {
  const thread = document.getElementById("inbox-thread");
  if (!activeConversationId) { thread.innerHTML = `<p class="muted" style="font-size:0.85rem;">Select a contact.</p>`; document.getElementById("inbox-empty-hint").style.display = "none"; return; }
  document.getElementById("inbox-empty-hint").style.display = "none";
  const { data, error } = await supabaseClient.rpc("get_conversation", { p_other_id: activeConversationId });
  if (error) { thread.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`; return; }
  if (!data || !data.length) { thread.innerHTML = `<p class="muted" style="font-size:0.85rem;">No messages yet.</p>`; return; }
  thread.innerHTML = data.map(m => {
    const me = m.sender_id === currentProfile.id;
    return `<div class="msg-row ${me ? "me" : "them"}"><div><div class="msg-bubble">${escapeHtml(m.body)}</div><div class="msg-meta">${fmtDate(m.created_at)}</div></div></div>`;
  }).join("");
  thread.scrollTop = thread.scrollHeight;
}
async function handleInboxSend(e) {
  e.preventDefault();
  if (!activeConversationId) return showToast("Select a contact first.", "error");
  const input = document.getElementById("inbox-input"); const body = input.value.trim(); if (!body) return;
  const { error } = await supabaseClient.rpc("send_message", { p_recipient_id: activeConversationId, p_body: body });
  if (error) return showToast(error.message, "error");
  input.value = ""; await renderThread();
}

// --- CHALLENGES ---
async function loadChallengesView() {
  await refreshChallengeSummary();
  const { data: classmates } = await supabaseClient.from("profiles").select("id, full_name, username, school_name, score").eq("role", "student").eq("teacher_id", currentProfile.teacher_id).neq("id", currentProfile.id).order("full_name");
  classmateCache = classmates || [];
  renderClassmateList();
  if (summaryPollTimer) clearInterval(summaryPollTimer);
  summaryPollTimer = setInterval(refreshChallengeSummary, 3000);
}
function renderClassmateList() {
  const input = document.getElementById("challenge-classmate-search"); if (!input) return;
  const query = (input.value || "").toLowerCase();
  const filtered = classmateCache.filter(c => c.full_name.toLowerCase().includes(query) || (c.username || "").toLowerCase().includes(query));
  const container = document.getElementById("classmates-list"); if (!container) return;
  if (!filtered.length) { container.innerHTML = `<p class="muted">No classmates yet.</p>`; return; }
  container.innerHTML = filtered.map(c => {
    const initials = c.full_name.split(" ").map(p => p[0]).join("").slice(0, 2).toUpperCase();
    return `<div class="classmate-card"><div class="classmate-avatar">${escapeHtml(initials)}</div><div class="classmate-info"><strong>${escapeHtml(c.full_name)}</strong><small>${escapeHtml(c.username || "")} • ${c.score} pts</small></div><button class="btn btn-primary btn-sm" onclick="startChallenge('${c.id}')">⚔️</button></div>`;
  }).join("");
}
window.startChallenge = async (opponentId) => {
  if (!confirm("Send challenge invitation?")) return;
  const { error } = await supabaseClient.rpc("create_challenge", { p_opponent_id: opponentId });
  if (error) return showToast(error.message, "error");
  showToast("Challenge sent!", "success");
  await refreshChallengeSummary();
};
async function refreshChallengeSummary() {
  const myId = currentProfile.id;
  const { data: incomingRows } = await supabaseClient.from("challenges").select("id, challenger_id, created_at").eq("opponent_id", myId).eq("status", "pending").order("created_at", { ascending: false });
  const { data: activeRows } = await supabaseClient.from("challenges").select("id, challenger_id, opponent_id, round_started_at").or(`challenger_id.eq.${myId},opponent_id.eq.${myId}`).eq("status", "active").order("round_started_at", { ascending: false });
  const { data: historyRows } = await supabaseClient.from("challenges").select("id, status, challenger_id, opponent_id, challenger_points, opponent_points, completed_at, created_at").or(`challenger_id.eq.${myId},opponent_id.eq.${myId}`).in("status", ["completed", "declined", "cancelled"]).order("created_at", { ascending: false }).limit(50);

  const { data: cwIncoming } = await supabaseClient.from("crossword_challenges").select("id, challenger_id, created_at").eq("opponent_id", myId).eq("status", "pending");
  const { data: cwActive } = await supabaseClient.from("crossword_challenges").select("id, challenger_id, opponent_id, round_started_at").or(`challenger_id.eq.${myId},opponent_id.eq.${myId}`).eq("status", "active");
  const { data: cwHistory } = await supabaseClient.from("crossword_challenges").select("id, challenger_id, opponent_id, winner_id, created_at").or(`challenger_id.eq.${myId},opponent_id.eq.${myId}`).eq("status", "completed").order("created_at", { ascending: false }).limit(10);

  const allIds = new Set();
  (incomingRows || []).forEach(r => allIds.add(r.challenger_id));
  (activeRows || []).forEach(r => { allIds.add(r.challenger_id); allIds.add(r.opponent_id); });
  (historyRows || []).forEach(r => { allIds.add(r.challenger_id); allIds.add(r.opponent_id); });
  (cwIncoming || []).forEach(r => allIds.add(r.challenger_id));
  (cwActive || []).forEach(r => { allIds.add(r.challenger_id); allIds.add(r.opponent_id); });
  (cwHistory || []).forEach(r => { allIds.add(r.challenger_id); allIds.add(r.opponent_id); });

  let profileMap = new Map();
  if (allIds.size > 0) { const { data: profs } = await supabaseClient.from("profiles").select("id, full_name").in("id", Array.from(allIds)); (profs || []).forEach(p => profileMap.set(p.id, p)); }
  window.profileMapGlobal = profileMap;

  const incCard = document.getElementById("incoming-challenges-card"); const incList = document.getElementById("incoming-challenges-list");
  if (incCard && incList) {
    let html = "";
    if (incomingRows && incomingRows.length) {
      incCard.classList.remove("hidden");
      html += incomingRows.map(c => `<div class="incoming-challenge-row"><strong>${escapeHtml(profileMap.get(c.challenger_id)?.full_name || "Classmate")} challenges you (1v1)!</strong><div style="display:flex;gap:6px;"><button class="btn btn-primary btn-sm" onclick="acceptChallenge('${c.id}')">✅ Accept</button><button class="btn btn-outline btn-sm" onclick="declineChallenge('${c.id}')">❌ Decline</button></div></div>`).join("");
    }
    if (cwIncoming && cwIncoming.length) {
      incCard.classList.remove("hidden");
      html += cwIncoming.map(c => `<div class="incoming-challenge-row" style="background:#e0f2fe;border-color:#38bdf8;"><strong>🏁 ${escapeHtml(profileMap.get(c.challenger_id)?.full_name || "Classmate")} challenged you to a CROSSWORD RACE!</strong><div style="display:flex;gap:6px;"><button class="btn btn-primary btn-sm" onclick="acceptCrossword('${c.id}')">✅ Accept</button><button class="btn btn-outline btn-sm" onclick="declineCrossword('${c.id}')">❌ Decline</button></div></div>`).join("");
    }
    incList.innerHTML = html;
    if (!html) incCard.classList.add("hidden");
  }

  const actCard = document.getElementById("active-challenges-card"); const actList = document.getElementById("active-challenges-list");
  if (actCard && actList) {
    let html = "";
    if (activeRows && activeRows.length) {
      actCard.classList.remove("hidden");
      html += activeRows.map(c => `<div class="active-challenge-row"><strong>⚔️ vs ${escapeHtml(profileMap.get(c.challenger_id === myId ? c.opponent_id : c.challenger_id)?.full_name || "Classmate")}</strong><button class="btn btn-primary btn-sm" onclick="openChallengeRoom('${c.id}')">🚪 Enter</button></div>`).join("");
    }
    if (cwActive && cwActive.length) {
      actCard.classList.remove("hidden");
      html += cwActive.map(c => `<div class="active-challenge-row cw-row"><strong>🏁 Crossword vs ${escapeHtml(profileMap.get(c.challenger_id === myId ? c.opponent_id : c.challenger_id)?.full_name || "Classmate")}</strong><button class="btn btn-amber btn-sm" onclick="openCrosswordRoom('${c.id}')">🚪 Enter Grid</button></div>`).join("");
    }
    actList.innerHTML = html;
    if (!html) actCard.classList.add("hidden");
  }

  const tbody = document.getElementById("challenge-history-tbody");
  if (tbody) {
    if ((!historyRows || !historyRows.length) && (!cwHistory || !cwHistory.length)) {
      tbody.innerHTML = `<tr><td colspan="5" class="muted">No past challenges.</td></tr>`;
    } else {
      let html = "";
      if (historyRows) {
        html += historyRows.map(c => {
          const iAm = c.challenger_id === myId; const opp = iAm ? c.opponent_id : c.challenger_id; const myPts = iAm ? c.challenger_points : c.opponent_points; const theirPts = iAm ? c.opponent_points : c.challenger_points;
          let badge = c.status === "declined" ? `<span class="badge badge-warning">Declined</span>` : c.status === "cancelled" ? `<span class="badge badge-danger">Cancelled</span>` : myPts > theirPts ? `<span class="badge badge-success">🥇 Win</span>` : theirPts > myPts ? `<span class="badge badge-danger">Loss</span>` : `<span class="badge badge-warning">Draw</span>`;
          return `<tr><td>${fmtDate(c.created_at)}</td><td>${escapeHtml(profileMap.get(opp)?.full_name || "—")} (1v1)</td><td><strong>${myPts}</strong></td><td>${theirPts}</td><td>${badge}</td></tr>`;
        }).join("");
      }
      if (cwHistory) {
        html += cwHistory.map(c => {
          const iAm = c.challenger_id === myId; const opp = iAm ? c.opponent_id : c.challenger_id;
          let badge = c.winner_id === myId ? `<span class="badge badge-success">🥇 Win</span>` : `<span class="badge badge-danger">Loss</span>`;
          return `<tr><td>${fmtDate(c.created_at)}</td><td>${escapeHtml(profileMap.get(opp)?.full_name || "—")} (Crossword)</td><td colspan="2" class="muted text-center">—</td><td>${badge}</td></tr>`;
        }).join("");
      }
      tbody.innerHTML = html;
    }
  }
}

window.acceptChallenge = async (challengeId) => { const { error } = await supabaseClient.rpc("accept_challenge", { p_challenge_id: challengeId }); if (error) return showToast(error.message, "error"); await openChallengeRoom(challengeId); };
window.declineChallenge = async (challengeId) => { await supabaseClient.from("challenges").update({ status: 'declined' }).eq("id", challengeId); await refreshChallengeSummary(); };

window.openChallengeRoom = async function (challengeId) {
  activeChallengeId = challengeId; lastChallengeSignature = null; hasAutoFocusedOwn = false;
  document.getElementById("challenge-room-modal").classList.remove("hidden");
  await refreshChallengeRoom();
  if (challengeRoomInterval) clearInterval(challengeRoomInterval);
  challengeRoomInterval = setInterval(tickChallengeTimer, 100);
  if (challengeRealtimeChannel) await supabaseClient.removeChannel(challengeRealtimeChannel);
  challengeRealtimeChannel = supabaseClient.channel(`challenge-${challengeId}`).on("postgres_changes", { event: "UPDATE", schema: "public", table: "challenges", filter: `id=eq.${challengeId}` }, () => refreshChallengeRoom()).subscribe();
  if (challengePollInterval) clearInterval(challengePollInterval);
  challengePollInterval = setInterval(refreshChallengeRoom, 2000);
};
window.closeChallengeRoom = async function () {
  document.getElementById("challenge-room-modal").classList.add("hidden");
  if (challengeRoomInterval) { clearInterval(challengeRoomInterval); challengeRoomInterval = null; }
  if (challengePollInterval) { clearInterval(challengePollInterval); challengePollInterval = null; }
  if (challengeRealtimeChannel) { await supabaseClient.removeChannel(challengeRealtimeChannel); challengeRealtimeChannel = null; }
  activeChallengeId = null; cachedChallengeRow = null; lastChallengeSignature = null; hasAutoFocusedOwn = false;
  await refreshChallengeSummary();
};

async function refreshChallengeRoom() {
  if (!activeChallengeId) return; const myId = currentProfile.id;
  const { data: row, error } = await supabaseClient.from("challenges").select("*").eq("id", activeChallengeId).single();
  if (error || !row) return; cachedChallengeRow = row;
  const isChallenger = row.challenger_id === myId;
  const myQId = isChallenger ? row.challenger_question_id : row.opponent_question_id;
  const oppQId = isChallenger ? row.opponent_question_id : row.challenger_question_id;
  const myResult = isChallenger ? row.challenger_result : row.opponent_result;
  const oppResult = isChallenger ? row.opponent_result : row.challenger_result;
  const myStealResult = isChallenger ? row.challenger_steal_result : row.opponent_steal_result;
  const myPoints = isChallenger ? row.challenger_points : row.opponent_points;
  const oppPoints = isChallenger ? row.opponent_points : row.challenger_points;
  const signature = JSON.stringify({ status: row.status, myResult, oppResult, myStealResult, myPoints, oppPoints, winner: row.winner_id, myQId, oppQId });
  if (signature === lastChallengeSignature) return;
  lastChallengeSignature = signature;

  const prevOwnInputs = Array.from(document.querySelectorAll("#challenge-my-question .challenge-answer-slot")); const prevOwnValues = prevOwnInputs.map(i => i.value);
  const prevOwnFocusIdx = (() => { const a = document.activeElement; return a && a.classList.contains("challenge-answer-slot") ? parseInt(a.dataset.index) : -1; })();
  const prevStealInputs = Array.from(document.querySelectorAll("#challenge-steal-question .challenge-steal-answer-slot")); const prevStealValues = prevStealInputs.map(i => i.value);
  const prevStealFocusIdx = (() => { const a = document.activeElement; return a && a.classList.contains("challenge-steal-answer-slot") ? parseInt(a.dataset.index) : -1; })();

  const { data: profs } = await supabaseClient.from("profiles").select("id, full_name").in("id", [row.challenger_id, row.opponent_id]);
  const profileMap = new Map((profs || []).map(p => [p.id, p]));
  const qIds = [myQId, oppQId].filter(Boolean); let qMap = new Map(); let slotMap = new Map();
  if (qIds.length) {
    const [qsRes, slotRes] = await Promise.all([supabaseClient.from("questions").select("id, title, image_url, points, allow_ai_grading").in("id", qIds), supabaseClient.rpc("get_slot_counts_for_questions", { p_question_ids: qIds })]);
    (qsRes.data || []).forEach(q => qMap.set(q.id, q)); (slotRes.data || []).forEach(r => slotMap.set(r.question_id, Number(r.slot_count) || 0));
  }
  const myQ = qMap.get(myQId); const oppQ = qMap.get(oppQId); const mySlots = slotMap.get(myQId) ?? 0; const oppSlots = slotMap.get(oppQId) ?? 0;
  const oppId = isChallenger ? row.opponent_id : row.challenger_id;

  document.getElementById("challenger-name").textContent = "You"; document.getElementById("challenger-points").textContent = `${myPoints} pts`; document.getElementById("opponent-name").textContent = profileMap.get(oppId)?.full_name || "Opponent"; document.getElementById("opponent-points").textContent = `${oppPoints} pts`;

  const qArea = document.getElementById("challenge-my-question");
  if (row.status !== "active") { qArea.innerHTML = `<p class="muted">Challenge not active.</p>`; }
  else if (myResult) {
    let badge = myResult === "correct" ? `<span class="badge badge-success">✅ Correct (+${myQ?.points || 0} pts)</span>` : myResult === "wrong" ? `<span class="badge badge-danger">❌ Wrong</span>` : `<span class="badge badge-warning">⏱️ Timeout</span>`;
    qArea.innerHTML = `<p>${badge}</p>`;
  } else if (myQ) {
    const slots = mySlots > 0 ? mySlots : 1; let inputsHtml = "";
    for (let i = 0; i < slots; i++) { inputsHtml += `<label class="answer-slot-label">Answer #${i + 1}</label><input type="text" class="answer-slot challenge-answer-slot" data-index="${i}" placeholder="Answer ${i + 1}" required autocomplete="off" />`; }
    qArea.innerHTML = `
      <div class="question-meta" style="margin-bottom:0.5rem;">
        <span class="stage-tag">${escapeHtml(myQ.title)}</span><span class="points-tag">+${myQ.points} pts</span>
        ${slots > 1 ? `<span class="stage-tag">${slots} answers</span>` : ""}
        ${myQ.allow_ai_grading ? `<span class="stage-tag" style="background:#fef3c7;color:#92400e;">AI</span>` : ""}
      </div>
      <img class="challenge-question-img" src="${escapeHtml(myQ.image_url)}" onclick="openImageZoom('${escapeHtml(myQ.image_url)}')" />
      <form class="challenge-answer-form" onsubmit="submitChallengeOwnAnswer(event)"><div style="display:flex;flex-direction:column;gap:0.5rem;width:100%;">${inputsHtml}<button type="submit">Submit</button></div></form>`;
    const newInputs = qArea.querySelectorAll(".challenge-answer-slot");
    newInputs.forEach((inp, i) => { if (prevOwnValues[i] !== undefined) inp.value = prevOwnValues[i]; });
    if (prevOwnFocusIdx >= 0 && newInputs[prevOwnFocusIdx]) { newInputs[prevOwnFocusIdx].focus(); }
    else if (!hasAutoFocusedOwn && newInputs[0]) { setTimeout(() => newInputs[0]?.focus(), 80); hasAutoFocusedOwn = true; }
  } else { qArea.innerHTML = `<p class="muted">No question.</p>`; }

  const stealArea = document.getElementById("challenge-steal-area"); const stealQArea = document.getElementById("challenge-steal-question");
  const canSteal = oppResult && oppResult !== "correct" && !myStealResult && row.status === "active" && myResult;
  if (canSteal && oppQ) {
    stealArea.classList.remove("hidden"); document.getElementById("challenge-steal-desc").textContent = `${profileMap.get(oppId)?.full_name || "Opponent"} missed. Solve to steal +${oppQ.points} points!`;
    const slots = oppSlots > 0 ? oppSlots : 1; let inputsHtml = "";
    for (let i = 0; i < slots; i++) { inputsHtml += `<label class="answer-slot-label">Answer #${i + 1}</label><input type="text" class="answer-slot challenge-steal-answer-slot" data-index="${i}" placeholder="Answer ${i + 1}" required autocomplete="off" />`; }
    stealQArea.innerHTML = `
      <div class="question-meta" style="margin-bottom:0.5rem;">
        <span class="stage-tag">${escapeHtml(oppQ.title)}</span><span class="points-tag">+${oppQ.points} pts</span>
        ${slots > 1 ? `<span class="stage-tag">${slots} answers</span>` : ""}
      </div>
      <img class="challenge-question-img" src="${escapeHtml(oppQ.image_url)}" onclick="openImageZoom('${escapeHtml(oppQ.image_url)}')" />
      <form class="challenge-answer-form" onsubmit="submitChallengeStealAnswer(event)"><div style="display:flex;flex-direction:column;gap:0.5rem;width:100%;">${inputsHtml}<button type="submit">⚡ Steal</button></div></form>`;
    const newInputs = stealQArea.querySelectorAll(".challenge-steal-answer-slot");
    newInputs.forEach((inp, i) => { if (prevStealValues[i] !== undefined) inp.value = prevStealValues[i]; });
    if (prevStealFocusIdx >= 0 && newInputs[prevStealFocusIdx]) { newInputs[prevStealFocusIdx].focus(); }
  } else { stealArea.classList.add("hidden"); }

  const resultBanner = document.getElementById("challenge-result-banner");
  if (row.status === "completed") {
    resultBanner.classList.remove("hidden", "win", "loss", "draw");
    if (row.winner_id === myId) { resultBanner.classList.add("win"); resultBanner.textContent = `🏆 Won! ${myPoints} vs ${oppPoints}`; }
    else if (!row.winner_id) { resultBanner.classList.add("draw"); resultBanner.textContent = `🤝 Draw — ${myPoints} vs ${oppPoints}`; }
    else { resultBanner.classList.add("loss"); resultBanner.textContent = `❌ Lost — ${myPoints} vs ${oppPoints}`; }
  } else { resultBanner.classList.add("hidden"); }

  if (row.status === "active") {
    const bothOwnDone = row.challenger_result && row.opponent_result;
    const chDone = row.challenger_result === "correct" || row.challenger_steal_result;
    const opDone = row.opponent_result === "correct" || row.opponent_steal_result;
    if (bothOwnDone && chDone && opDone) { await supabaseClient.rpc("finalize_challenge", { p_challenge_id: activeChallengeId }); }
  }
}

function tickChallengeTimer() {
  if (!cachedChallengeRow || cachedChallengeRow.status !== "active") return;
  const startedMs = new Date(cachedChallengeRow.round_started_at).getTime(); const durationMs = (cachedChallengeRow.round_duration_sec || 60) * 1000;
  const remaining = Math.max(0, durationMs - (Date.now() - startedMs));
  const el = document.getElementById("challenge-timer-display"); if (!el) return;
  const totalSec = Math.floor(remaining / 1000); const mins = Math.floor(totalSec / 60); const secs = totalSec % 60; const tenths = Math.floor((remaining % 1000) / 100);
  el.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`; el.classList.toggle("urgent", remaining <= 10000 && remaining > 0);
  const myId = currentProfile.id; const isMeChallenger = cachedChallengeRow.challenger_id === myId;
  if (remaining === 0) {
    const myResult = isMeChallenger ? cachedChallengeRow.challenger_result : cachedChallengeRow.opponent_result;
    const oppResult = isMeChallenger ? cachedChallengeRow.opponent_result : cachedChallengeRow.challenger_result;
    const mySide = isMeChallenger ? "challenger" : "opponent"; const oppSide = isMeChallenger ? "opponent" : "challenger";
    if (!myResult) { supabaseClient.rpc("timeout_challenge_side", { p_challenge_id: activeChallengeId, p_side: mySide }).then(() => refreshChallengeRoom()); }
    if (Date.now() - startedMs >= 65000 && !oppResult) { supabaseClient.rpc("timeout_challenge_side", { p_challenge_id: activeChallengeId, p_side: oppSide }).then(() => refreshChallengeRoom()); }
  }
}

window.submitChallengeOwnAnswer = async function (e) {
  e.preventDefault(); const inputs = Array.from(document.querySelectorAll("#challenge-my-question .challenge-answer-slot")); const answers = inputs.map(i => i.value.trim());
  if (answers.some(a => !a)) return showToast("Fill in every box.", "error"); const payload = JSON.stringify(answers);
  const { data, error } = await supabaseClient.rpc("submit_challenge_own_answer", { p_challenge_id: activeChallengeId, p_answer: payload });
  if (error) return showToast(error.message, "error");
  if (data.is_correct) {
    showToast(`✅ Correct! +${data.points_awarded} points`, "success"); currentProfile.score = data.new_score; document.getElementById("header-score-badge").textContent = `${data.new_score} pts`; lastChallengeSignature = null; await refreshChallengeRoom(); return;
  }
  if (data.can_ai_grade) {
    showToast("🤖 Checking…", "info"); const isChall = cachedChallengeRow.challenger_id === currentProfile.id;
    const myQId = isChall ? cachedChallengeRow.challenger_question_id : cachedChallengeRow.opponent_question_id;
    const ai = await callAiGrade(myQId, answers);
    if (ai && ai.is_correct) {
      const { data: retry } = await supabaseClient.rpc("submit_challenge_own_answer", { p_challenge_id: activeChallengeId, p_answer: payload, p_ai_grading_id: ai.ai_grading_id });
      if (retry && retry.is_correct) { showToast(`AI accepted! +${retry.points_awarded} pts`, "success"); currentProfile.score = retry.new_score; document.getElementById("header-score-badge").textContent = `${retry.new_score} pts`; lastChallengeSignature = null; await refreshChallengeRoom(); return; }
    }
  }
  showToast("❌ Wrong — your opponent may steal.", "error"); lastChallengeSignature = null; await refreshChallengeRoom();
};

window.submitChallengeStealAnswer = async function (e) {
  e.preventDefault(); const inputs = Array.from(document.querySelectorAll("#challenge-steal-question .challenge-steal-answer-slot")); const answers = inputs.map(i => i.value.trim());
  if (answers.some(a => !a)) return showToast("Fill in every steal box.", "error"); const payload = JSON.stringify(answers);
  const { data, error } = await supabaseClient.rpc("submit_challenge_steal_answer", { p_challenge_id: activeChallengeId, p_answer: payload });
  if (error) return showToast(error.message, "error");
  if (data.is_correct) {
    showToast(`⚡ STOLEN! +${data.points_awarded} points`, "success"); currentProfile.score = data.new_score; document.getElementById("header-score-badge").textContent = `${data.new_score} pts`; lastChallengeSignature = null; await refreshChallengeRoom(); return;
  }
  if (data.can_ai_grade) {
    showToast("🤖 Checking…", "info"); const isChall = cachedChallengeRow.challenger_id === currentProfile.id;
    const oppQId = isChall ? cachedChallengeRow.opponent_question_id : cachedChallengeRow.challenger_question_id;
    const ai = await callAiGrade(oppQId, answers);
    if (ai && ai.is_correct) {
      const { data: retry } = await supabaseClient.rpc("submit_challenge_steal_answer", { p_challenge_id: activeChallengeId, p_answer: payload, p_ai_grading_id: ai.ai_grading_id });
      if (retry && retry.is_correct) { showToast(`⚡ AI-approved steal! +${retry.points_awarded} pts`, "success"); currentProfile.score = retry.new_score; document.getElementById("header-score-badge").textContent = `${retry.new_score} pts`; lastChallengeSignature = null; await refreshChallengeRoom(); return; }
    }
  }
  showToast("❌ Steal failed.", "error"); lastChallengeSignature = null; await refreshChallengeRoom();
};

// --- CROSSWORD RACE ---
window.startCrosswordRacePicker = function() {
  const classmates = classmateCache;
  if (!classmates.length) return showToast("No classmates available.", "error");
  const name = prompt(`Who do you want to challenge to a Crossword Race?\nAvailable: ${classmates.map(c => c.full_name).join(', ')}`);
  if (!name) return;
  const target = classmates.find(c => c.full_name.toLowerCase().includes(name.toLowerCase()));
  if (!target) return showToast("Classmate not found.", "error");
  sendCrosswordChallenge(target.id);
};

async function sendCrosswordChallenge(targetId) {
  const { error } = await supabaseClient.rpc("create_crossword_challenge", { p_opponent_id: targetId });
  if (error) return showToast(error.message, "error");
  showToast("Crossword Challenge sent! Waiting for opponent.", "success");
  await refreshChallengeSummary();
}

window.acceptCrossword = async (id) => {
  const { error } = await supabaseClient.rpc("accept_crossword_challenge", { p_challenge_id: id });
  if (error) return showToast(error.message, "error");
  await openCrosswordRoom(id);
};

window.declineCrossword = async (id) => {
  await supabaseClient.from("crossword_challenges").update({status: 'declined'}).eq("id", id);
  await refreshChallengeSummary();
};

window.openCrosswordRoom = async (id) => {
  activeCrosswordId = id;
  document.getElementById("crossword-modal").classList.remove("hidden");
  const { data: row, error } = await supabaseClient.from("crossword_challenges").select("*").eq("id", id).single();
  if (error || !row) return showToast("Challenge not found.", "error");
  cachedCwRow = row;
  const { data: qs } = await supabaseClient.from("questions").select("id, title, image_url, points").in("id", row.question_ids);
  cwQuestionsMap.clear(); (qs || []).forEach(q => cwQuestionsMap.set(q.id, q));
  const { data: profs } = await supabaseClient.from("profiles").select("id, full_name").in("id", [row.challenger_id, row.opponent_id]);
  const pMap = new Map((profs || []).map(p => [p.id, p]));
  const isChall = row.challenger_id === currentProfile.id;
  document.getElementById("cw-challenger-name").textContent = "You";
  document.getElementById("cw-opponent-name").textContent = isChall ? pMap.get(row.opponent_id)?.full_name : pMap.get(row.challenger_id)?.full_name;
  renderCrosswordGrid();
  if (crosswordInterval) clearInterval(crosswordInterval);
  crosswordInterval = setInterval(tickCrosswordTimer, 100);
  if (crosswordRealtime) await supabaseClient.removeChannel(crosswordRealtime);
  crosswordRealtime = supabaseClient.channel(`cw-${id}`).on("postgres_changes", { event: "UPDATE", schema: "public", table: "crossword_challenges", filter: `id=eq.${id}` }, payload => { cachedCwRow = payload.new; renderCrosswordGrid(); }).subscribe();
};

window.closeCrosswordRoom = async () => {
  document.getElementById("crossword-modal").classList.add("hidden");
  if (crosswordInterval) clearInterval(crosswordInterval);
  if (crosswordRealtime) await supabaseClient.removeChannel(crosswordRealtime);
  activeCrosswordId = null; await refreshChallengeSummary();
};

function renderCrosswordGrid() {
  if (!cachedCwRow) return;
  const grid = document.getElementById("crossword-grid");
  const isChall = cachedCwRow.challenger_id === currentProfile.id;
  const myProgress = isChall ? cachedCwRow.challenger_progress : cachedCwRow.opponent_progress;
  const oppProgress = isChall ? cachedCwRow.opponent_progress : cachedCwRow.challenger_progress;
  document.getElementById("cw-challenger-progress").textContent = `${Object.keys(myProgress).length}/9 Solved`;
  document.getElementById("cw-opponent-progress").textContent = `${Object.keys(oppProgress).length}/9 Solved`;
  const banner = document.getElementById("cw-result-banner");
  if (cachedCwRow.status === 'completed') {
    banner.classList.remove("hidden");
    if (cachedCwRow.winner_id === currentProfile.id) { banner.className = "challenge-result win"; banner.textContent = "🏆 YOU WON! +50 Points!"; }
    else { banner.className = "challenge-result loss"; banner.textContent = "❌ Opponent won the race!"; }
  } else { banner.classList.add("hidden"); }
  grid.innerHTML = cachedCwRow.question_ids.map((qid) => {
    const q = cwQuestionsMap.get(qid); if (!q) return "";
    const isSolvedByMe = myProgress[qid] === true;
    const isSolvedByOpp = oppProgress[qid] === true;
    const oppStyle = (isSolvedByOpp && !isSolvedByMe) ? "border-color: #ef4444; background: #fee2e2;" : "";
    return `<div class="cw-cell ${isSolvedByMe ? "solved" : ""}" style="${oppStyle}">
      <img src="${escapeHtml(q.image_url)}" onclick="openImageZoom('${escapeHtml(q.image_url)}')" />
      <input type="text" placeholder="Ans" ${isSolvedByMe || cachedCwRow.status === 'completed' ? 'disabled' : ''} onkeydown="if(event.key==='Enter') submitCrosswordCell('${qid}', this.value)" />
    </div>`;
  }).join("");
}

async function submitCrosswordCell(qid, val) {
  if (!val.trim()) return;
  const { data, error } = await supabaseClient.rpc("submit_crossword_cell", { p_challenge_id: activeCrosswordId, p_question_id: qid, p_answer: val.trim() });
  if (error) return showToast(error.message, "error");
  if (data.is_correct) {
    const { data: row } = await supabaseClient.from("crossword_challenges").select("*").eq("id", activeCrosswordId).single();
    cachedCwRow = row; renderCrosswordGrid();
    if (data.won_game) {
      showToast("🏆 You completed the grid first! +50 Points!", "success");
      currentProfile.score = data.new_score; document.getElementById("header-score-badge").textContent = `${data.new_score} pts`;
    }
  } else { showToast("❌ Incorrect answer.", "error"); }
}

function tickCrosswordTimer() {
  if (!cachedCwRow || cachedCwRow.status !== 'active') return;
  const started = new Date(cachedCwRow.round_started_at).getTime(); const duration = cachedCwRow.round_duration_sec * 1000;
  const remaining = Math.max(0, duration - (Date.now() - started));
  const el = document.getElementById("crossword-timer-display"); if (!el) return;
  const m = Math.floor(remaining / 60000); const s = Math.floor((remaining % 60000) / 1000); const tenths = Math.floor((remaining % 1000) / 100);
  el.textContent = `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${tenths}`; el.classList.toggle("urgent", remaining <= 10000);
}

// --- CERTIFICATES ---
async function loadCertificatesView() {
  const container = document.getElementById("certificates-list"); container.innerHTML = `<p class="muted">Loading…</p>`;
  const { data, error } = await supabaseClient.from("weekly_certificates").select("*").order("week_start", { ascending: false }).order("rank", { ascending: true });
  if (error) { container.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`; return; }
  if (!data || data.length === 0) { container.innerHTML = `<div class="cert-empty"><div style="font-size:2.5rem;">🏆</div><p>No certificates yet.</p><p class="muted">First batch generates on the next Thursday 3 PM Egypt time.</p></div>`; window.__certCache = []; return; }
  window.__certCache = data;
  const byWeek = new Map(); data.forEach(c => { if (!byWeek.has(c.week_start)) byWeek.set(c.week_start, []); byWeek.get(c.week_start).push(c); });
  const medals = { 1: "🥇", 2: "🥈", 3: "🥉" };
  container.innerHTML = Array.from(byWeek.entries()).map(([ws, certs]) => {
    const we = certs[0]?.week_end || ws;
    const cards = certs.map(c => {
      const me = currentProfile && c.student_id === currentProfile.id;
      const tied = certs.filter(x => x.rank === c.rank).length > 1;
      return `<div class="cert-card rank-${c.rank} ${me ? "me" : ""}"><div class="cert-medal">${medals[c.rank] || "🏅"}</div><div class="cert-name">${escapeHtml(c.student_name)}</div><div class="cert-school">${escapeHtml(c.school_name || "—")}</div><div class="cert-place">${tied ? "Shared " : ""}${placeWord(c.rank)} place</div><div class="cert-stats">${c.questions_solved} solved</div><button class="btn btn-primary btn-sm cert-download-btn" onclick="downloadCertById('${c.id}')">⬇️ Download PDF</button></div>`;
    }).join("");
    return `<div class="cert-week-block"><div class="cert-week-title"><span>📅 Week of ${new Date(ws).toLocaleDateString()} – ${new Date(we).toLocaleDateString()}</span>${currentProfile.role === "owner" ? `<button class="btn btn-outline btn-sm" onclick="downloadAllWeek('${ws}')">Download all</button>` : ""}</div><div class="cert-grid">${cards}</div></div>`;
  }).join("");
}
window.downloadCertById = function (id) { const cert = (window.__certCache || []).find(c => c.id === id); if (!cert) return showToast("Not found.", "error"); try { drawCertificatePDF(cert); } catch (err) { showToast("Failed: " + err.message, "error"); } };
window.downloadAllWeek = function (weekStart) { const certs = (window.__certCache || []).filter(c => c.week_start === weekStart); certs.forEach((c, i) => setTimeout(() => { try { drawCertificatePDF(c); } catch {} }, i * 300)); };
function drawCertificatePDF(cert) {
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const W = doc.internal.pageSize.getWidth(); const H = doc.internal.pageSize.getHeight();
  const tied = (window.__certCache || []).some(x => x.id !== cert.id && x.week_start === cert.week_start && x.rank === cert.rank);
  doc.setDrawColor(15, 41, 66); doc.setLineWidth(3); doc.rect(8, 8, W - 16, H - 16);
  doc.setDrawColor(217, 119, 6); doc.setLineWidth(0.8); doc.rect(11, 11, W - 22, H - 22);
  doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(100, 116, 139); doc.text("CAMBRIDGE MATH ARENA", W / 2, 28, { align: "center" });
  doc.setFontSize(26); doc.setTextColor(15, 41, 66); doc.text("Certificate of Achievement", W / 2, 48, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(12); doc.setTextColor(100, 116, 139); doc.text("This certificate is proudly presented to", W / 2, 72, { align: "center" });
  doc.setFont("helvetica", "bold"); doc.setFontSize(28); doc.setTextColor(29, 78, 216); doc.text(cert.student_name, W / 2, 92, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(12); doc.setTextColor(30, 41, 59); doc.text(`For earning ${tied ? "shared " : ""}${placeWord(cert.rank)} place in the weekly math challenge`, W / 2, 112, { align: "center" });
  doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.setTextColor(217, 119, 6); doc.text(`${cert.questions_solved} questions solved`, W / 2, 128, { align: "center" });
  if (cert.school_name) { doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(100, 116, 139); doc.text(cert.school_name, W / 2, 142, { align: "center" }); }
  doc.setFontSize(10); doc.text(`Week of ${new Date(cert.week_start).toLocaleDateString()} – ${new Date(cert.week_end).toLocaleDateString()}`, W / 2, 158, { align: "center" });
  doc.setFont("helvetica", "bold"); doc.setFontSize(48); doc.setTextColor(245, 158, 11); doc.text(`#${cert.rank}`, 32, 128);
  doc.setDrawColor(30, 41, 59); doc.setLineWidth(0.3); doc.line(W - 80, H - 32, W - 20, H - 32);
  doc.setFont("helvetica", "italic"); doc.setFontSize(10); doc.setTextColor(100, 116, 139); doc.text("Platform Owner", W - 50, H - 27, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.text(new Date(cert.generated_at).toLocaleDateString(), W - 50, H - 22, { align: "center" });
  const safe = cert.student_name.replace(/[^a-zA-Z0-9]/g, "-"); doc.save(`certificate-${safe}-rank${cert.rank}-${cert.week_start}.pdf`);
}

async function exportClassDashboardExcel() {
  if (!teacherStudentsCache.length) return showToast("No students.", "error");
  try {
    const rows = teacherStudentsCache.map((s, i) => ({ Rank: i + 1, Student: s.full_name, Username: s.username || "", School: s.school_name || "", "Questions Solved": s.questions_solved, Score: s.score }));
    const ws = XLSX.utils.json_to_sheet(rows); ws["!cols"] = [{ wch: 6 }, { wch: 26 }, { wch: 18 }, { wch: 28 }, { wch: 16 }, { wch: 10 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Class Dashboard");
    XLSX.writeFile(wb, `class-dashboard-${currentProfile.school_name || "class"}-${new Date().toISOString().slice(0, 10)}.xlsx`);
    showToast("Excel downloaded.", "success");
  } catch (err) { showToast("Export failed: " + err.message, "error"); }
}
async function exportClassDashboardPDF() {
  if (!teacherStudentsCache.length) return showToast("No students.", "error");
  try {
    const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(15, 41, 66); doc.text("Class Dashboard", 14, 20);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(100, 116, 139); doc.text(`Teacher: ${currentProfile.full_name}`, 14, 28);
    doc.text(`School: ${currentProfile.school_name || "—"}`, 14, 33); doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 38);
    const body = teacherStudentsCache.map((s, i) => [i + 1, s.full_name, s.username || "", s.school_name || "", s.questions_solved, s.score]);
    doc.autoTable({ startY: 46, head: [["Rank", "Student", "Username", "School", "Solved", "Score"]], body, theme: "grid", headStyles: { fillColor: [15, 41, 66], textColor: 255, fontStyle: "bold" }, styles: { fontSize: 9, cellPadding: 2 } });
    doc.save(`class-dashboard-${currentProfile.school_name || "class"}-${new Date().toISOString().slice(0, 10)}.pdf`);
    showToast("PDF downloaded.", "success");
  } catch (err) { showToast("Export failed: " + err.message, "error"); }
}
