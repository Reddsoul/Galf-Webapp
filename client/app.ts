/* ================================================================
   STANDALONE / PWA VIEWPORT INIT (was inline in <head>)
   Adds is-standalone class + pins app height to screen in PWA mode.
   ================================================================ */
if (window.navigator.standalone || window.matchMedia("(display-mode:standalone)").matches) {
  document.documentElement.classList.add("is-standalone");
}
function _setAppH() {
  var a = document.getElementById("app");
  if (!a) return;
  if (window.navigator.standalone || window.matchMedia("(display-mode:standalone)").matches) {
    var sh = window.screen.height;
    var bottomGap = Math.max(0, sh - window.innerHeight);
    document.documentElement.style.setProperty("--js-safe-b", bottomGap + "px");
    document.documentElement.style.height = sh + "px";
    document.body.style.height = sh + "px";
    a.style.height = sh + "px";
  }
}
window.addEventListener("resize", _setAppH);
document.addEventListener("DOMContentLoaded", _setAppH);
_setAppH();

/* ================================================================
   LEAK → DRILL MAP (shared by home + stats)
   ================================================================ */
const LEAK_DRILL_MAP = {
  putting: { cat: "Putting", drills: ["20 in a row from 3'", "8/10 from 6'", "3 Strikes and You're Out"] },
  putting_avg: { cat: "Putting", drills: ["10 in a row from 20 ft", "10 in a row from 30 ft", "8/10 from 50 ft"] },
  tee_shots_par3: { cat: "Irons", drills: ["9 Iron", "8 Iron", "7 Iron"] },
  approach: { cat: "Irons", drills: ["7 Iron", "6 Iron", "5 Iron", "4 Iron"] },
  gir: { cat: "Irons", drills: ["7 Iron", "6 Iron", "5 Iron"] },
};

/* ================================================================
   STATE
   ================================================================ */
const S: GalfState = {
  courses: [],
  clubs: [],
  handicap: null,
  editingClub: null,
  prefs: {
    theme: "green",
    ocr_enabled: true,
    sim_in_handicap: false,
    entry_mode: "quick",
    show_hole_hcp: true,
    home_club: "",
  },
  // Log round
  logCourse: null,
  logTee: null,
  logHoles: "full_18",
  logType: "solo",
  logSerious: true,
  logMode: "quick",
  logDate: "",
  logEditSnap: null,
  logFillIdxs: null,
  logIsSim: false,
  holesToScore: [],
  currentHoleIdx: 0,
  holeScores: [],
  holeClubs: [],
  holeSimPutts: null,
  clubOptions: [],
  clubFullNames: {},
  distByAbbr: {},
  clubUsage: {},
  wedgeMatrix: [],
  logOptionsOpen: false,
  // Scorecard
  viewRound: null,
  viewRoundIdx: null,
  // Course editor
  editCourse: null,
};

/* ================================================================
   CUSTOM DIALOGS — replaces native alert/confirm with iOS-style
   action sheets (Phase 2 HIG compliance)
   ================================================================ */
function _showDialog(html) {
  const backdrop = document.createElement("div");
  backdrop.className = "dialog-backdrop";
  backdrop.innerHTML = html;
  document.body.appendChild(backdrop);
  // Tap backdrop to cancel
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) backdrop.remove();
  });
  return backdrop;
}

function showConfirm(title, body, destructiveLabel, onConfirm, cancelLabel = "Cancel") {
  const el = _showDialog(`
    <div class="dialog-sheet">
      <div class="dialog-card">
        <div class="dialog-title">${esc(title)}</div>
        ${body ? `<div class="dialog-body">${esc(body)}</div>` : ""}
        <div class="dialog-sep"></div>
        <button class="dialog-btn is-destructive" id="dlg-ok">${esc(destructiveLabel)}</button>
      </div>
      <div class="dialog-card">
        <button class="dialog-btn is-cancel" id="dlg-cancel">${esc(cancelLabel)}</button>
      </div>
    </div>`);
  el.querySelector("#dlg-ok").addEventListener("click", () => {
    el.remove();
    onConfirm();
  });
  el.querySelector("#dlg-cancel").addEventListener("click", () => el.remove());
}

function showAlert(title, body, btnLabel = "OK") {
  const el = _showDialog(`
    <div class="dialog-sheet">
      <div class="dialog-card">
        <div class="dialog-title">${esc(title)}</div>
        ${body ? `<div class="dialog-body">${esc(body)}</div>` : ""}
        <div class="dialog-sep"></div>
        <button class="dialog-btn" id="dlg-ok">${esc(btnLabel)}</button>
      </div>
    </div>`);
  el.querySelector("#dlg-ok").addEventListener("click", () => el.remove());
}

/* ================================================================
   API
   ================================================================ */
async function api(path: string, opts: ApiOpts = {}) {
  let res;
  try {
    res = await fetch(path, { headers: { "Content-Type": "application/json", ...opts.headers }, ...opts });
  } catch (e) {
    return { ok: false, error: "Network error — check your connection" };
  }
  let data;
  try {
    data = await res.json();
  } catch (e) {
    // Non-JSON body (e.g. an HTML error page): report the server error,
    // not a misleading "network error".
    return { ok: false, error: res.ok ? "Bad response from server" : `Server error (${res.status})` };
  }
  if (!res.ok && data && typeof data === "object" && !Array.isArray(data) && !("ok" in data)) data.ok = false;
  return data;
}

// Error card for a screen whose data request failed; Retry re-runs render.
function errorCardHtml(err, retryFn) {
  return `<div class="card" style="margin:16px">
    <div class="section-head">Couldn't load this screen</div>
    <div style="font-size:13px;color:var(--text2);padding:8px 0 12px">${esc(err || "Unknown error")}</div>
    <button class="btn btn-primary" onclick="${retryFn}()">Retry</button>
  </div>`;
}

// Handicap hero text from the server's handicap_progress field.
// Returns {value, pending, label, sub}.
function handicapHero(index, P) {
  if (index != null) return { value: index.toFixed(1), pending: false, label: "Handicap Index", sub: "" };
  P = P || {};
  const n = P.eligible || 0,
    need = P.needed ?? 3;
  const parts = [];
  parts.push(
    n === 0
      ? "Log 3 serious solo rounds to establish"
      : `${need} more serious solo round${need === 1 ? "" : "s"} to establish`,
  );
  if (P.unpaired_9)
    parts.push(
      `${P.unpaired_9} nine${P.unpaired_9 > 1 ? "s" : ""} waiting for a partner (front + back 9, same course & tee, make one round)`,
    );
  if (P.sims_excluded) parts.push("Sim rounds count only if enabled in Settings");
  if (P.provisional != null) {
    return {
      value: "~" + P.provisional.toFixed(1),
      pending: true,
      label: `Provisional · ${n} of 3 rounds`,
      sub: parts.join(" · "),
    };
  }
  return { value: "--", pending: true, label: "Handicap Index", sub: parts.join(" · ") };
}
const GET = (p) => api(p);
const POST = (p, d) => api(p, { method: "POST", body: JSON.stringify(d) });
const PUT = (p, d) => api(p, { method: "PUT", body: JSON.stringify(d) });
const DEL = (p) => api(p, { method: "DELETE" });

// Cached media query — created once, reused by ico() and the change listener.
const DARK_MQ = window.matchMedia("(prefers-color-scheme: dark)");

/* ================================================================
   ROUND DRAFT — localStorage persistence for in-progress rounds
   Saves after every score/club action so a navigation away or
   Safari reload won't lose the holes already entered.
   ================================================================ */
const DRAFT_KEY = "galf_draft_v1";

function saveDraft() {
  if (!S.logCourse || !S.holesToScore.length) return;
  try {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        courseName: S.logCourse.name,
        logTee: S.logTee,
        logHoles: S.logHoles,
        logType: S.logType,
        logSerious: S.logSerious,
        logMode: S.logMode,
        logDate: S.logDate,
        logIsSim: S.logIsSim,
        holesToScore: S.holesToScore,
        currentHoleIdx: S.currentHoleIdx,
        holeScores: S.holeScores,
        holeClubs: S.holeClubs,
        holeSimPutts: S.holeSimPutts,
        logFillIdxs: S.logFillIdxs,
      }),
    );
  } catch (e) {}
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch (e) {}
}

function getDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

const TRAINING_DRAFT_KEY = "galf_training_draft_v1";
function saveTrainingDraft() {
  if (!T.drillStates.length) return;
  try {
    localStorage.setItem(
      TRAINING_DRAFT_KEY,
      JSON.stringify({
        date: T.date,
        notes: T.notes,
        drillStates: T.drillStates,
        selectedCategories: T.selectedCategories,
        selectedClubs: T.selectedClubs,
        activeCatIdx: T.activeCatIdx,
        wedgeMatrix: T.wedgeMatrix,
      }),
    );
  } catch (e) {}
}
function clearTrainingDraft() {
  try {
    localStorage.removeItem(TRAINING_DRAFT_KEY);
  } catch (e) {}
}
function getTrainingDraft() {
  try {
    const r = localStorage.getItem(TRAINING_DRAFT_KEY);
    return r ? JSON.parse(r) : null;
  } catch (e) {
    return null;
  }
}

function resumeDraft(draft) {
  if (!draft) return;
  _cancelPending();
  const course = S.courses.find((c) => c.name === draft.courseName);
  if (!course) {
    clearDraft();
    renderLogSetup();
    return;
  }
  S.logCourse = course;
  S.logTee = draft.logTee;
  S.logHoles = draft.logHoles;
  S.logType = draft.logType;
  S.logSerious = draft.logSerious;
  S.logMode = draft.logMode;
  S.logDate = draft.logDate;
  S.logIsSim = draft.logIsSim;
  S.holesToScore = draft.holesToScore;
  S.currentHoleIdx = draft.currentHoleIdx;
  S.holeScores = draft.holeScores;
  S.holeClubs = draft.holeClubs;
  S.holeSimPutts = draft.holeSimPutts;
  S.logFillIdxs = draft.logFillIdxs || null;
  buildClubLookups(S.clubUsage);
  show("log-entry");
}

/* ================================================================
   NAVIGATION — mirrors show_page + _update_tab_bar
   ================================================================ */

// Single source of truth for page ▶ render function mapping.
// Used by show() and the dark-mode change listener.
const RENDERERS = {
  home: renderHome,
  rounds: renderRounds,
  scorecard: renderScorecard,
  "log-setup": renderLogSetup,
  "log-entry": renderLogEntry,
  "log-notes": renderLogNotes,
  courses: renderCourses,
  "course-detail": renderCourseDetail,
  "course-editor": renderCourseEditor,
  scan: renderScan,
  stats: renderStats,
  "training-setup": renderTrainingSetup,
  training: renderTraining,
  "training-history": renderTrainingHistory,
  "practice-detail": renderPracticeDetail,
  settings: renderSettings,
  manual: renderManual,
};

function navRounds() {
  if (_currentPage === "rounds") {
    nav("stats");
    return;
  }
  nav("rounds");
}

function navHome() {
  if (_currentPage === "home") {
    showStartSessionSheet();
    return;
  }
  nav("home");
}

function navCourses() {
  if (_currentPage === "courses") {
    editCourse(null);
    return;
  }
  nav("courses");
}

function nav(page) {
  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.toggle("active", (t as HTMLElement).dataset.tab === page);
  });
  show(page);
}

// Cached static DOM refs — set once in init(), never re-queried.
let _contentEl, _tabbarEl;
// Resolves once the initial /api/clubs fetch lands (set in init()).
let _clubsReady = Promise.resolve();
// Currently visible page name — lets show() swap only two elements instead of all views.
let _currentPage = null;

function show(name, { noPush = false } = {}) {
  if (_currentPage) {
    const prev = document.getElementById("v-" + _currentPage);
    if (prev) prev.classList.remove("active");
  }
  const el = document.getElementById("v-" + name);
  if (el) el.classList.add("active");
  const isEntry = name === "log-entry";
  _contentEl.style.overflowY = isEntry ? "hidden" : "";
  _contentEl.style.height = isEntry ? "100%" : "";
  _contentEl.scrollTop = 0;
  document.querySelectorAll<HTMLElement>(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  const isLogging =
    name === "log-setup" ||
    name === "log-entry" ||
    name === "log-notes" ||
    name === "training-setup" ||
    name === "training" ||
    name === "course-editor";
  _tabbarEl.style.display = isLogging ? "none" : "";
  _currentPage = name;
  if (!noPush) history.pushState({ page: name }, "", "");
  if (RENDERERS[name]) RENDERERS[name]();
}
window.addEventListener("popstate", (e) => {
  const page = (e.state && e.state.page) || "home";
  show(page, { noPush: true });
});

function esc(t) {
  return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
// A JS string literal safe inside a double-quoted HTML attribute, e.g.
// onclick="pick(${jsq(name)})". Handles quotes/apostrophes in names.
function jsq(t) {
  return esc(JSON.stringify(String(t ?? "")));
}

// Map score-vs-par difference to the correct CSS class for scorecard markers.
function scoreClass(score, par) {
  const d = score - par;
  if (d <= -2) return "sc-eagle";
  if (d === -1) return "sc-birdie";
  if (d === 0) return "sc-par-score";
  if (d === 1) return "sc-bogey";
  return "sc-dbl-bogey";
}

// Score marker cell. Sim rounds show the strokes the player actually hit
// (score − auto-rolled putts) with the putt count as a superscript; the
// birdie/bogey marker still reflects the full hole score vs par.
// strokes: handicap strokes received on the hole (WHS allocation); drawn as
// dots in the cell corner. Negative (plus handicap) shows as a "+".
function strokeDotsHtml(strokes) {
  if (!strokes) return "";
  if (strokes < 0) return `<span class="sc-stroke-dots" aria-label="gives a stroke">+</span>`;
  return `<span class="sc-stroke-dots" aria-label="${strokes} handicap stroke${strokes > 1 ? "s" : ""}">${"<i></i>".repeat(Math.min(strokes, 3))}</span>`;
}
function scoreCellHtml(score, par, putts, isSim, strokes) {
  const cls = scoreClass(score, par);
  const dots = strokeDotsHtml(strokes);
  if (isSim && putts != null) {
    return `<div class="sc-cell sc-cell-pos">${dots}<div class="sc-score ${cls}">${score - putts}<sup class="sc-sim-putts">${putts}</sup></div></div>`;
  }
  return `<div class="sc-cell sc-cell-pos">${dots}<div class="sc-score ${cls}">${score}</div></div>`;
}

// HCP (stroke index) row for a 9-hole scorecard grid; '' when hidden/unknown.
function hcpRowHtml(hcps, n) {
  if (!S.prefs.show_hole_hcp || !hcps || !hcps.length) return "";
  let row = `<div class="sc-cell sc-cell-header sc-cell-hcp">HCP</div>`;
  for (let i = 0; i < n; i++) row += `<div class="sc-cell sc-cell-hcp">${hcps[i] ?? ""}</div>`;
  return row + `<div class="sc-cell sc-cell-total sc-cell-hcp"></div>`;
}

// Home club: every course whose club string matches is a home course.
function isHomeClub(club) {
  return !!club && club === (S.prefs.home_club || "");
}
function homeBadge(club) {
  return isHomeClub(club) ? '<span class="home-badge" title="Home club">★ Home</span>' : "";
}
function setHomeClub(club, rerender) {
  const saving = savePref("home_club", club || "");
  if (rerender) rerender();
  return saving;
}

/* ================================================================
   HOME — _show_home_page
   ================================================================ */
// Build inner content for a best-round card. Returns {innerHtml, diff, hasData, idx}.
async function buildBestCard(bestData, prefetchedSc) {
  if (!bestData || !bestData.total_score || bestData.id == null)
    return { innerHtml: "", diff: Infinity, hasData: false, idx: null };
  const sc = prefetchedSc || (await GET(`/api/rounds/${bestData.id}/scorecard`));
  const d = bestData.total_score - (bestData.par || 72);
  const ds = d > 0 ? `+${d}` : d === 0 ? "E" : `${d}`;
  const dsColor = d > 0 ? "var(--red)" : d < 0 ? "var(--green)" : "var(--text)";
  const dateStr = (bestData.date || "").substring(0, 10);
  const teeColor = sc.tee_color || "White";
  const teeCSS = teeColorCSS(teeColor);
  const teeDotBorder = teeColor === "White" ? "1px solid rgba(0,0,0,0.18)" : "none";
  const scores = sc.scores || [];
  const pars = sc.pars || [];
  const holesChoice = sc.holes_choice || "full_18";
  let hStart = 0,
    hEnd = scores.length;
  if (holesChoice === "front_9") {
    hStart = 0;
    hEnd = Math.min(9, scores.length);
  } else if (holesChoice === "back_9") {
    hStart = 9;
    hEnd = Math.min(18, scores.length);
  }
  let holeHtml = "";
  for (let i = hStart; i < hEnd; i++) {
    const s = scores[i],
      p = pars[i];
    if (!s) continue;
    holeHtml += `<div class="home-hole-cell"><div class="home-hole-num sc-score ${scoreClass(s, p)}">${i + 1}</div></div>`;
  }
  const innerHtml = `
      <div class="home-best-stripe" style="background:${teeCSS}"></div>
      <div class="home-best-header">
        <div>
          <div class="home-best-meta">
            <span class="home-best-tee-dot" style="background:${teeCSS};border:${teeDotBorder}"></span>${esc(sc.course_name || "")} · ${dateStr}
          </div>
        </div>
        <div style="display:flex;align-items:baseline;gap:6px;justify-content:flex-end">
          <div class="home-best-score">${bestData.total_score}</div>
          <div class="home-best-diff" style="color:${dsColor}">${ds}</div>
        </div>
      </div>
      <div class="home-best-holes">${holeHtml}</div>`;
  return { innerHtml, diff: d, hasData: true, idx: bestData.id };
}

function switchBestTab(tab, evt) {
  document.getElementById("best-tab-irl").classList.toggle("active", tab === "irl");
  document.getElementById("best-tab-sim").classList.toggle("active", tab === "sim");
  document.getElementById("best-content-irl").style.display = tab === "irl" ? "" : "none";
  document.getElementById("best-content-sim").style.display = tab === "sim" ? "" : "none";
  if (evt) evt.stopPropagation();
}

function buildActivityMatrix(rounds, training) {
  const _MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const monthLabel = `${_MN[today.getMonth()]} ${today.getFullYear()}`;

  // Index played dates: round/practice/both (sim + IRL both count as 'irl')
  const dayMap = {};
  for (const rd of rounds || []) {
    const d = (rd.date || "").substring(0, 10);
    if (!d) continue;
    const cur = dayMap[d];
    if (!cur) dayMap[d] = "irl";
    else if (cur === "practice") dayMap[d] = "both";
  }
  for (const ts of training || []) {
    const d = (ts.date || "").substring(0, 10);
    if (!d) continue;
    const cur = dayMap[d];
    if (!cur) dayMap[d] = "practice";
    else if (cur !== "practice") dayMap[d] = "both";
  }

  // Build 18-week grid aligned to Monday
  const WEEKS = 18;
  const todayDow = (today.getDay() + 6) % 7;
  const start = new Date(today);
  start.setDate(today.getDate() - todayDow - (WEEKS - 1) * 7);

  const cur = new Date(start);
  let cells = "";
  for (let col = 0; col < WEEKS; col++) {
    for (let row = 0; row < 7; row++) {
      const ds = cur.toISOString().substring(0, 10);
      const isFuture = cur > today;
      const type = dayMap[ds];
      let cls = "hm-future";
      let tip = "";
      if (!isFuture) {
        if (!type) {
          cls = "hm0";
          tip = ds;
        } else if (type === "both") {
          cls = "hm-both";
          tip = `${ds} · Round + Practice`;
        } else if (type === "irl") {
          cls = "hm-irl";
          tip = `${ds} · Round`;
        } else {
          cls = "hm-prac";
          tip = `${ds} · Practice`;
        }
      }
      cells += `<div class="hm-cell ${cls}" title="${tip}"></div>`;
      cur.setDate(cur.getDate() + 1);
    }
  }

  const dow = ["M", "T", "W", "T", "F", "S", "S"].map((l) => `<div class="hm-dow">${l}</div>`).join("");

  return `<div class="stat-card" style="margin:0 16px 16px">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
      <div style="display:flex;align-items:baseline;gap:8px">
        <div class="stat-card-title" style="margin-bottom:0">Activity</div>
        <span style="font-size:11px;font-weight:500;color:var(--text2)">${monthLabel}</span>
      </div>
      <div class="hm-legend" style="margin-top:0">
        <div class="hm-legend-cell hm-irl"></div><span>Round</span>
        <div class="hm-legend-cell hm-prac"></div><span>Practice</span>
        <div class="hm-legend-cell hm-both"></div><span>Both</span>
      </div>
    </div>
    <div class="hm-wrap">
      <div class="hm-dow-col">${dow}</div>
      <div class="practice-heatmap">${cells}</div>
    </div>
  </div>`;
}

async function renderHome() {
  const v = document.getElementById("v-home");
  v.innerHTML =
    '<div class="skeleton-card"><div class="skeleton skeleton-num" style="margin:20px auto"></div><div class="skeleton skeleton-line" style="margin:8px 20px"></div><div class="skeleton skeleton-line-sm" style="margin:4px 20px"></div></div>';
  // One request for the whole screen (see /api/home in server/app.ts)
  const H = await GET("/api/home");
  if (!H || H.ok === false || H.error) {
    v.innerHTML = errorCardHtml(H && H.error, "renderHome");
    return;
  }
  const stats = H.stats || {},
    hc = { handicap_index: H.handicap_index ?? null };
  const best = H.best,
    bestSim = H.best_sim,
    adv = H.advanced;
  const allRounds = H.rounds,
    allTraining = H.training,
    leaks = H.leaks;
  S.handicap = hc.handicap_index;

  // Handicap hero
  const hero = handicapHero(S.handicap, H.handicap_progress);
  const hcStr = hero.value,
    hcSub = hero.sub;

  // Build combined best-round widget (IRL + Sim toggle)
  const [irlCard, simCard] = await Promise.all([
    buildBestCard(best, H.best_scorecard),
    buildBestCard(bestSim, H.best_sim_scorecard),
  ]);
  let bestWidgetHtml = "";
  if (irlCard.hasData || simCard.hasData) {
    if (irlCard.hasData && simCard.hasData) {
      const defIrl = irlCard.diff <= simCard.diff;
      bestWidgetHtml = `
        <div class="home-best">
          <div class="best-toggle-row">
            <span class="home-best-label">Best Round</span>
            <div class="best-toggle">
              <button class="best-toggle-opt${defIrl ? " active" : ""}" id="best-tab-irl" onclick="switchBestTab('irl',event)">IRL</button>
              <button class="best-toggle-opt${defIrl ? "" : " active"}" id="best-tab-sim" onclick="switchBestTab('sim',event)">Sim</button>
            </div>
          </div>
          <div id="best-content-irl" style="${defIrl ? "" : "display:none"}" onclick="viewRound(${irlCard.idx})">${irlCard.innerHtml}</div>
          <div id="best-content-sim" style="${defIrl ? "display:none" : ""}" onclick="viewRound(${simCard.idx})">${simCard.innerHtml}</div>
        </div>`;
    } else {
      const r = irlCard.hasData ? irlCard : simCard;
      bestWidgetHtml = `<div class="home-best" onclick="viewRound(${r.idx})"><div class="best-toggle-row"><span class="home-best-label">Best Round</span></div>${r.innerHtml}</div>`;
    }
  }

  const girVal = adv && adv.gir_overall != null ? adv.gir_overall + "%" : "—";
  const girP3n = adv?.gir_par3 ?? null;
  const girP4n = adv?.gir_par4 ?? null;
  const girP5n = adv?.gir_par5 ?? null;
  const mkBar = (lbl, n) => `<div class="home-gir-bar-row">
    <span class="home-gir-bar-lbl">${lbl}</span>
    <div class="home-gir-track"><div class="home-gir-fill" style="width:${n ?? 0}%"></div></div>
    <span class="home-gir-bar-val">${n != null ? n + "%" : "—"}</span>
  </div>`;

  // Build nPractice widget (1st item only)
  let priorityHtml = "";
  if (leaks && leaks.length) {
    const seenCats = new Set();
    let topCat = null;
    for (const l of [...leaks].sort((a, b) => (a.severity === "high" ? 0 : 1) - (b.severity === "high" ? 0 : 1))) {
      const map = LEAK_DRILL_MAP[l.area];
      if (map && !seenCats.has(map.cat)) {
        seenCats.add(map.cat);
        topCat = { cat: map.cat, drills: map.drills };
        break;
      }
    }
    if (topCat) {
      priorityHtml = `<div class="stat-card" style="margin:0 16px 10px;display:flex;align-items:center;gap:12px">
        <div style="flex:1;min-width:0">
          <div style="font-size:11px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Practice</div>
          <div style="font-size:15px;font-weight:700">${esc(topCat.cat)}</div>
          <div style="font-size:12px;color:var(--text2);margin-top:1px">${topCat.drills
            .slice(0, 2)
            .map((d) => esc(d))
            .join(" · ")}</div>
        </div>
        <button onclick="statsTab='analysis';show('stats')" style="background:none;border:none;color:var(--accent);font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;padding:0;flex-shrink:0">More →</button>
      </div>`;
    }
  }

  v.innerHTML = `
    <div class="home-hero">
      <div class="home-hero-stripe"></div>
      <button class="manual-info-btn" onclick="show('settings')" aria-label="Open settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>Settings</button>
      <div class="home-hero-body">
        <div class="home-hero-left">
          <div class="home-hc-label">${esc(hero.label)}</div>
          ${hcSub ? `<div class="home-hc-sub" style="margin-top:8px">${esc(hcSub)}</div>` : ""}
        </div>
        <div class="home-hero-right" onclick="statsTab='overview';show('stats')" style="cursor:pointer" role="button" aria-label="View statistics">
          <div class="home-hc-value${hero.pending ? " hc-pending" : ""}">${hcStr}</div>
        </div>
      </div>
    </div>
    ${buildActivityMatrix(allRounds, allTraining)}
    ${bestWidgetHtml}
    <div class="home-stats-row">
      <div class="home-stat-cell" style="display:flex;flex-direction:column;align-items:center;justify-content:center">
        <div class="home-stat-val">${stats.total_rounds}</div>
        <div class="home-stat-lbl">Logged</div>
      </div>
      <div class="home-gir-card">
        <div class="home-gir-inner">
          <div class="home-gir-overall">
            <div class="home-gir-card-label">GIR</div>
            <div class="home-gir-big">${girVal}</div>
          </div>
          <div class="home-gir-rows">
            ${mkBar("Par 3", girP3n)}
            ${mkBar("Par 4", girP4n)}
            ${mkBar("Par 5", girP5n)}
          </div>
        </div>
      </div>
    </div>
    ${priorityHtml}
  `;
}

/* ================================================================
   ROUNDS — _show_rounds_page
   ================================================================ */
// biome-ignore lint/style/useConst: reassigned from inline onclick strings (invisible to the linter)
let roundsFilter = "all";
let _practiceSessionsCache = null;
async function renderRounds() {
  const v = document.getElementById("v-rounds");
  v.innerHTML =
    '<div class="page-header" style="text-align:right"><div class="page-title">Logbook</div></div><div style="padding:0 16px"><div class="skeleton skeleton-line" style="margin:12px 0"></div><div class="skeleton skeleton-line" style="margin:8px 0"></div><div class="skeleton skeleton-line" style="margin:8px 0"></div></div>';

  let filterHtml = "";
  for (const [lbl, val] of [
    ["All", "all"],
    ["Solo", "solo"],
    ["Scramble", "scramble"],
    ["Sim", "sim"],
    ["Practice", "practice"],
  ]) {
    filterHtml += `<button class="stats-tab${roundsFilter === val ? " active" : ""}" onclick="roundsFilter='${val}';renderRounds()">${lbl}</button>`;
  }
  const filterBar = `<div class="stats-tabs">${filterHtml}</div>`;

  // ── PRACTICE filter: show training sessions in table format ─────────────
  if (roundsFilter === "practice") {
    const sessions = await GET("/api/training");
    _practiceSessionsCache = sessions;
    let rows = "";
    if (!sessions.length) {
      rows = `<div class="empty"><div class="empty-icon"><img src="/static/golf-clubs-96.png" style="width:80px;height:80px;object-fit:contain;display:block;margin:0 auto"></div><div class="empty-headline">No Sessions Yet</div><div class="empty-text">Start a practice session from the home screen.</div></div>`;
    } else {
      rows =
        '<div style="padding:0 16px;overflow-x:auto"><table class="tree-table"><tr><th style="width:80px">Date</th><th>Practice</th><th style="width:50px">Score</th><th style="width:45px">+/-</th><th style="width:45px">Holes</th></tr>';
      for (const ts of sessions) {
        const drills = ts.drills || [];
        const total = drills.length;
        const done = drills.filter((d) => d.completed && !d.skipped).length;
        const pct = total ? Math.round((done / total) * 100) : 0;
        const pctColor = pct >= 80 ? "var(--green)" : pct >= 50 ? "var(--orange)" : "var(--red)";
        const dt = (ts.date || "").substring(0, 10);
        rows += `<tr id="prow-${ts.id}" onclick="viewPractice(${ts.id})">
          <td style="text-align:left">${dt}</td>
          <td>Practice</td>
          <td style="color:${pctColor};font-weight:700">${pct}%</td>
          <td></td>
          <td></td>
        </tr>`;
      }
      rows += "</table></div>";
    }
    v.innerHTML = `
      <div class="page-header" style="text-align:right"><div class="page-title">Logbook</div></div>
      ${filterBar}
      ${rows}`;
    return;
  }

  // ── ROUNDS filters ───────────────────────────────────────────────────────
  const [rounds, practiceSessions] = await Promise.all([
    GET(`/api/rounds?round_type=${roundsFilter}`),
    roundsFilter === "all" ? GET("/api/training") : Promise.resolve([]),
  ]);
  if (roundsFilter === "all") _practiceSessionsCache = practiceSessions;

  // Merge rounds + practice sessions into one date-sorted list for "all"
  const items = [];
  for (const rd of rounds) items.push({ _type: "round", _date: (rd.date || "").substring(0, 10), ...rd });
  for (const ts of practiceSessions) items.push({ _type: "practice", _date: (ts.date || "").substring(0, 10), ...ts });
  items.sort((a, b) => b._date.localeCompare(a._date));

  let rows = "";
  if (!items.length) {
    const isSimFilter = roundsFilter === "sim";
    rows = `<div class="empty"><div class="empty-icon"><img src="${ico("golfer")}" style="width:80px;height:80px;object-fit:contain;display:block;margin:0 auto"></div><div class="empty-headline">No Rounds Yet</div><div class="empty-text">${isSimFilter ? "No simulator rounds logged yet." : "Log your first round to start tracking your game."}</div>${!isSimFilter ? '<div class="empty-cta"><button class="btn btn-primary" style="max-width:200px;margin:0 auto" onclick="startLog()">Log a Round</button></div>' : ""}</div>`;
  } else {
    rows =
      '<div style="padding:0 16px;overflow-x:auto"><table class="tree-table"><tr><th style="width:80px">Date</th><th>Course</th><th style="width:50px">Score</th><th style="width:45px">+/-</th><th style="width:45px">Holes</th></tr>';
    for (const item of items) {
      if (item._type === "practice") {
        const drills = item.drills || [];
        const total = drills.length;
        const done = drills.filter((d) => d.completed && !d.skipped).length;
        const pct = total ? Math.round((done / total) * 100) : 0;
        const pctColor = pct >= 80 ? "var(--green)" : pct >= 50 ? "var(--orange)" : "var(--red)";
        rows += `<tr id="prow-${item.id}" onclick="viewPractice(${item.id})"><td style="text-align:left">${item._date}</td><td>Practice</td><td style="color:${pctColor};font-weight:700">${pct}%</td><td></td><td></td></tr>`;
      } else {
        const rd = item;
        const diff = rd.total_score - (rd.par || 72);
        const ds = diff > 0 ? `+${diff}` : diff === 0 ? "E" : `${diff}`;
        const dc = diff > 0 ? "badge-red" : diff < 0 ? "badge-green" : "badge-even";
        const hc = rd.holes_choice;
        const hs = hc === "front_9" ? "F9" : hc === "back_9" ? "B9" : String(rd.holes_played || 18);
        rows += `<tr onclick="viewRound(${rd.id})"><td style="text-align:left">${rd._date}</td><td>${esc(rd.course_name).substring(0, 18)}</td><td>${rd.total_score}</td><td class="${dc}">${ds}</td><td>${hs}</td></tr>`;
      }
    }
    rows += "</table></div>";
  }

  v.innerHTML = `
    <div class="page-header" style="text-align:right"><div class="page-title">Logbook</div></div>
    ${filterBar}
    ${rows}
  `;
}

function viewPractice(id) {
  const ts = _practiceSessionsCache && _practiceSessionsCache.find((s) => s.id === id);
  if (!ts) return;
  S.viewPractice = ts;
  show("practice-detail");
}

function renderPracticeDetail() {
  const ts = S.viewPractice;
  if (!ts) {
    show("rounds");
    return;
  }
  const v = document.getElementById("v-practice-detail");

  const drills = ts.drills || [];
  const total = drills.length;
  const done = drills.filter((d) => d.completed && !d.skipped).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const pctColor = pct >= 80 ? "var(--green)" : pct >= 50 ? "var(--orange)" : "var(--red)";
  const dateStr = (ts.date || "").substring(0, 10);

  const CAT_ORDER = ["RANGE WARM-UP", "PUTTING", "CHIPPING", "WEDGE MATRIX", "PITCHING", "IRONS", "WOODS"];
  const catMap = {};
  for (const d of drills) {
    const cat = d.category || "Other";
    if (!catMap[cat]) catMap[cat] = [];
    catMap[cat].push(d);
  }
  const orderedCats = [
    ...CAT_ORDER.filter((c) => catMap[c]),
    ...Object.keys(catMap).filter((c) => !CAT_ORDER.includes(c)),
  ];

  let catCards = "";
  for (const cat of orderedCats) {
    let drillRows = "";
    const catDrills = catMap[cat];
    for (let i = 0; i < catDrills.length; i++) {
      const d = catDrills[i];
      const isLast = i === catDrills.length - 1;
      const ok = d.completed && !d.skipped;
      const skip = d.skipped;
      const dotBg = skip ? "var(--sep)" : ok ? "var(--green)" : "transparent";
      const dotBorder = !skip && !ok ? "1.5px solid var(--sep)" : "none";
      const resultStr =
        d.result !== null && d.result !== undefined && d.result !== ""
          ? `<span style="font-size:12px;color:var(--text2)">${esc(String(d.result))}</span>`
          : "";
      drillRows += `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;${isLast ? "" : "border-bottom:0.5px solid var(--sep)"}">
        <span style="width:10px;height:10px;border-radius:50%;background:${dotBg};border:${dotBorder};flex-shrink:0;display:inline-block"></span>
        <span style="font-size:13px;flex:1;color:${skip || !ok ? "var(--text2)" : "var(--text)"}">${esc(d.name || "")}</span>
        ${resultStr}
      </div>`;
    }
    catCards += `<div class="sc-notes"><div class="sc-notes-title">${esc(cat)}</div>${drillRows}</div>`;
  }

  const notesCard = ts.notes
    ? `<div class="sc-notes"><div class="sc-notes-title">Notes</div><div class="sc-notes-body">${esc(ts.notes)}</div></div>`
    : "";

  const pillsHtml = orderedCats.map((c) => `<span class="sc-pill">${esc(c)}</span>`).join("");

  v.innerHTML = `
    <div class="sc-header-card" style="background:var(--card);color:var(--text);border:1.5px solid var(--sep);margin-bottom:12px;box-shadow:none;border-radius:8px">
      <div class="sc-header-main">
        <div class="sc-header-left">
          <div class="sc-header-course">Practice Session</div>
          <div class="sc-header-meta">${dateStr}</div>
        </div>
        <div class="sc-header-right">
          <div class="sc-header-total" style="color:${pctColor}">${pct}%</div>
          <div class="sc-header-diff" style="color:var(--text2)">${done}/${total} drills</div>
        </div>
      </div>
      <div class="sc-header-footer" style="border-top-color:rgba(0,0,0,0.1)">${pillsHtml}</div>
    </div>
    ${catCards}
    ${notesCard}
    <div class="sc-actions">
      <button class="btn btn-red" style="flex:0;padding:10px 20px;font-size:13px;display:flex;align-items:center;gap:6px" onclick="deletePracticeSession(${ts.id})">
        <img src="/static/trash-96.png" class="icon-16"> Delete
      </button>
      <div style="flex:1"></div>
    </div>
  `;
}

function deletePracticeSession(id) {
  showConfirm("Delete Session?", "This cannot be undone.", "Delete", async () => {
    await fetch(`/api/training/${id}`, { method: "DELETE" });
    _practiceSessionsCache = null;
    S.viewPractice = null;
    nav("rounds");
  });
}

async function viewRound(idx) {
  S.viewRoundIdx = idx;
  const sc = await GET(`/api/rounds/${idx}/scorecard`);
  S.viewRound = sc;
  show("scorecard");
}

/* ================================================================
   SCORECARD DETAIL — _show_scorecard_detail_page
   ================================================================ */
function renderScorecard() {
  const sc = S.viewRound;
  if (!sc) return;
  const v = document.getElementById("v-scorecard");
  const diff = sc.total_score - sc.par;
  const ds = diff > 0 ? `+${diff}` : diff === 0 ? "E" : `${diff}`;
  const teeColor = sc.tee_color || "White";
  const teeCSS = teeColorCSS(teeColor);

  const headerBg = teeColor === "White" ? "#F8F8F8" : teeCSS;
  const headerFg = teeTextColor(headerBg);
  const headerBorder = teeColor === "White" ? "1px solid var(--sep)" : "none";

  // Date formatting
  const dateStr = (sc.date || "").substring(0, 10);
  const totalYards = (sc.front_9.yards_total || 0) + (sc.back_9.yards_total || 0);

  // Score diff color
  const diffColor = diff > 0 ? "rgba(255,59,48,0.9)" : diff < 0 ? "rgba(52,199,89,0.9)" : "inherit";

  // Target
  let targetHtml = "";
  if (sc.target_score && sc.target_score !== "N/A") {
    const td = sc.total_score - sc.target_score;
    targetHtml = `<span class="sc-header-target">Target ${sc.target_score} (${td >= 0 ? "+" : ""}${td})</span>`;
  }

  // Round info pills
  const holesLabel = sc.holes_choice === "front_9" ? "Front 9" : sc.holes_choice === "back_9" ? "Back 9" : "18 Holes";
  let pills = `<span class="sc-pill">${holesLabel}</span>`;
  pills += `<span class="sc-pill">${sc.round_type === "scramble" ? "Scramble" : "Solo"}</span>`;
  if (!sc.is_serious) pills += `<span class="sc-pill">Casual</span>`;
  if (sc.is_sim) pills += `<span class="sc-pill">Sim</span>`;

  // Tee dot pill
  const teeDotBorder = teeCSS === "#FFFFFF" ? "1px solid rgba(0,0,0,0.2)" : "none";
  const teePill = `<span class="sc-pill"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${teeCSS};border:${teeDotBorder};vertical-align:middle;margin-right:4px"></span>${esc(teeColor)} Tees</span>`;

  // Build scorecard grids — traditional horizontal format
  function buildNine(label, pars, scores, yardages, startHole, putts, hcps, strokes) {
    if (!pars || !pars.length) return "";
    putts = putts || [];
    strokes = strokes || [];

    // Header row (hole numbers)
    let holeRow = `<div class="sc-cell sc-cell-header sc-cell-hole"></div>`;
    for (let i = 0; i < pars.length; i++)
      holeRow += `<div class="sc-cell sc-cell-header sc-cell-hole">${startHole + i + 1}</div>`;
    holeRow += `<div class="sc-cell sc-cell-header sc-cell-hole">${label}</div>`;

    // Yardage row
    let yardRow = `<div class="sc-cell sc-cell-header sc-cell-yard">YDS</div>`;
    let yardTotal = 0;
    for (let i = 0; i < pars.length; i++) {
      const y = yardages && yardages[i] ? yardages[i] : "";
      yardTotal += (yardages && yardages[i]) || 0;
      yardRow += `<div class="sc-cell sc-cell-yard">${y}</div>`;
    }
    yardRow += `<div class="sc-cell sc-cell-total sc-cell-yard">${yardTotal || ""}</div>`;

    // Par row
    let parRow = `<div class="sc-cell sc-cell-header" style="font-weight:700;font-size:10px;color:var(--text2)">PAR</div>`;
    let parTotal = 0;
    for (let i = 0; i < pars.length; i++) {
      parTotal += pars[i];
      parRow += `<div class="sc-cell sc-cell-par">${pars[i]}</div>`;
    }
    parRow += `<div class="sc-cell sc-cell-total">${parTotal}</div>`;

    // Score row
    let scoreRow = `<div class="sc-cell sc-cell-header" style="font-weight:700;font-size:10px;color:var(--text)">ST</div>`;
    let scoreTotal = 0;
    let hasScores = false;
    for (let i = 0; i < pars.length; i++) {
      const s = scores && i < scores.length ? scores[i] : null;
      if (s != null) {
        hasScores = true;
        scoreTotal += s;
        scoreRow += scoreCellHtml(s, pars[i], putts[i], sc.is_sim, strokes[i]);
      } else {
        scoreRow += `<div class="sc-cell" style="color:var(--text3)">—</div>`;
      }
    }
    scoreRow += `<div class="sc-cell sc-cell-total">${hasScores ? scoreTotal : ""}</div>`;

    if (!hasScores && !scores.length) return "";

    return `
      <div class="sc-wrap">
        <div class="sc-grid sc-grid-9">
          ${holeRow}${yardRow}${parRow}${hcpRowHtml(hcps, pars.length)}${scoreRow}
        </div>
      </div>`;
  }

  const f9 = sc.front_9,
    b9 = sc.back_9;
  const frontGrid = buildNine("FRONT OUT", f9.pars, f9.scores, f9.yardages, 0, f9.putts, f9.hole_hcp, f9.strokes);
  const backGrid = buildNine("BACK IN", b9.pars, b9.scores, b9.yardages, 9, b9.putts, b9.hole_hcp, b9.strokes);
  const netHtml =
    sc.net_total != null ? `<span class="sc-header-net">Net ${sc.net_total} · CH ${sc.course_handicap}</span>` : "";

  // Totals summary row — shown for all completed rounds
  let totalsHtml = "";
  if (frontGrid || backGrid) {
    const teeTopBorder = `border-top:2px solid ${teeCSS}`;
    let cols = "";
    if (frontGrid && backGrid) {
      const f9 = sc.front_9.score_total,
        b9 = sc.back_9.score_total;
      const f9p = sc.front_9.par_total,
        b9p = sc.back_9.par_total;
      cols = `
        <div><div class="muted-xs">FRONT</div><div style="font-size:18px;font-weight:700">${f9 || "—"}</div></div>
        <div><div class="muted-xs">BACK</div><div style="font-size:18px;font-weight:700">${b9 || "—"}</div></div>
        <div><div class="muted-xs">TOTAL</div><div style="font-size:22px;font-weight:800">${sc.total_score}</div></div>
        <div><div class="muted-xs">PAR</div><div style="font-size:18px;font-weight:700">${f9p + b9p}</div></div>
        <div><div class="muted-xs">+/−</div><div style="font-size:18px;font-weight:700;color:${diffColor}">${ds}</div></div>`;
    } else {
      const nine = frontGrid ? sc.front_9 : sc.back_9;
      const label = frontGrid ? "FRONT" : "BACK";
      cols = `
        <div><div class="muted-xs">${label}</div><div style="font-size:22px;font-weight:800">${nine.score_total || "—"}</div></div>
        <div><div class="muted-xs">PAR</div><div style="font-size:18px;font-weight:700">${nine.par_total}</div></div>
        <div><div class="muted-xs">+/−</div><div style="font-size:18px;font-weight:700;color:${diffColor}">${ds}</div></div>`;
    }
    totalsHtml = `<div class="sc-totals" style="${teeTopBorder}">${cols}</div>`;
  }

  v.innerHTML = `
    <div class="sc-page">
    <!-- Tee-colored header card -->
    <div class="sc-header-card" style="background:${headerBg};color:${headerFg};border:${headerBorder}">
      <div class="sc-header-stripe" style="background:${teeCSS}"></div>
      <div class="sc-header-main">
        <div class="sc-header-left">
          <div class="sc-header-course">${esc(sc.course_name)}</div>
          <div class="sc-header-meta">${esc([sc.club_name, dateStr, totalYards ? totalYards + " yds" : ""].filter(Boolean).join(" · "))}</div>
        </div>
        <div class="sc-header-right">
          <div class="sc-header-total">${sc.total_score}</div>
          <div class="sc-header-diff" style="background:${headerFg === "#FFFFFF" ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.08)"}">${ds === "E" ? "Even" : ds}<span class="sc-header-diff-lbl">par</span></div>
        </div>
      </div>
      <div class="sc-header-footer" style="border-top-color:${headerFg === "#FFFFFF" ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.1)"}">
        ${teePill}${pills}${targetHtml}${netHtml}
      </div>
    </div>

    ${sc.net_total != null ? '<div class="sc-toolbar"><span class="muted-xs sc-legend"><span class="sc-stroke-dots sc-legend-dot"><i></i></span> handicap stroke</span></div>' : ""}
    <!-- Scorecard grids -->
    ${frontGrid}
    ${backGrid}
    ${totalsHtml}

    ${sc.notes ? `<div class="sc-notes"><div class="sc-notes-title">Notes</div><div class="sc-notes-body">${esc(sc.notes)}</div></div>` : ""}

    <div class="sc-actions">
      <button class="btn btn-red" style="flex:0;padding:10px 20px;font-size:13px;display:flex;align-items:center;gap:6px" onclick="delRound(${S.viewRoundIdx})"><img src="/static/trash-96.png" class="icon-16"> Delete</button>
      <div style="flex:1"></div>
    </div>
    </div>
  `;
}

async function delRound(idx) {
  showConfirm("Delete Round?", "This cannot be undone.", "Delete", async () => {
    await DEL(`/api/rounds/${idx}`);
    clearStatsCache();
    nav("rounds");
  });
}

/* ================================================================
   START SESSION — action sheet: round vs practice
   ================================================================ */
function showStartSessionSheet() {
  const el = _showDialog(`
    <div class="dialog-sheet">
      <div class="dialog-card">
        <div class="dialog-title">Start Session</div>
        <div class="dialog-sep"></div>
        <button class="dialog-btn" id="dlg-round" style="display:flex;align-items:center;justify-content:center;gap:8px"><img src="/static/golf-cart-96.png" style="width:20px;height:20px;object-fit:contain"> Log a Round</button>
        <div class="dialog-sep"></div>
        <button class="dialog-btn" id="dlg-practice" style="display:flex;align-items:center;justify-content:center;gap:8px"><img src="/static/golf-clubs-96.png" style="width:20px;height:20px;object-fit:contain"> Practice Session</button>
      </div>
      <div class="dialog-card" style="margin-top:8px">
        <button class="dialog-btn" id="dlg-cancel">Cancel</button>
      </div>
    </div>`);
  el.querySelector<HTMLElement>("#dlg-round").onclick = () => {
    el.remove();
    startLog();
  };
  el.querySelector<HTMLElement>("#dlg-practice").onclick = () => {
    el.remove();
    startTraining();
  };
  el.querySelector<HTMLElement>("#dlg-cancel").onclick = () => el.remove();
}

/* ================================================================
   TRAINING SESSION
   ================================================================ */
let T: any = {
  template: [],
  drillStates: [],
  date: "",
  notes: "",
  selectedCategories: [],
  selectedClubs: {},
  activeCatIdx: 0,
  wedgeMatrix: {},
};
const CLUB_ORDER = [
  "LW",
  "SW",
  "GW",
  "PW",
  "9 Iron",
  "8 Iron",
  "7 Iron",
  "6 Iron",
  "5 Iron",
  "4 Iron",
  "3 Iron",
  "2 Iron",
  "5 Hybrid",
  "4 Hybrid",
  "3 Hybrid",
  "2 Hybrid",
  "7 Wood",
  "5 Wood",
  "3 Wood",
  "Driver",
];

async function startTraining() {
  T.template = await GET("/api/training/template");
  T.date = new Date().toISOString().substring(0, 10);
  T.notes = "";
  T.drillStates = [];
  T.wedgeMatrix = {};
  for (const cat of T.template) {
    if (cat.resultType === "wedge_matrix") {
      T.drillStates.push({
        category: cat.category,
        name: "Total Balls",
        resultType: "wedge_matrix",
        completed: false,
        skipped: false,
        result: "",
        pendingPartialUpdates: [],
      });
    } else {
      for (const drill of cat.drills) {
        T.drillStates.push({
          category: cat.category,
          name: drill.name,
          club: cat.clubs && cat.clubs.length === 1 ? cat.clubs[0] : null,
          resultType: drill.resultType,
          completed: false,
          skipped: false,
          result: "",
        });
      }
    }
  }
  const draft = getTrainingDraft();
  if (draft && draft.drillStates && draft.drillStates.length === T.drillStates.length) {
    T.drillStates = draft.drillStates;
    T.date = draft.date || T.date;
    T.notes = draft.notes || "";
    T.selectedCategories = draft.selectedCategories || T.template.map((c) => c.category);
    T.selectedClubs = draft.selectedClubs || _defaultSelectedClubs();
    T.activeCatIdx = draft.activeCatIdx || 0;
    T.wedgeMatrix = draft.wedgeMatrix || {};
    clearTrainingDraft();
    show("training");
    return;
  }
  // Fresh session: nothing pre-selected — the user picks categories and clubs.
  T.selectedCategories = [];
  T.selectedClubs = {};
  T.wedgeMatrix = {};
  T.activeCatIdx = 0;
  show("training-setup");
}

function _defaultSelectedClubs() {
  const sc = {};
  for (const cat of T.template) {
    if (cat.resultType === "wedge_matrix" && cat.wedge_clubs) {
      sc[cat.category] = cat.wedge_clubs.map((c) => c.name);
    } else if (cat.clubs && cat.clubs.length) {
      sc[cat.category] = [...cat.clubs];
    }
  }
  return sc;
}

function _buildCatDrillMap() {
  const map = {};
  let idx = 0;
  for (const cat of T.template) {
    if (cat.resultType === "wedge_matrix") {
      map[cat.category] = { baseIdx: idx, count: 1, isWedgeMatrix: true };
      idx++;
    } else {
      map[cat.category] = { baseIdx: idx, count: cat.drills.length, isWedgeMatrix: false };
      idx += cat.drills.length;
    }
  }
  return map;
}

function _renderDrillRows(cat, baseIdx) {
  if (cat.resultType === "wedge_matrix") return _renderWedgeMatrix(cat);

  const selClubs = T.selectedClubs[cat.category];
  let drillRows = "";

  for (let i = 0; i < cat.drills.length; i++) {
    const drill = cat.drills[i];
    const idx = baseIdx + i;
    const state = T.drillStates[idx];
    if (!state) continue;

    // Filter by selected clubs when drill is per-club
    const drillClub = drill.clubName || null;
    if (drillClub && selClubs && !selClubs.includes(drillClub)) continue;

    const isDone = state.completed;

    if (drill.resultType === "check") {
      drillRows += `
        <div class="drill-row" onclick="toggleDrill(${idx})">
          <div class="drill-row-check">
            <div class="drill-circle${isDone ? " done" : ""}" id="circle-${idx}"></div>
            <div class="drill-body"><div class="drill-title">${esc(drill.name)}</div></div>
          </div>
        </div>`;
    } else if (drill.resultType === "streak") {
      drillRows += `
        <div class="drill-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
          <div class="drill-title" style="flex:1">${esc(drill.name)}</div>
          <input class="drill-streak-input" type="number" inputmode="numeric" placeholder="0"
                 value="${esc(state.result)}" style="width:64px"
                 oninput="handleStreak(${idx},this.value)">
        </div>`;
    } else if (drill.resultType === "count") {
      const val = parseInt(state.result) || 0;
      const target = drill.target || null;
      const ydSpan = drill.distance
        ? ` <span style="font-size:14px;font-weight:500;color:var(--text2)">${drill.distance} yd</span>`
        : "";
      drillRows += `
        <div class="drill-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
          <div style="flex:1">
            <div class="drill-title" style="font-size:17px">${esc(drill.name)}${ydSpan}</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            <div class="drill-stepper">
              <button class="drill-stepper-btn" onclick="stepCount(${idx},-1)">−</button>
              <div class="drill-stepper-val" id="step-val-${idx}">${val}</div>
              <button class="drill-stepper-btn" onclick="stepCount(${idx},1)">+</button>
            </div>
            ${target ? `<span class="drill-stepper-target">/ ${target}</span>` : ""}
          </div>
        </div>`;
    } else if (drill.resultType === "pct") {
      const parts = (state.result || "").split("/");
      const made = parts[0] || "";
      const hit = parts[1] || "";
      const pctTxt = made && hit && parseInt(hit) > 0 ? Math.round((parseInt(made) / parseInt(hit)) * 100) + "%" : "";
      drillRows += `
        <div class="drill-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
          <div class="drill-title" style="flex:1">${esc(drill.name)}</div>
          <div class="drill-pct-row">
            <input class="drill-pct-input" type="number" inputmode="numeric" placeholder="0"
                   value="${esc(made)}" oninput="updatePct(${idx},'made',this.value)">
            <span class="drill-pct-sep">/</span>
            <input class="drill-pct-input" type="number" inputmode="numeric" placeholder="0"
                   value="${esc(hit)}" oninput="updatePct(${idx},'hit',this.value)">
            <span class="drill-pct-live" id="pct-live-${idx}">${pctTxt}</span>
          </div>
        </div>`;
    } else if (drill.resultType === "distance") {
      const pitchDists =
        cat.distances && cat.distances.length ? cat.distances : [50, 60, 70, 80, 90, 100, 110, 120, 130];
      const chips = pitchDists
        .map(
          (d) =>
            `<button class="drill-distance-chip${state.result === String(d) ? " selected" : ""}"
             onclick="pickPitchDist(${idx},${d})">${d}</button>`,
        )
        .join("");
      const selTxt = state.result ? `<strong>${esc(state.result)} yds</strong>` : "";
      drillRows += `
        <div class="drill-row">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <div class="drill-title">${esc(drill.name)}</div>
            <div id="dist-sel-${idx}" style="font-size:13px;color:var(--accent)">${selTxt}</div>
          </div>
          <div class="drill-distance-chips" id="dist-chips-${idx}">${chips}</div>
        </div>`;
    }
  }
  return drillRows;
}

function _renderWedgeMatrix(cat) {
  const wedgeClubs = cat.wedge_clubs || [];
  const selectedWedges = new Set(Object.keys(T.wedgeMatrix));
  const swings = ["1/4", "1/2", "3/4", "Full"];

  let clubCards = "";
  for (const c of wedgeClubs) {
    if (!selectedWedges.has(c.name)) continue;
    const wm = T.wedgeMatrix[c.name] || {};
    let rows = "";
    for (let si = 0; si < swings.length; si++) {
      const sw = swings[si];
      const isLast = si === swings.length - 1;
      const storedDist = sw === "Full" ? c.full || null : (c.partials || {})[sw] || null;
      const distLabel = storedDist ? `${storedDist} yd` : "—";
      const count = (wm[sw] || {}).count || 0;
      const showSaveBtn = count >= 8 && storedDist !== null;
      const confirmBtn = showSaveBtn
        ? `<button style="font-size:11px;color:var(--accent);background:none;border:none;cursor:pointer;padding:0;margin-left:4px" onclick="confirmWedgeUpdate('${esc(c.name)}','${sw}',${storedDist})">💾</button>`
        : "";
      rows += `<div style="display:flex;align-items:center;gap:8px;padding:8px 0;${isLast ? "" : "border-bottom:1px solid var(--sep)"}">
        <div style="width:34px;font-size:13px;font-weight:600;color:var(--text2)">${sw}</div>
        <div style="width:44px;font-size:12px;color:var(--text2)">${distLabel}</div>
        <div style="flex:1"></div>
        <div class="drill-stepper">
          <button class="drill-stepper-btn" onclick="stepWedge('${esc(c.name)}','${sw}',-1)">−</button>
          <div class="drill-stepper-val" id="wm-${esc(c.name)}-${sw}">${count}</div>
          <button class="drill-stepper-btn" onclick="stepWedge('${esc(c.name)}','${sw}',1)">+</button>
        </div>
        <div style="width:28px;font-size:12px;color:var(--text2)">/10${confirmBtn}</div>
      </div>`;
    }
    clubCards += `<div style="margin-bottom:10px;background:var(--card);border-radius:12px;padding:2px 12px 4px;border:1px solid var(--sep)">
      <div style="font-size:14px;font-weight:700;padding:10px 0 4px;border-bottom:1px solid var(--sep)">${esc(c.name)}</div>
      ${rows}
    </div>`;
  }

  return clubCards;
}

function stepWedge(clubName, swing, delta) {
  if (!T.wedgeMatrix[clubName]) T.wedgeMatrix[clubName] = {};
  if (!T.wedgeMatrix[clubName][swing]) T.wedgeMatrix[clubName][swing] = { count: 0 };
  T.wedgeMatrix[clubName][swing].count = Math.max(0, Math.min(10, (T.wedgeMatrix[clubName][swing].count || 0) + delta));
  const el = document.getElementById(`wm-${clubName}-${swing}`);
  if (el) el.textContent = T.wedgeMatrix[clubName][swing].count;
  const wmStateIdx = T.drillStates.findIndex((d) => d.resultType === "wedge_matrix");
  if (wmStateIdx >= 0) {
    const total = Object.values(T.wedgeMatrix)
      .flatMap((sw) => Object.values(sw))
      .reduce((s, v) => s + (v.count || 0), 0);
    T.drillStates[wmStateIdx].completed = total > 0;
    T.drillStates[wmStateIdx].result = total > 0 ? String(total) : "";
  }
  saveTrainingDraft();
}

async function confirmWedgeUpdate(clubName, swing, dist) {
  const club = await GET(`/api/clubs`);
  const c = (club || []).find((x) => x.name === clubName);
  if (!c) return;
  const partials = Object.assign({}, c.partials || {});
  if (swing === "Full") {
    await PUT(`/api/clubs/${encodeURIComponent(clubName)}`, {
      name: clubName,
      distance: dist,
      notes: c.notes || "",
      partials,
    });
  } else {
    partials[swing] = dist;
    await PUT(`/api/clubs/${encodeURIComponent(clubName)}`, {
      name: clubName,
      distance: c.distance,
      notes: c.notes || "",
      partials,
    });
  }
  // Record in pending updates on the wedge matrix drill state
  const wmStateIdx = T.drillStates.findIndex((d) => d.resultType === "wedge_matrix");
  if (wmStateIdx >= 0) {
    if (!T.drillStates[wmStateIdx].pendingPartialUpdates) T.drillStates[wmStateIdx].pendingPartialUpdates = [];
    T.drillStates[wmStateIdx].pendingPartialUpdates.push({ club: clubName, swing, dist });
  }
}

const _CAT_DISPLAY = { "RANGE WARM-UP": "WARMUP", "WEDGE MATRIX": "PITCHING" };
function _catDisplayName(n) {
  return _CAT_DISPLAY[n] || n;
}

function _catClubNames(cat) {
  if (cat.resultType === "wedge_matrix" && cat.wedge_clubs) {
    return cat.wedge_clubs.map((wc) => wc.name);
  }
  return cat.clubs || [];
}

function renderTrainingSetup() {
  const v = document.getElementById("v-training-setup");
  if (!T.template.length) {
    v.innerHTML = '<div class="hint">Loading…</div>';
    return;
  }

  const sections = T.template
    .map((cat) => {
      const sel = T.selectedCategories.includes(cat.category);
      const displayName = _catDisplayName(cat.category);
      const clubs = _catClubNames(cat)
        .slice()
        .sort((a, b) => {
          const ai = CLUB_ORDER.indexOf(a),
            bi = CLUB_ORDER.indexOf(b);
          return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
        });
      const clubChips =
        sel && clubs.length
          ? clubs
              .map((c) => {
                const isSel = (T.selectedClubs[cat.category] || []).includes(c);
                return `<button class="drill-distance-chip${isSel ? " selected" : ""}" style="font-size:12px" onclick="tsClubToggle('${esc(cat.category)}','${esc(c)}')">${esc(c)}</button>`;
              })
              .join("")
          : "";
      const clubsRow = clubChips
        ? `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">${clubChips}</div>`
        : "";
      return `
      <div style="margin-bottom:${clubsRow ? "18px" : "10px"}">
        <button class="drill-distance-chip${sel ? " selected" : ""}" style="font-size:13px" onclick="tsCatToggle('${esc(cat.category)}')">${esc(displayName)}</button>
        ${clubsRow}
      </div>`;
    })
    .join("");

  v.innerHTML = `
    <div class="page-header" style="display:flex;justify-content:space-between;align-items:center">
      <button class="back-btn" onclick="show('home')" style="margin-bottom:0">‹ Home</button>
      <div class="page-title">Practice</div>
    </div>
    <div style="padding:0 16px 12px;display:flex;align-items:center;gap:10px">
      <label style="font-size:13px;color:var(--text2);font-weight:600">Date</label>
      <input type="date" class="form-input" style="flex:1;max-width:180px" value="${T.date}" onchange="T.date=this.value">
    </div>
    <div style="padding:0 16px 16px">${sections}</div>
    <div style="padding:0 16px 8px">
      <button class="btn btn-primary" onclick="tsStartActive()">Start Session →</button>
    </div>
    <div style="height:16px"></div>
  `;
}

function tsCatToggle(catName) {
  const i = T.selectedCategories.indexOf(catName);
  if (i >= 0) T.selectedCategories.splice(i, 1);
  else T.selectedCategories.push(catName);
  renderTrainingSetup();
}

function tsClubToggle(catName, clubName) {
  if (!T.selectedClubs[catName]) T.selectedClubs[catName] = [];
  const arr = T.selectedClubs[catName];
  const i = arr.indexOf(clubName);
  if (i >= 0) arr.splice(i, 1);
  else arr.push(clubName);
  renderTrainingSetup();
}

function tsStartActive() {
  // Filter selected categories: no-club cats kept as-is; club cats only if ≥1 club selected
  const sessionCats = T.template
    .filter((cat) => {
      if (!T.selectedCategories.includes(cat.category)) return false;
      const clubs = _catClubNames(cat);
      if (!clubs.length) return true; // WARMUP, PUTTING — no club filter
      return (T.selectedClubs[cat.category] || []).length > 0;
    })
    .map((c) => c.category);
  T.selectedCategories = sessionCats;

  // Init wedge matrix counts only for selected wedge clubs
  const wedgeCat = T.template.find((c) => c.category === "WEDGE MATRIX");
  if (wedgeCat) {
    const selWedges = new Set(T.selectedClubs["WEDGE MATRIX"] || []);
    const fresh = {};
    for (const wc of wedgeCat.wedge_clubs || []) {
      if (selWedges.has(wc.name)) {
        fresh[wc.name] = T.wedgeMatrix[wc.name] || {
          "1/4": { count: 0 },
          "1/2": { count: 0 },
          "3/4": { count: 0 },
          Full: { count: 0 },
        };
      }
    }
    T.wedgeMatrix = fresh;
  }

  T.activeCatIdx = 0;
  show("training");
}

function renderTraining() {
  const v = document.getElementById("v-training");
  if (!T.template.length || !T.selectedCategories.length) {
    v.innerHTML = '<div class="hint">Loading…</div>';
    return;
  }

  const catMap = _buildCatDrillMap();
  const selCats = T.selectedCategories;
  const total = selCats.length;
  const curIdx = Math.max(0, Math.min(T.activeCatIdx, total - 1));
  T.activeCatIdx = curIdx;
  const catName = selCats[curIdx];
  const cat = T.template.find((c) => c.category === catName);
  if (!cat) {
    v.innerHTML = '<div class="hint">Category not found.</div>';
    return;
  }

  const info = catMap[catName] || { baseIdx: 0 };
  const pct = Math.round(((curIdx + 1) / total) * 100);
  const isLast = curIdx === total - 1;

  const instructionsBanner = cat.instructions ? `<div class="drill-instructions">${esc(cat.instructions)}</div>` : "";
  const drillRows = _renderDrillRows(cat, info.baseIdx);

  const notesHtml = isLast
    ? `
    <div class="card" style="margin-top:4px">
      <label class="form-label">Notes (optional)</label>
      <textarea class="form-input" rows="3" placeholder="How did the session go?" oninput="T.notes=this.value">${esc(T.notes)}</textarea>
    </div>`
    : "";

  const prevBtn =
    curIdx > 0
      ? `<button class="btn" style="flex:1" onclick="trainingNav(-1)">← Prev</button>`
      : `<button class="btn" style="flex:1;opacity:0.3" disabled>← Prev</button>`;
  const nextBtn = isLast
    ? `<button id="btn-save-session" class="btn btn-primary" style="flex:2" onclick="saveTrainingSession()">Save Session</button>`
    : `<button class="btn btn-primary" style="flex:2" onclick="trainingNav(1)">Next →</button>`;

  const instrBlock = instructionsBanner
    ? `<div class="drill-section" style="margin-bottom:4px"><div class="drill-card">${instructionsBanner}</div></div>`
    : "";

  v.innerHTML = `
    <div class="page-header" style="display:flex;justify-content:space-between;align-items:center">
      <button class="back-btn" onclick="saveTrainingDraft();show('training-setup')" style="margin-bottom:0">‹ Back</button>
      <div style="text-align:right">
        <div style="font-size:12px;color:var(--text2)">${curIdx + 1} of ${total}</div>
      </div>
    </div>
    <div style="margin:0 16px 12px;background:var(--sep);border-radius:4px;height:4px">
      <div style="width:${pct}%;height:4px;background:var(--accent);border-radius:4px;transition:width 0.2s"></div>
    </div>
    ${instrBlock}
    <div class="drill-section" id="training-swipe-area">
      <div class="drill-section-header">
        <span class="drill-section-title">${esc(_catDisplayName(cat.category))}</span>
      </div>
      ${
        cat.resultType === "wedge_matrix"
          ? `<div style="padding:4px 0">${drillRows}</div>`
          : `<div class="drill-card">${drillRows}</div>`
      }
    </div>
    ${notesHtml}
    <div style="padding:8px 16px 8px;display:flex;gap:8px">
      ${prevBtn}
      ${nextBtn}
    </div>
    <div style="height:16px"></div>
  `;

  // Touch swipe support
  let _tx = 0;
  const sw = document.getElementById("training-swipe-area");
  if (sw) {
    sw.addEventListener(
      "touchstart",
      (e) => {
        _tx = e.touches[0].clientX;
      },
      { passive: true },
    );
    sw.addEventListener(
      "touchend",
      (e) => {
        const dx = e.changedTouches[0].clientX - _tx;
        if (Math.abs(dx) >= 50) trainingNav(dx < 0 ? 1 : -1);
      },
      { passive: true },
    );
  }
}

function trainingNav(delta) {
  saveTrainingDraft();
  T.activeCatIdx = Math.max(0, Math.min(T.activeCatIdx + delta, T.selectedCategories.length - 1));
  renderTraining();
  document.getElementById("v-training") && (document.getElementById("v-training").scrollTop = 0);
  const contentEl = document.getElementById("content");
  if (contentEl) contentEl.scrollTop = 0;
}

function _updateDrillCounter() {
  const done = T.drillStates.filter((d) => d.completed).length;
  const el = document.getElementById("drill-counter");
  if (el) el.textContent = `${done}/${T.drillStates.length} complete`;
  saveTrainingDraft();
}

function toggleDrill(idx) {
  const state = T.drillStates[idx];
  state.completed = !state.completed;
  const circle = document.getElementById(`circle-${idx}`);
  if (circle) circle.className = `drill-circle${state.completed ? " done" : ""}`;
  _updateDrillCounter();
}

function handleStreak(idx, val) {
  T.drillStates[idx].result = val;
  T.drillStates[idx].completed = !!val;
  const circle = document.getElementById(`circle-${idx}`);
  if (circle) circle.className = `drill-circle${val ? " done" : ""}`;
  _updateDrillCounter();
}

function stepCount(idx, delta) {
  const state = T.drillStates[idx];
  const next = Math.max(0, (parseInt(state.result) || 0) + delta);
  state.result = String(next);
  state.completed = next > 0;
  const el = document.getElementById(`step-val-${idx}`);
  if (el) el.textContent = next as any;
  const circle = document.getElementById(`circle-${idx}`);
  if (circle) circle.className = `drill-circle${state.completed ? " done" : ""}`;
  _updateDrillCounter();
}

function updatePct(idx, field, val) {
  const state = T.drillStates[idx];
  const parts = (state.result || "/").split("/");
  const made = field === "made" ? val : parts[0] || "";
  const hit = field === "hit" ? val : parts[1] || "";
  state.result = `${made}/${hit}`;
  state.completed = !!(made && hit);
  const circle = document.getElementById(`circle-${idx}`);
  if (circle) circle.className = `drill-circle${state.completed ? " done" : ""}`;
  const liveEl = document.getElementById(`pct-live-${idx}`);
  if (liveEl) {
    const m = parseInt(made),
      h = parseInt(hit);
    liveEl.textContent = m >= 0 && h > 0 ? Math.round((m / h) * 100) + "%" : "";
  }
  _updateDrillCounter();
}

function pickPitchDist(idx, dist) {
  const state = T.drillStates[idx];
  state.result = String(dist);
  state.completed = true;
  const chipContainer = document.getElementById(`dist-chips-${idx}`);
  if (chipContainer) {
    chipContainer.querySelectorAll(".drill-distance-chip").forEach((btn) => {
      btn.classList.toggle("selected", btn.textContent === String(dist));
    });
  }
  const circle = document.getElementById(`circle-${idx}`);
  if (circle) circle.className = "drill-circle done";
  const selEl = document.getElementById(`dist-sel-${idx}`);
  if (selEl) selEl.innerHTML = `Selected: <strong>${dist} yds</strong>`;
  _updateDrillCounter();
}

async function saveTrainingSession() {
  const btn = document.getElementById("btn-save-session") as HTMLButtonElement;
  if (btn) {
    btn.disabled = true;
    btn.style.opacity = "0.6";
  }
  // ensure template and drills are populated
  if (!T.template.length) {
    T.template = await GET("/api/training/template");
  }
  if (!T.drillStates.length && T.template.length) {
    for (const cat of T.template) {
      if (cat.resultType === "wedge_matrix") {
        T.drillStates.push({
          category: cat.category,
          name: "Total Balls",
          resultType: "wedge_matrix",
          completed: false,
          skipped: false,
          result: "",
          pendingPartialUpdates: [],
        });
      } else {
        for (const drill of cat.drills) {
          T.drillStates.push({
            category: cat.category,
            name: drill.name,
            club: cat.clubs && cat.clubs.length === 1 ? cat.clubs[0] : null,
            resultType: drill.resultType,
            completed: false,
            skipped: false,
            result: "",
          });
        }
      }
    }
  }
  // result already synced via oninput handlers
  const payload = {
    date: T.date,
    drills: T.drillStates,
    notes: T.notes,
  };
  const res = await POST("/api/training", payload);
  if (res && res.ok === false) {
    if (btn) {
      btn.disabled = false;
      btn.style.opacity = "1";
    }
    showAlert("Save Failed", res.error || "Unknown error");
    return;
  }
  clearTrainingDraft();
  const completed = T.drillStates.filter((d) => d.completed && !d.skipped).length;
  showAlert("Session Saved!", `${completed}/${T.drillStates.length} complete · ${T.date}`);
  T = {
    template: [],
    drillStates: [],
    date: "",
    notes: "",
    selectedCategories: [],
    selectedClubs: {},
    activeCatIdx: 0,
    wedgeMatrix: {},
  };
  navHome();
}

async function renderTrainingHistory() {
  const v = document.getElementById("v-training-history");
  v.innerHTML =
    '<div class="page-header"><div class="page-title">Practice History</div></div><div class="hint">Loading…</div>';
  const sessions = await GET("/api/training");
  if (!sessions.length) {
    v.innerHTML = `<div class="page-header"><button class="back-btn" onclick="show('home')">‹ Home</button><div class="page-title">Practice History</div></div>
      <div class="empty"><div class="empty-icon"><img src="/static/golf-clubs-96.png" style="width:80px;height:80px;object-fit:contain;display:block;margin:0 auto"></div><div class="empty-headline">No Sessions Yet</div><div class="empty-text">Start a practice session to track your improvement.</div></div>`;
    return;
  }
  let rows = "";
  for (const ts of sessions) {
    const drills = ts.drills || [];
    const total = drills.length;
    const done = drills.filter((d) => d.completed && !d.skipped).length;
    const cats = [...new Set(drills.map((d) => d.category))].join(" · ");
    const dateStr = (ts.date || "").substring(0, 10);

    // Drill detail rows
    let drillDetail = "";
    let lastCat = "";
    for (const d of drills) {
      if (d.category !== lastCat) {
        drillDetail += `<div style="font-size:11px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:0.5px;padding:8px 0 3px">${esc(d.category)}</div>`;
        lastCat = d.category;
      }
      const dotColor = d.completed ? "var(--green)" : "var(--sep)";
      const resultStr = d.result ? ` — ${esc(d.result)}` : "";
      drillDetail += `<div style="font-size:13px;padding:3px 0;display:flex;align-items:center;gap:6px"><span style="width:10px;height:10px;border-radius:50%;background:${dotColor};flex-shrink:0;display:inline-block"></span><span style="color:${d.completed ? "var(--text)" : "var(--text2)"}">${esc(d.name)}${resultStr}</span></div>`;
    }

    const noteHtml = ts.notes
      ? `<div style="font-size:13px;color:var(--text2);margin-top:8px;padding-top:8px;border-top:0.5px solid var(--sep)">${esc(ts.notes)}</div>`
      : "";

    rows += `<div class="card" style="margin-bottom:8px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
        <div>
          <div style="font-size:16px;font-weight:700">${dateStr}</div>
          <div style="font-size:12px;color:var(--text2);margin-top:1px">${esc(cats)}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="training-session-badge">${done}/${total}</span>
          <button onclick="deleteTrainingSession(${ts.id})" style="background:none;border:none;cursor:pointer;padding:4px"><img src="/static/trash-96.png" style="width:18px;height:18px;object-fit:contain"></button>
        </div>
      </div>
      ${drillDetail}
      ${noteHtml}
    </div>`;
  }

  v.innerHTML = `
    <div class="page-header">
      <button class="back-btn" onclick="show('home')">‹ Home</button>
      <div class="page-title">Practice History</div>
    </div>
    <div style="padding:0 16px">
      ${rows}
    </div>
    <div style="height:16px"></div>
  `;
}

async function deleteTrainingSession(id) {
  showConfirm("Delete Session?", "This cannot be undone.", "Delete", async () => {
    await DEL(`/api/training/${id}`);
    renderTrainingHistory();
  });
}

/* ================================================================
   LOG ROUND SETUP — club ▶ course, tee pills, scramble=not serious
   ================================================================ */
async function startLog() {
  // S.clubs is kept current by all club mutators — no need to re-fetch
  await _clubsReady;
  const [courses, prefs] = await Promise.all([GET("/api/courses"), GET("/api/prefs")]);
  if (!Array.isArray(courses)) {
    showAlert("Could Not Load Courses", (courses && courses.error) || "Check your connection and try again.");
    return;
  }
  S.courses = courses;
  if (prefs && !prefs.error) S.prefs = { ...S.prefs, ...prefs };
  // Keep the last-used course (fresh copy), else preselect home / most recent
  const cur = S.logCourse && S.courses.find((c) => c.name === S.logCourse.name);
  S.logCourse = cur || _defaultLogCourse();
  S.logMode = prefs.entry_mode || "quick";
  S.logType = "solo";
  S.logSerious = true;
  S.logHoles = "full_18";
  S.logIsSim = false;
  show("log-setup");
}

function renderLogSetup() {
  const v = document.getElementById("v-log-setup");
  if (!S.courses.length) {
    v.innerHTML = `<div class="page-title">Log Round</div>
      <div class="card"><div class="section-head">No courses added yet</div><div style="font-size:11px;color:var(--text2);padding:12px 0">Add a course before logging a round.</div>
      <button class="btn btn-primary" onclick="nav('courses')">➕ Add Course</button></div>`;
    return;
  }

  const _td = new Date();
  const _p = (n) => String(n).padStart(2, "0");
  const today = `${_td.getFullYear()}-${_p(_td.getMonth() + 1)}-${_p(_td.getDate())}`;

  // Auto-select scramble disables serious
  const seriousDisabled = S.logType === "scramble";
  const seriousChecked = S.logSerious && !seriousDisabled;

  const editing = !!S.logEditSnap;
  const _draft = editing ? null : getDraft(); // editing = the draft IS this round
  let _draftBanner = "";
  if (_draft) {
    const dc = S.courses.find((c) => c.name === _draft.courseName);
    if (!dc) {
      clearDraft();
    } else {
      const hole = (_draft.currentHoleIdx || 0) + 1;
      const total = (_draft.holesToScore || []).length;
      _draftBanner = `<div class="draft-banner">
      <div class="draft-banner-info">
        <div class="draft-banner-title">Resume in-progress round?</div>
        <div class="draft-banner-sub">${esc(_draft.courseName)} · Hole ${hole} of ${total}</div>
      </div>
      <div class="draft-banner-actions">
        <button class="draft-btn-resume" onclick="resumeDraft(getDraft())">Resume</button>
        <button class="draft-btn-discard" onclick="showConfirm('Discard Round?','This cannot be undone.','Discard',()=>{clearDraft();renderLogSetup();})">Discard</button>
      </div>
    </div>`;
    }
  }

  v.innerHTML = `
    <div class="page-header" style="display:flex;justify-content:space-between;align-items:center">
      <button class="back-btn" onclick="${editing ? "S.logEditSnap=null;show('log-notes')" : "show('home')"}" style="margin-bottom:0">${editing ? "‹ Review" : "‹ Home"}</button>
      <div class="page-title">${editing ? "Round Settings" : "Log Round"}</div>
    </div>

    ${_draftBanner}

    <div class="card">
      <div class="section-head" style="margin-bottom:8px">Course</div>
      <div id="ls-course-field"></div>
    </div>

    <div class="card">
      <div class="section-head" style="margin-bottom:8px">Tee Box</div>
      <div class="tee-pills" id="ls-tee-pills"></div>
    </div>

    <div class="card">
      <div class="form-group">
        <div class="form-label">Holes</div>
        <div class="radio-row" id="ls-holes">
          <button class="radio-opt${S.logHoles === "full_18" ? " active" : ""}" onclick="setR(this,'ls-holes');S.logHoles='full_18'">18 Holes</button>
          <button class="radio-opt${S.logHoles === "front_9" ? " active" : ""}" onclick="setR(this,'ls-holes');S.logHoles='front_9'">Front 9</button>
          <button class="radio-opt${S.logHoles === "back_9" ? " active" : ""}" onclick="setR(this,'ls-holes');S.logHoles='back_9'">Back 9</button>
        </div>
      </div>
      <div class="form-group">
        <div class="form-label">Date</div>
        <input type="date" class="form-input" id="ls-date" value="${editing && S.logDate ? S.logDate : today}">
      </div>
    </div>

    <div class="card">
      <button class="ls-options-toggle" onclick="S.logOptionsOpen=!S.logOptionsOpen;renderLogSetup()">
        <span class="ls-options-label">Options</span>
        <span class="ls-options-summary">${[
          S.logType === "scramble" ? "Scramble" : "Solo",
          S.logSerious && S.logType !== "scramble" ? "Handicap" : "Casual",
          S.logIsSim ? "Sim" : "IRL",
          S.logMode === "detailed" ? "Detailed" : "Quick",
        ].join(" · ")}</span>
        <span class="ls-options-chevron">${S.logOptionsOpen ? "▲" : "▼"}</span>
      </button>
      ${
        S.logOptionsOpen
          ? `
      <div style="padding-top:8px;border-top:0.5px solid var(--sep);margin-top:8px">
        <div class="form-label" style="font-weight:600;margin-bottom:6px">Round Type</div>
        <div class="radio-row" id="ls-type">
          <button class="radio-opt${S.logType === "solo" ? " active" : ""}" onclick="setR(this,'ls-type');S.logType='solo';lsTypeChanged()">Solo</button>
          <button class="radio-opt${S.logType === "scramble" ? " active" : ""}" onclick="setR(this,'ls-type');S.logType='scramble';lsTypeChanged()">Scramble</button>
        </div>
        <div class="check-row" id="ls-serious-row">
          <input type="checkbox" id="ls-serious" ${seriousChecked ? "checked" : ""} ${seriousDisabled ? "disabled" : ""} onchange="S.logSerious=this.checked">
          <label for="ls-serious" style="${seriousDisabled ? "opacity:0.4" : ""}">Serious round (counts toward handicap)</label>
        </div>
        <div class="check-row" id="ls-sim-row">
          <input type="checkbox" id="ls-sim" ${S.logIsSim ? "checked" : ""} ${editing ? "disabled" : ""} onchange="S.logIsSim=this.checked">
          <label for="ls-sim" style="${editing ? "opacity:0.4" : ""}">Simulator Round${editing ? " (locked — scores depend on it)" : ""}</label>
        </div>
        <div class="form-label" style="font-weight:600;margin:10px 0 6px">Entry Mode</div>
        <div class="radio-row" id="ls-mode" style="${editing ? "opacity:0.4;pointer-events:none" : ""}">
          <button class="radio-opt${S.logMode === "quick" ? " active" : ""}" onclick="setR(this,'ls-mode');S.logMode='quick'">Quick (scores only)</button>
          <button class="radio-opt${S.logMode === "detailed" ? " active" : ""}" onclick="setR(this,'ls-mode');S.logMode='detailed'">Detailed (scores + clubs)</button>
        </div>
      </div>
      `
          : ""
      }</div>

    <div class="card">
      <button class="btn btn-primary" onclick="beginEntry()">${editing ? "✓ Update Round" : "▶ Start Entering Scores"}</button>
    </div>
  `;

  renderCourseField();
  lsRefreshTees();
}

function setR(el, gid) {
  document
    .getElementById(gid)
    .querySelectorAll(".radio-opt")
    .forEach((b) => b.classList.remove("active"));
  el.classList.add("active");
}

function lsTypeChanged() {
  const cb = document.getElementById("ls-serious") as HTMLInputElement;
  const row = document.getElementById("ls-serious-row");
  if (S.logType === "scramble") {
    S.logSerious = false;
    cb.checked = false;
    cb.disabled = true;
    row.querySelector("label").style.opacity = "0.4";
  } else {
    cb.disabled = false;
    row.querySelector("label").style.opacity = "1";
  }
}

// Course selector field on the log-setup page. Tapping opens the picker sheet.
function renderCourseField() {
  const el = document.getElementById("ls-course-field");
  if (!el) return;
  const c = S.logCourse;
  if (c) {
    const tp = c.pars.reduce((a, b) => a + b, 0);
    el.innerHTML = `<div class="ls-course-field" onclick="openCourseSheet()">
      <div style="flex:1;min-width:0">
        <div class="ls-cf-club">${esc(c.club || "Other")} ${homeBadge(c.club)}</div>
        <div class="ls-cf-name">${esc(c.name)}</div>
        <div class="ls-cf-sub">${c.pars.length} holes · Par ${tp}</div>
      </div>
      <span class="ls-cf-chevron">Change ›</span>
    </div>`;
  } else {
    el.innerHTML = `<div class="ls-course-field placeholder" onclick="openCourseSheet()">
      <span>Select a course</span><span class="ls-cf-chevron">›</span>
    </div>`;
  }
}

/* ================================================================
   COURSE PICKER SHEET — club first, then course.
   Level 1: search + ★ Home club + Recent courses + All clubs.
   Level 2 (S.csClub set): that club's courses. A one-course club picks
   straight from level 1. Mid-round edits open locked on the round's club.
   "Recent" / "last played" come from /api/courses (server-side rounds).
   ================================================================ */
let _courseSheet = null;

// Courses grouped by club string ('' = no club), with recency per club.
function _csClubs() {
  const m = new Map();
  for (const c of S.courses) {
    const k = c.club || "";
    if (!m.has(k)) m.set(k, { club: k, courses: [], last: "" });
    const g = m.get(k);
    g.courses.push(c);
    if ((c.last_played || "") > g.last) g.last = c.last_played || "";
  }
  for (const g of m.values())
    g.courses.sort((a, b) => (b.last_played || "").localeCompare(a.last_played || "") || a.name.localeCompare(b.name));
  // Home first, then most recently played, then A-Z ("Other" last)
  return [...m.values()].sort(
    (a, b) =>
      (isHomeClub(b.club) as any) - (isHomeClub(a.club) as any) ||
      b.last.localeCompare(a.last) ||
      (!a.club as any) - (!b.club as any) ||
      a.club.localeCompare(b.club),
  );
}
function _shortDate(d) {
  if (!d) return "";
  const dt = new Date(d.substring(0, 10) + "T12:00:00");
  if (isNaN(dt as any)) return "";
  const now = new Date();
  return dt.toLocaleDateString(
    undefined,
    dt.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", year: "numeric" },
  );
}
function _teeDots(c) {
  return (c.tee_boxes || [])
    .map((t) => `<span class="tee-dot cs-tee-dot" style="background:${teeColorCSS(t.color)}"></span>`)
    .join("");
}

function openCourseSheet() {
  const lockClub = S.logEditSnap ? S.logEditSnap.club || "" : null;
  S.csClub = lockClub; // null = clubs list
  _courseSheet = _showDialog(`
    <div class="course-sheet" onclick="event.stopPropagation()">
      <div class="course-sheet-header">
        <input class="course-search" id="cs-search" type="search" placeholder="Search clubs or courses" autocomplete="off" oninput="csRender()">
        <button class="course-sheet-cancel" onclick="csClose()">Cancel</button>
      </div>
      <div class="course-sheet-list" id="cs-list"></div>
    </div>`);
  csRender();
}

function csClose() {
  if (_courseSheet) {
    _courseSheet.remove();
    _courseSheet = null;
  }
  S.csClub = null;
}
function csRender() {
  const l = document.getElementById("cs-list");
  if (!l) return;
  const q = ((document.getElementById("cs-search") as HTMLInputElement)?.value || "").trim().toLowerCase();
  l.innerHTML = csBuildListHtml(q);
  l.scrollTop = 0;
}
function csOpenClub(club) {
  const g = _csClubs().find((x) => x.club === club);
  if (!g) return;
  if (g.courses.length === 1) {
    csPick(g.courses[0].name);
    return;
  }
  S.csClub = club;
  const inp = document.getElementById("cs-search") as HTMLInputElement;
  if (inp) inp.value = "";
  csRender();
}
function csBackToClubs() {
  S.csClub = null;
  csRender();
}

// Course row. withClub: show the club as the bold first line (search/recent).
function csRow(c, withClub) {
  const tp = c.pars.reduce((a, b) => a + b, 0);
  const sel = S.logCourse && S.logCourse.name === c.name;
  const last = _shortDate(c.last_played);
  const meta = [`${c.pars.length} holes · Par ${tp}`, last ? `Played ${last}` : ""].filter(Boolean).join(" · ");
  return `<div class="cs-row${sel ? " sel" : ""}" onclick="csPick(${jsq(c.name)})">
    <div class="cs-row-main">
      ${withClub ? `<div class="cs-row-club">${esc(c.club || "Other")} ${homeBadge(c.club)}</div>` : ""}
      <div class="cs-row-name">${esc(c.name)}</div>
      <div class="cs-row-sub">${meta} <span class="cs-tee-dots">${_teeDots(c)}</span></div>
    </div>
    ${sel ? '<span class="cs-check">✓</span>' : ""}
  </div>`;
}

function csClubCard(g) {
  const home = isHomeClub(g.club);
  const n = g.courses.length;
  const last = _shortDate(g.last);
  const one = n === 1 ? g.courses[0] : null;
  const sub = one ? `${esc(one.name)} · Par ${one.pars.reduce((a, b) => a + b, 0)}` : `${n} courses`;
  const sel = S.logCourse && (S.logCourse.club || "") === g.club;
  return `<div class="cs-club-card${home ? " home" : ""}${sel ? " sel" : ""}" onclick="csOpenClub(${jsq(g.club)})">
    <div class="cs-club-main">
      <div class="cs-club-name">${esc(g.club || "Other")} ${home ? '<span class="home-badge">★ Home</span>' : ""}</div>
      <div class="cs-club-sub">${sub}${last ? ` · Played ${last}` : ""}</div>
    </div>
    <span class="cs-club-chev">${one ? (sel && S.logCourse.name === one.name ? "✓" : "") : `${n} ›`}</span>
  </div>`;
}

const _csEmpty = (msg) => `<div class="muted-sm" style="padding:18px 16px">${msg}</div>`;

function csBuildListHtml(q) {
  const clubs = _csClubs();
  // Search: flat course list across clubs, matching club or course name
  if (q) {
    const inClub = S.csClub != null;
    const hits = S.courses.filter(
      (c) =>
        (!inClub || (c.club || "") === S.csClub) &&
        (c.name.toLowerCase().includes(q) || (c.club || "").toLowerCase().includes(q)),
    );
    hits.sort(
      (a, b) =>
        (isHomeClub(b.club) as any) - (isHomeClub(a.club) as any) ||
        (a.club || "").localeCompare(b.club || "") ||
        a.name.localeCompare(b.name),
    );
    return hits.length ? hits.map((c) => csRow(c, true)).join("") : _csEmpty("No matching courses");
  }
  // Level 2: one club's courses
  if (S.csClub != null) {
    const g = clubs.find((x) => x.club === S.csClub);
    const locked = !!S.logEditSnap;
    const html = `<div class="cs-club-head">
      ${locked ? "" : '<button class="cs-back" onclick="csBackToClubs()">‹ Clubs</button>'}
      <div class="cs-club-head-name">${esc(S.csClub || "Other")} ${homeBadge(S.csClub)}</div>
      ${locked ? '<div class="cs-club-head-sub">Locked to this club mid-round</div>' : ""}
    </div>`;
    return html + (g && g.courses.length ? g.courses.map((c) => csRow(c, false)).join("") : _csEmpty("No courses"));
  }
  // Level 1: clubs
  let html = "";
  const home = clubs.filter((g) => isHomeClub(g.club));
  if (home.length) {
    html += '<div class="cs-section-label">Home Club</div>' + home.map(csClubCard).join("");
  }
  const recent = S.courses
    .filter((c) => c.last_played)
    .sort((a, b) => b.last_played.localeCompare(a.last_played))
    .slice(0, 3);
  if (recent.length) {
    html += '<div class="cs-section-label">Recent</div>' + recent.map((c) => csRow(c, true)).join("");
  }
  const rest = clubs.filter((g) => !isHomeClub(g.club));
  if (rest.length) {
    html +=
      `<div class="cs-section-label">${home.length ? "Other Clubs" : "Clubs"}</div>` + rest.map(csClubCard).join("");
  }
  if (!home.length && S.courses.length && clubs.some((g) => g.club)) {
    html += `<div class="cs-hint">Tip: open a course and tap “Set as home club” to pin it here.</div>`;
  }
  return html || _csEmpty("No courses");
}

function csPick(name) {
  S.logCourse = S.courses.find((c) => c.name === name);
  csClose();
  renderCourseField();
  lsRefreshTees();
}

// Default course for a fresh log: most recent at the home club, else most
// recent anywhere, else none (the user picks).
function _defaultLogCourse() {
  const byRecent = [...S.courses]
    .filter((c) => c.last_played)
    .sort((a, b) => b.last_played.localeCompare(a.last_played));
  return byRecent.find((c) => isHomeClub(c.club)) || S.courses.find((c) => isHomeClub(c.club)) || byRecent[0] || null;
}

function lsRefreshTees() {
  const container = document.getElementById("ls-tee-pills");
  if (!container || !S.logCourse) return;
  const tees = S.logCourse.tee_boxes || [];
  if (!S.logTee || !tees.find((t) => t.color === S.logTee)) {
    const pref = tees.find((t) => t.color === "White") || tees[0];
    S.logTee = pref ? pref.color : null;
  }
  let html = "";
  for (const t of tees) {
    const active = t.color === S.logTee ? " active" : "";
    html += `<div class="tee-pill${active}" onclick="S.logTee=${jsq(t.color)};lsRefreshTees()">
      <span class="tee-dot" style="background:${teeColorCSS(t.color)}"></span>
      <span>${esc(t.color)}</span>
      <span class="tee-pill-info">${esc(t.rating)}/${esc(t.slope)}</span>
    </div>`;
  }
  container.innerHTML = html;
}

// Build S.clubOptions / S.clubFullNames / S.distByAbbr from S.clubs.
// Also pre-sorts S.sortedClubs and S.sortedClubsNoDriver for suggestClubs,
// using clubUsage as a distance tiebreaker so the most-used club is preferred.
function buildClubLookups(clubUsage) {
  const usage = clubUsage || {};
  const inBagClubs = S.clubs.filter((c) => c.in_bag !== false);
  const byDist = [...inBagClubs].sort((a, b) => (b.distance || 0) - (a.distance || 0));
  S.clubOptions = [];
  S.clubFullNames = {};
  S.distByAbbr = {};
  for (const c of byDist) {
    const ab = abbrClub(c.name);
    S.clubOptions.push(ab);
    S.clubFullNames[ab] = c.name;
    S.distByAbbr[ab] = c.distance || 0;
  }
  if (!S.clubOptions.includes("P") && !byDist.some((c) => c.name.toLowerCase() === "putter")) {
    S.clubOptions.push("P");
    S.clubFullNames["P"] = "Putter";
    S.distByAbbr["P"] = 0;
  }
  // Pre-sorted usable clubs for suggestClubs (putter excluded, positive distance only)
  S.sortedClubs = byDist
    .filter((c) => c.name.toLowerCase() !== "putter" && (c.distance || 0) > 0)
    .sort((a, b) => {
      if (b.distance !== a.distance) return (b.distance || 0) - (a.distance || 0);
      return (usage[b.name] || 0) - (usage[a.name] || 0);
    });
  S.sortedClubsNoDriver = S.sortedClubs.filter((c) => !c.name.toLowerCase().includes("driver"));
  // Build wedge matrix: partial swing distances for in-bag clubs that have them
  S.wedgeMatrix = inBagClubs
    .filter((c) => c.partials && Object.keys(c.partials).length > 0)
    .flatMap((c) => Object.entries(c.partials).map(([swing, dist]) => ({ name: c.name, swing, dist })))
    .sort((a: any, b: any) => b.dist - a.dist);
}

function abbrClub(name) {
  const n = name.toLowerCase();
  if (n.includes("driver")) return "D";
  if (n.includes("putter")) return "P";
  if (n.includes("hybrid")) {
    for (const x of name.split(" ")) if (/^\d+$/.test(x)) return x + "H";
    return "H";
  }
  if (n.includes("wood")) {
    for (const x of name.split(" ")) if (/^\d+$/.test(x)) return x + "W";
    return "W";
  }
  if (n.includes("iron")) {
    for (const x of name.split(" ")) if (/^\d+$/.test(x)) return x + "i";
    return "i";
  }
  if (n === "pw") return "PW";
  if (n === "gw") return "GW";
  if (n === "sw") return "SW";
  if (n === "lw") return "LW";
  return name.substring(0, 3).toUpperCase();
}

/* ================================================================
   PENALTY STROKES — all golf penalties cost +1; we track the type
   for stats. Stored in S.holeClubs as tokens (PNW/PNO/PNU) so they
   count toward the score but are excluded from club analytics.
   ================================================================ */
const PEN_TYPES = [
  { tok: "PNW", short: "Wtr", label: "Water / Penalty Area" },
  { tok: "PNO", short: "OB", label: "OB / Lost Ball" },
  { tok: "PNU", short: "Unp", label: "Unplayable" },
];
function isPenalty(t) {
  return t === "PNW" || t === "PNO" || t === "PNU";
}
function penShort(t) {
  const p = PEN_TYPES.find((x) => x.tok === t);
  return p ? "+" + p.short : t;
}
function tokenLabel(t) {
  return isPenalty(t) ? penShort(t) : t;
}
// Penalty acts as a pseudo-keypad-cell so it reuses the Nokia multi-tap cycle.
function _penaltyCell() {
  return { key: "penalty", clubs: PEN_TYPES.map((p) => ({ name: p.label, abbr: p.tok })) };
}
function getKeypadCell(key) {
  return key === "penalty" ? _penaltyCell() : buildKeypadCells().find((c) => c.key === key);
}

async function beginEntry() {
  if (!S.logCourse) {
    showAlert("Select a Course", "Pick a course before starting.");
    return;
  }
  if (!S.logTee) {
    showAlert("Select a Tee Box", "Pick a tee box before starting.");
    return;
  }
  S.logDate = (document.getElementById("ls-date") as HTMLInputElement).value;
  const pars = S.logCourse.pars;
  let holes;
  if (S.logHoles === "front_9") holes = [...Array(9).keys()];
  else if (S.logHoles === "back_9") holes = [...Array(Math.min(9, pars.length - 9)).keys()].map((i) => i + 9);
  else holes = [...Array(pars.length).keys()];
  S.currentHoleIdx = 0;
  // Editing settings from the review page: keep entered scores. Sim + entry
  // mode are locked in the UI (they change what the entered numbers mean);
  // course picker is locked to the same club. Tee, date, type, serious,
  // holes and sibling-course changes all preserve what was entered; holes
  // are remapped by hole number (18 ↔ 9) and by matching nine (course swap).
  const snap = S.logEditSnap;
  S.logEditSnap = null;
  const oldCourse = snap && S.courses.find((c) => c.name === snap.course);
  const keep = snap && oldCourse && snap.mode === S.logMode && snap.sim === S.logIsSim && Array.isArray(S.holeScores);
  if (keep) {
    const old = S.holesToScore,
      oScores = S.holeScores,
      oClubs = S.holeClubs,
      oPutts = S.holeSimPutts;
    // Same course → hole numbers map 1:1. Sibling course at the same club →
    // match nines by pars (+ yardages when a common tee exists), so a shared
    // nine keeps its scores and an unshared one starts empty.
    const nineMap = oldCourse.name === S.logCourse.name ? null : _matchNines(oldCourse, S.logCourse, S.logTee);
    const src = (h) => {
      const oh = nineMap ? nineMap(h) : h;
      return oh < 0 ? -1 : old.indexOf(oh);
    };
    S.holeScores = holes.map((h) => (src(h) >= 0 ? oScores[src(h)] : null));
    S.holeClubs = holes.map((h) => (src(h) >= 0 ? [...oClubs[src(h)]] : []));
    S.holeSimPutts = S.logIsSim ? holes.map((h) => (src(h) >= 0 && oPutts ? oPutts[src(h)] : null)) : null;
  } else {
    S.holeScores = new Array(holes.length).fill(null);
    S.holeClubs = Array.from({ length: holes.length }, () => []);
    // Initialize sim putts array (null = not yet rolled for this hole). Both entry
    // modes auto-roll putts on sim rounds — quick mode takes strokes-to-green input.
    S.holeSimPutts = S.logIsSim ? new Array(holes.length).fill(null) : null;
  }
  S.holesToScore = holes;
  // Fetch club usage for hole suggestions (Feature 1), then build lookups with usage as tiebreaker
  try {
    const analytics = await GET("/api/stats/club-analytics");
    S.clubUsage = {};
    for (const c of analytics.ranked_clubs || []) S.clubUsage[c.name] = c.count;
  } catch (e) {
    S.clubUsage = {};
  }
  buildClubLookups(S.clubUsage);
  // Editing always lands back on review. Holes left empty by the edit (a new
  // nine after a course swap, or an extended round) become the fill window, so
  // tapping through from review only walks those holes.
  if (keep) {
    const empties = _emptyIdxs();
    S.logFillIdxs = empties.length && empties.length < S.holesToScore.length ? empties : null;
    if (S.logFillIdxs) S.currentHoleIdx = S.logFillIdxs[0];
    saveDraft();
    show("log-notes");
    return;
  }
  S.logFillIdxs = null;
  saveDraft();
  show("log-entry");
}

// Returns newHole → oldHole (or -1) for two courses at the same club, by
// matching 9-hole blocks. Pars must be identical; yardages (for `tee`) only
// break a tie when both old nines have the same pars — separate records of
// the same physical nine rarely agree on yardage to the yard.
function _matchNines(oldC, newC, tee) {
  const block = (c, n) => {
    const pars = c.pars.slice(n * 9, n * 9 + 9);
    if (pars.length < 9) return null;
    const y = (c.yardages || {})[tee] || [];
    return { pars: pars.join(","), yds: y.length >= n * 9 + 9 ? y.slice(n * 9, n * 9 + 9) : null };
  };
  const dist = (a, b) =>
    !a.yds || !b.yds ? 0 : a.yds.reduce((t, v, i) => t + Math.abs((v || 0) - (b.yds[i] || 0)), 0);
  const oldN = [0, 1].map((n) => block(oldC, n)),
    newN = [0, 1].map((n) => block(newC, n));
  const used = new Set(),
    n2o = {};
  for (let i = 0; i < 2; i++) {
    if (!newN[i]) continue;
    const cands = [0, 1].filter((j) => oldN[j] && !used.has(j) && oldN[j].pars === newN[i].pars);
    if (!cands.length) continue;
    cands.sort((a, b) => dist(newN[i], oldN[a]) - dist(newN[i], oldN[b]));
    n2o[i] = cands[0];
    used.add(cands[0]);
  }
  return (h) => {
    const j = n2o[Math.floor(h / 9)];
    return j === undefined ? -1 : j * 9 + (h % 9);
  };
}

// Review page → tap header card: fix round settings, scores survive.
function editLogSettings() {
  S.logEditSnap = { course: S.logCourse?.name, club: S.logCourse?.club || "", mode: S.logMode, sim: S.logIsSim };
  show("log-setup");
}
// Review page → tap scorecard: back to hole entry. With holes still missing,
// entry is restricted to those; otherwise the whole round is walkable again.
function editLogScores() {
  const empties = _emptyIdxs();
  if (empties.length && empties.length < S.holesToScore.length) {
    S.logFillIdxs = empties;
    S.currentHoleIdx = empties[0];
  } else {
    S.logFillIdxs = null;
    S.currentHoleIdx = 0;
  }
  saveDraft();
  show("log-entry");
}

/* ================================================================
   CLUB SUGGESTION (Feature 1)
   Yardages are tee→center-of-green, so the goal is to land the final
   shot within SUGGEST_TOL yards of the pin using the fewest shots.
   Greedy fails (orphan remainders → overshoot/gap), so we run an exact
   DP / shortest-path: minimize shots, then minimize final error.
   Repeats allowed (250yd = 2×125). Driver only as the very first shot —
   enforced by the caller passing sortedClubsNoDriver once a shot exists.
   ================================================================ */
const SUGGEST_TOL = 6; // yards (~18 ft) — "reached the pin" window

// Min-shots reach of `target` within ±tol using repeatable `moves`
// ([{label, carry, pen}]). `pen` = 1 for a partial swing (¾/½/¼), 0 for a full
// swing — we rank solutions shots → fewest-partials → error, so full clubs are
// preferred over partial swings whenever they reach the pin in the same #shots.
// Returns {shots, pen, err, path:[move]} or null.
function dpReach(target, moves, tol) {
  const T = Math.round(target);
  const set = moves
    .map((m) => ({ label: m.label, c: Math.round(m.carry || 0), pen: m.pen ? 1 : 0 }))
    .filter((m) => m.c > 0);
  if (T <= tol) return { shots: 0, pen: 0, err: T, path: [] }; // already at the pin
  if (!set.length) return null;
  // best[r] = lexicographically-min (shots, pen) way to ARRIVE at "r yards
  // remaining" (r>tol, still short)
  const best = new Array(T + 1).fill(null);
  best[T] = { shots: 0, pen: 0, from: -1, move: null };
  let goal = null; // {shots, pen, err, endR, move} — landed inside ±tol window
  for (let r = T; r >= 0; r--) {
    const cur = best[r];
    if (!cur) continue;
    if (goal && cur.shots + 1 > goal.shots) continue; // can't beat best shot count
    for (const m of set) {
      const nr = r - m.c;
      const shots = cur.shots + 1;
      const pen = cur.pen + m.pen;
      if (nr >= -tol && nr <= tol) {
        // landed in pin window
        const err = Math.abs(nr);
        if (
          !goal ||
          shots < goal.shots ||
          (shots === goal.shots && (pen < goal.pen || (pen === goal.pen && err < goal.err)))
        )
          goal = { shots, pen, err, endR: r, move: m };
      } else if (nr > tol) {
        // still short → record state
        const ex = best[nr];
        if (!ex || shots < ex.shots || (shots === ex.shots && pen < ex.pen))
          best[nr] = { shots, pen, from: r, move: m };
      }
      // nr < -tol → overshoot past the green beyond tol → illegal, skip
    }
  }
  // walk returns move objects {label, c, pen} from first shot to last
  const walk = (endR) => {
    const p = [];
    let r = endR;
    while (r !== T) {
      const n = best[r];
      if (!n || n.from < 0) break;
      p.unshift(n.move);
      r = n.from;
    }
    return p;
  };
  if (goal) {
    const p = walk(goal.endR);
    p.push(goal.move);
    return { shots: goal.shots, pen: goal.pen, err: goal.err, path: p };
  }
  // Fallback: nothing lands inside tol (e.g. no wedge partials) — get as close as possible
  for (let r = 0; r < T; r++) {
    if (best[r]) return { shots: best[r].shots, pen: best[r].pen, err: r, path: walk(r) };
  }
  return null;
}

function suggestClubs(yardage, sortedClubs) {
  if (!yardage || !sortedClubs || !sortedClubs.length) return "";
  const tol = SUGGEST_TOL;
  const isDriver = (c) => c.name.toLowerCase().includes("driver");
  const driver = sortedClubs.find(isDriver);
  // Move set (driver excluded — handled as a forced first shot below):
  // every full club carry + every partial-wedge distance.
  const moves = sortedClubs
    .filter((c) => !isDriver(c))
    .map((c) => ({ label: abbrClub(c.name), carry: c.distance || 0, pen: 0 }));
  if (S.wedgeMatrix && S.wedgeMatrix.length) {
    for (const p of S.wedgeMatrix) {
      const sl = { "3/4": "¾", "1/2": "½", "1/4": "¼" }[p.swing] || p.swing;
      moves.push({ label: `${abbrClub(p.name)} ${sl}`, carry: p.dist || 0, pen: 1 });
    }
  }
  // shots → fewest partial swings → error
  const better = (a, b) =>
    !b || a.shots < b.shots || (a.shots === b.shots && (a.pen < b.pen || (a.pen === b.pen && a.err < b.err)));
  // Case A: no driver
  let bestSol = dpReach(yardage, moves, tol);
  // Case B: driver as the mandatory first shot (only when bag includes one and it helps)
  if (driver && (driver.distance || 0) > 0 && driver.distance <= yardage + tol) {
    const rem = yardage - driver.distance;
    let sol = null;
    const drv = { label: "D", c: driver.distance, pen: 0 };
    if (rem >= -tol && rem <= tol) sol = { shots: 1, pen: 0, err: Math.abs(rem), path: [drv] };
    else if (rem > tol) {
      const sub = dpReach(rem, moves, tol);
      if (sub) sol = { shots: sub.shots + 1, pen: sub.pen, err: sub.err, path: [drv, ...sub.path] };
    }
    if (sol && better(sol, bestSol)) bestSol = sol;
  }
  if (!bestSol || !bestSol.path.length) return "";
  // Display longest shot first (ball advances down the hole)
  return [...bestSol.path]
    .sort((a, b) => (b.c || 0) - (a.c || 0))
    .map((m) => m.label)
    .join(" ▶ ");
}

/* ================================================================
   LOG ROUND ENTRY — quick numpad: bottom row = Forfeit/0/Next
   Detailed club grid: 3 cols, action row = +1 Penalty / Undo / —
   Advancing & finishing is driven by the top ▶ arrow (advanceHole).
   ================================================================ */
function renderLogEntry() {
  const v = document.getElementById("v-log-entry");
  const hi = S.currentHoleIdx;
  const holeNum = S.holesToScore[hi];
  const par = S.logCourse.pars[holeNum];
  const yardages = S.logCourse.yardages?.[S.logTee] || [];
  const yard = yardages[holeNum] || "-";
  const isD = S.logMode === "detailed";
  const _nl = _navList();

  // Feature 3: Roll sim putts on first load of this hole (both entry modes).
  // Quick mode only rolls for an unscored hole — a scored hole with no roll is a
  // forfeit (flat par+2), which must stay put if the draft is resumed here.
  if (S.logIsSim && S.holeSimPutts && S.holeSimPutts[hi] === null && (isD || S.holeScores[hi] == null)) {
    const r = Math.random();
    S.holeSimPutts[hi] = r < 0.022 ? 1 : r < 0.6 ? 2 : 3;
  }

  let score,
    clubsStr = "";
  if (isD) {
    const isForfeited = S.holeClubs[hi].length === 1 && S.holeClubs[hi][0] === "X";
    if (isForfeited) {
      score = par + 2;
      clubsStr = "Forfeited";
    } else {
      const committed = S.holeClubs[hi];
      const pendingTok = _kpPending ? _kpPending.clubs[_kpPending.idx].abbr : null;
      const displayParts = [...committed.map(tokenLabel), ...(pendingTok ? [`[${tokenLabel(pendingTok)}]`] : [])];
      score = committed.length + (pendingTok ? 1 : 0) || null;
      clubsStr = displayParts.length ? displayParts.join(" ▶ ") : "Tap clubs in order";
    }
  } else {
    // Quick mode: the numpad enters strokes to green on sim rounds; auto-rolled
    // putts are added on top. Real rounds: the entered number is the score.
    score = S.holeScores[hi];
    if (score && _quickSimPutts(hi) != null) score += _quickSimPutts(hi);
  }
  const hasScore = score != null && score > 0;
  const scoreStr = hasScore ? String(score) : "–";
  let diffStr = "";
  if (hasScore) {
    const d = score - par;
    diffStr = d > 0 ? `+${d}` : d < 0 ? String(d) : "E";
  }

  // Feature 1: Compute club suggestion (detailed mode only)
  // If clubs already played, subtract their carry from hole yardage and re-suggest for the remainder.
  let suggestStr = "";
  if (isD) {
    const yardNum = yardages[holeNum] || 0;
    if (yardNum && S.clubs && S.clubs.length) {
      const played = S.holeClubs[hi].filter((c) => c !== "X" && c !== "P" && !isPenalty(c));
      if (played.length === 0) {
        const s = suggestClubs(yardNum, S.sortedClubs || []);
        if (s) suggestStr = `Suggested: ${s}`;
      } else {
        const playedDist = played.reduce((sum, c) => sum + (S.distByAbbr[c] || 0), 0);
        const remaining = yardNum - playedDist;
        if (remaining > 0) {
          const s = suggestClubs(remaining, S.sortedClubsNoDriver || []);
          if (s) suggestStr = `~${remaining} yds ▶ ${s}`;
        }
      }
    }
  }

  // Build bottom pad
  let bottomHtml = "";
  if (isD) {
    // Nokia fixed 3×4 keypad (rows 0-2: club cells, row 3: action row)
    bottomHtml = buildKeypadHtml();
  } else {
    // Quick mode numpad: 1-9, then 0 centered in the middle column (advance via the
    // top ▶ arrow, empty holes are forfeited at finish — same flow as detailed mode)
    let btns = "";
    for (let n = 1; n <= 9; n++) btns += `<button class="numpad-btn" onclick="inputScore(${n})">${n}</button>`;
    btns += `<button class="numpad-btn zero" onclick="inputScore(0)">0</button>`;
    bottomHtml = `<div class="numpad"><div class="numpad-grid">${btns}</div></div>`;
  }

  const _progPct = Math.round((hi / S.holesToScore.length) * 100);
  v.innerHTML = `
    <div class="entry-topbar">
      <div class="entry-hole-num">
        <div class="entry-hole-label">${S.logFillIdxs ? `${_navPos() + 1}/${_nl.length}` : "Hole"}</div>
        <div class="entry-hole-digit">${holeNum + 1}</div>
      </div>
      <div class="entry-course-info">
        <div class="entry-course-name">${esc(S.logCourse.name)}</div>
        <div class="entry-hole-info">Par ${par} · ${yard} yds${_entryHcpInfo(hi)}</div>
        <div class="entry-tee-info">${esc(S.logTee)} Tees · <span style="color:var(--accent);font-weight:700">${hi + 1}</span><span style="color:var(--text3)">/${S.holesToScore.length}</span></div>
      </div>
    </div>
    <div class="entry-progress-bar"><div class="entry-progress-fill" style="width:${_progPct}%"></div></div>
    <div class="entry-middle">
      <button class="entry-nav-btn" onclick="prevH()">◀</button>
      <div class="entry-center">
        <div class="entry-stroke${hasScore ? "" : " entry-stroke-empty"}">${scoreStr}</div>
        ${!hasScore && !isD ? `<div class="entry-no-score-hint">${S.logIsSim ? "Tap strokes to green — putts added automatically" : "Tap a number to enter score"}</div>` : ""}
        ${isD ? `<div class="entry-clubs-display">${esc(clubsStr)}</div>` : ""}
        <div class="entry-diff">${diffStr}</div>
        ${suggestStr ? `<div class="entry-suggest">${esc(suggestStr)}</div>` : ""}
        ${isD && S.logIsSim && S.holeSimPutts && S.holeSimPutts[hi] !== null ? `<div class="entry-sim-putts">Sim putts: ${S.holeSimPutts[hi]}${S.holeClubs[hi].filter((c) => c === "P").length > 0 ? " (overridden)" : ""}</div>` : ""}
        ${!isD && hasScore && _quickSimPutts(hi) != null ? `<div class="entry-sim-putts">${S.holeScores[hi]} to green + ${_quickSimPutts(hi)} sim putts</div>` : ""}
      </div>
      <button class="entry-nav-btn" onclick="advanceHole()">▶</button>
    </div>
    ${bottomHtml}
  `;
}

// Auto-rolled putt count for a quick-mode sim hole, or null when not applicable
// (real round, not rolled yet, or hole forfeited — forfeits store null so par+2 stands).
function _quickSimPutts(i) {
  if (S.logMode === "detailed" || !S.logIsSim || !S.holeSimPutts) return null;
  const p = S.holeSimPutts[i];
  return p == null ? null : p;
}

function inputScore(n) {
  let c = S.holeScores[S.currentHoleIdx];
  if (c === null) {
    if (n === 0) return;
    c = n;
  } else {
    c = c * 10 + n;
    if (c > 20) c = n;
  }
  if (c === 0) return;
  S.holeScores[S.currentHoleIdx] = c;
  if (navigator.vibrate) navigator.vibrate(8);
  saveDraft();
  renderLogEntry();
  const el = document.querySelector<HTMLElement>(".entry-stroke");
  if (el) {
    el.classList.remove("entry-stroke-pop");
    void el.offsetWidth;
    el.classList.add("entry-stroke-pop");
  }
}

/* ================================================================
   NOKIA MULTI-TAP KEYPAD
   ================================================================ */

// Pending tap state: {cellKey, idx, clubs:[{name,abbr}], timerId}
let _kpPending = null;

// Build the keypad layout from S.clubs.
// Returns 9 grid cells (rows 0-2) followed by the putter cell (index 9),
// which buildKeypadHtml renders in the action row, not the grid.
// Row 0: Driver | Woods+Hybrids
// Row 1: Long(2i-4i) | Mid(5i-7i) | Short(8i-9i, PW)
// Row 2: Wedge group 1 | Wedge group 2 | Wedge group 3
// Action row: +1 Penalty | Putter | Undo
function buildKeypadCells() {
  const CELLS = [
    { key: "driver", clubs: [] }, // [0][0] Driver
    { key: "woods", clubs: [] }, // [0][1] Woods (or Woods group 1)
    { key: "hybrids", clubs: [] }, // [0][2] Hybrids (or Woods group 2 if no hybrids)
    { key: "long", clubs: [] }, // [1][0] 2i-4i
    { key: "mid", clubs: [] }, // [1][1] 5i-7i
    { key: "short", clubs: [] }, // [1][2] 8i-9i
    { key: "wedge1", clubs: [] }, // [2][0] Wedge group 1
    { key: "wedge2", clubs: [] }, // [2][1] Wedge group 2
    { key: "wedge3", clubs: [] }, // [2][2] Wedge group 3
    { key: "putter", clubs: [] }, // action row — not part of the grid
  ];
  const PUTTER = 9;

  const allWedges = [];

  function cellIdx(c) {
    const n = c.name.toLowerCase();
    const ab = abbrClub(c.name);
    if (ab === "D" || n.includes("driver")) return 0;
    if (n.includes("wood")) return 1;
    if (n.includes("hybrid")) return 2;
    if (ab === "PW") return 5; // pitching wedge lives with the short irons
    if (ab.match(/^\d+[iI]$/)) {
      const num = parseInt(ab);
      if (num <= 4) return 3; // long: 2i-4i
      if (num <= 7) return 4; // mid: 5i-7i
      return 5; // short: 8i-9i
    }
    return -1; // putter and other wedges handled separately
  }

  for (const c of S.clubs.filter((c) => c.in_bag !== false)) {
    const ab = abbrClub(c.name);
    const n = c.name.toLowerCase();
    if (ab === "P" || n.includes("putter")) {
      CELLS[PUTTER].clubs.push({ name: c.name, abbr: "P" });
      continue;
    }
    const idx = cellIdx(c);
    if (idx >= 0) {
      CELLS[idx].clubs.push({ name: c.name, abbr: ab });
    } else if (ab === "GW" || ab === "AW" || ab === "SW" || ab === "LW" || n.includes("wedge")) {
      allWedges.push({ name: c.name, abbr: ab, dist: S.distByAbbr[ab] || 0 });
    }
  }

  // If no hybrids, split woods evenly across both top-row cells
  if (!CELLS[2].clubs.length && CELLS[1].clubs.length) {
    CELLS[1].clubs.sort((a, b) => (S.distByAbbr[b.abbr] || 0) - (S.distByAbbr[a.abbr] || 0));
    const woodHalf = Math.ceil(CELLS[1].clubs.length / 2);
    CELLS[2].clubs = CELLS[1].clubs.slice(woodHalf);
    CELLS[1].clubs = CELLS[1].clubs.slice(0, woodHalf);
  }

  // Sort wedges longest carry first, then split as evenly as possible across the
  // three row-2 cells (extra wedges go to the longer-carry cells first).
  allWedges.sort((a: any, b: any) => b.dist - a.dist);
  const n = allWedges.length,
    base = Math.floor(n / 3),
    rem = n % 3;
  let w = 0;
  for (let g = 0; g < 3; g++) {
    const cnt = base + (g < rem ? 1 : 0);
    CELLS[6 + g].clubs = allWedges.slice(w, w + cnt).map((x) => ({ name: x.name, abbr: x.abbr }));
    w += cnt;
  }

  // Sort non-wedge cells longest-distance first, cap at 3.
  // PW always sorts after the numbered irons in the short cell (it's the
  // highest-lofted club there even if it happens to carry more than the 9i).
  for (const cell of CELLS) {
    if (cell.key === "wedge1" || cell.key === "wedge2" || cell.key === "wedge3") continue;
    cell.clubs.sort((a, b) => {
      const pa = a.abbr === "PW" ? 1 : 0,
        pb = b.abbr === "PW" ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return (S.distByAbbr[b.abbr] || 0) - (S.distByAbbr[a.abbr] || 0);
    });
    cell.clubs = cell.clubs.slice(0, 3);
  }

  // Putter always present even if not in bag
  if (!CELLS[PUTTER].clubs.length) CELLS[PUTTER].clubs = [{ name: "Putter", abbr: "P" }];

  return CELLS;
}

// Build the full 12-cell keypad HTML (9 club cells + 3 action cells).
function buildKeypadHtml() {
  const cells = buildKeypadCells();
  let html = '<div class="club-grid-container"><div class="club-grid">';

  for (const cell of cells.slice(0, 9)) {
    const isPending = _kpPending && _kpPending.cellKey === cell.key;
    const isEmpty = !cell.clubs.length;

    if (isEmpty) {
      html += `<button class="club-grid-btn empty-cell" aria-hidden="true"></button>`;
      continue;
    }

    const activeIdx = isPending ? _kpPending.idx : -1;
    const cls = ["club-grid-btn", isPending ? "is-pending" : ""].filter(Boolean).join(" ");
    const ariaLabel = cell.clubs.map((c) => c.name).join(", ");

    // Build flat side-by-side club labels with separator dots
    let clubsHtml = '<div class="kp-clubs">';
    cell.clubs.forEach((c, i) => {
      if (i > 0) clubsHtml += '<span class="kp-sep">·</span>';
      const isActive = isPending && i === activeIdx;
      clubsHtml += `<span class="kp-club${isActive ? " kp-active" : ""}">${c.abbr}</span>`;
    });
    clubsHtml += "</div>";

    html += `<button class="${cls}" onclick="keypadPress('${cell.key}')" aria-label="${ariaLabel}">
      ${clubsHtml}
    </button>`;
  }

  // Action row: +1 Penalty (multi-tap cycles type) · Putter · Undo
  // (advancing/finishing is driven by the top ▶ arrow)
  const penPending = _kpPending && _kpPending.cellKey === "penalty";
  const penLabel = penPending ? penShort(_kpPending.clubs[_kpPending.idx].abbr) : "+1 Pen";
  const putterAbbr = cells[9] && cells[9].clubs[0] ? cells[9].clubs[0].abbr : "P";
  html += `<button class="club-grid-btn action-penalty${penPending ? " is-pending" : ""}" onclick="keypadPress('penalty')" aria-label="Add penalty stroke">${penLabel}</button>`;
  html += `<button class="club-grid-btn is-putter action-putter" onclick="keypadPress('putter')" aria-label="Putter"><span class="kp-club">${putterAbbr}</span></button>`;
  html += `<button class="club-grid-btn action-undo" onclick="undoClub()" aria-label="Undo last">◀ Undo</button>`;

  html += "</div></div>";
  return html;
}

// Handle a keypad cell press (Nokia multi-tap logic).
function keypadPress(cellKey) {
  const cell = getKeypadCell(cellKey);
  if (!cell || !cell.clubs.length) return;

  // Single-club cells commit immediately — no multi-tap buffer needed
  if (cell.clubs.length === 1) {
    _flushPending();
    S.holeClubs[S.currentHoleIdx].push(cell.clubs[0].abbr);
    if (navigator.vibrate) navigator.vibrate(8);
    saveDraft();
    renderLogEntry();
    return;
  }

  if (_kpPending && _kpPending.cellKey === cellKey) {
    // Same cell — cycle to next club, restart timer
    clearTimeout(_kpPending.timerId);
    _kpPending.idx = (_kpPending.idx + 1) % cell.clubs.length;
    _kpPending.timerId = setTimeout(commitKeypad, 900);
  } else {
    // Different cell — commit any pending (write to state only, skip re-render),
    // then immediately start new pending and do a single re-render.
    if (_kpPending) {
      clearTimeout(_kpPending.timerId);
      const club = _kpPending.clubs[_kpPending.idx];
      _kpPending = null;
      S.holeClubs[S.currentHoleIdx].push(club.abbr);
      saveDraft();
    }
    _kpPending = {
      cellKey,
      idx: 0,
      clubs: cell.clubs,
      timerId: setTimeout(commitKeypad, 900),
    };
  }
  renderLogEntry(); // single re-render shows updated committed + new pending
}

// Called by timer — commit pending and re-render.
function commitKeypad() {
  if (!_kpPending) return;
  clearTimeout(_kpPending.timerId);
  const club = _kpPending.clubs[_kpPending.idx];
  _kpPending = null;
  S.holeClubs[S.currentHoleIdx].push(club.abbr);
  if (navigator.vibrate) navigator.vibrate(8);
  saveDraft();
  renderLogEntry();
}

// Internal: write pending to state without re-rendering (caller handles render).
function _flushPending() {
  if (!_kpPending) return;
  clearTimeout(_kpPending.timerId);
  const club = _kpPending.clubs[_kpPending.idx];
  _kpPending = null;
  S.holeClubs[S.currentHoleIdx].push(club.abbr);
  saveDraft();
}

// Cancel pending without committing (used by forfeit / navigation).
function _cancelPending() {
  if (!_kpPending) return;
  clearTimeout(_kpPending.timerId);
  _kpPending = null;
}

function undoClub() {
  if (_kpPending) {
    // Cancel pending instead of popping committed list
    _cancelPending();
    renderLogEntry();
  } else {
    S.holeClubs[S.currentHoleIdx].pop();
    saveDraft();
    renderLogEntry();
  }
}

// A hole counts as played when it has clubs (detailed) or a score (quick).
function _holeEmpty(i) {
  return S.logMode === "detailed"
    ? !(S.holeClubs[i] && S.holeClubs[i].length)
    : S.holeScores[i] == null || S.holeScores[i] === 0;
}
function _emptyIdxs() {
  const out = [];
  for (let i = 0; i < S.holesToScore.length; i++) if (_holeEmpty(i)) out.push(i);
  return out;
}
// After a course swap the played nine carries over, so entry is restricted to
// the holes still missing (S.logFillIdxs). Null = whole round, as normal.
function _navList() {
  const w = S.logFillIdxs;
  return w && w.length ? w : S.holesToScore.map((_, i) => i);
}
function _navPos() {
  const l = _navList(),
    p = l.indexOf(S.currentHoleIdx);
  return p < 0 ? 0 : p;
}

function prevH() {
  _flushPending();
  const l = _navList(),
    p = _navPos();
  if (p > 0) {
    S.currentHoleIdx = l[p - 1];
    saveDraft();
    renderLogEntry();
  } else if (S.logFillIdxs)
    show("log-notes"); // fill mode: back out to review
  else nav("home");
}

// Single advance control (top ▶ arrow + quick-mode Next button).
// Branches: 9-hole checkpoint on an 18-hole round, finish/extend on a 9-hole
// round, plain finish on the last hole, otherwise step to the next hole.
function advanceHole() {
  _flushPending();
  const list = _navList(),
    pos = _navPos(),
    hi = S.currentHoleIdx,
    lastH = pos === list.length - 1;
  const pars = S.logCourse.pars;
  // Filling in a missing nine after a course swap: plain step-through, and the
  // last hole goes straight back to review with both nines.
  if (S.logFillIdxs) {
    if (lastH) {
      S.logFillIdxs = null;
      checkFinish();
      return;
    }
    S.currentHoleIdx = list[pos + 1];
    saveDraft();
    renderLogEntry();
    return;
  }
  // Crossing the 9-hole mark of an 18-hole round, back 9 still untouched → summary
  if (!lastH && S.logHoles === "full_18" && hi === 8) {
    const backUntouched = S.holesToScore.slice(9).every((_, k) => {
      const j = 9 + k;
      return !(S.holeClubs[j] && S.holeClubs[j].length) && (S.holeScores[j] == null || S.holeScores[j] === 0);
    });
    if (backUntouched) {
      showNineSummary();
      return;
    }
  }
  if (lastH) {
    if ((S.logHoles === "front_9" || S.logHoles === "back_9") && pars.length >= 18) {
      showFinishOrExtend();
      return;
    }
    checkFinish();
    return;
  }
  S.currentHoleIdx = list[pos + 1];
  saveDraft();
  renderLogEntry();
}

// Aggregate score breakdown over holesToScore[start .. start+count).
function _nineStats(start, count) {
  const all = computeHoleScores();
  const s = { tot: 0, parTot: 0, diff: 0, eagle: 0, birdie: 0, par: 0, bogey: 0, worse: 0 };
  for (let i = start; i < start + count && i < all.length; i++) {
    const sc = all[i].score;
    if (sc == null || sc === 0) continue;
    const p = S.logCourse.pars[S.holesToScore[i]];
    s.tot += sc;
    s.parTot += p;
    const d = sc - p;
    if (d <= -2) s.eagle++;
    else if (d === -1) s.birdie++;
    else if (d === 0) s.par++;
    else if (d === 1) s.bogey++;
    else s.worse++;
  }
  s.diff = s.tot - s.parTot;
  return s;
}
function _diffStr(d) {
  return d > 0 ? `+${d}` : d === 0 ? "E" : `${d}`;
}
function _statLine(s) {
  const parts = [];
  if (s.eagle) parts.push(`${s.eagle} eagle${s.eagle > 1 ? "s" : ""}`);
  if (s.birdie) parts.push(`${s.birdie} birdie${s.birdie > 1 ? "s" : ""}`);
  if (s.par) parts.push(`${s.par} par${s.par > 1 ? "s" : ""}`);
  if (s.bogey) parts.push(`${s.bogey} bogey${s.bogey > 1 ? "s" : ""}`);
  if (s.worse) parts.push(`${s.worse} dbl+`);
  return parts.join(" · ") || "—";
}

// 18-hole round, front 9 done → summary with Continue / Finish-as-9.
function showNineSummary() {
  const s = _nineStats(0, 9);
  const el = _showDialog(`
    <div class="dialog-sheet">
      <div class="dialog-card">
        <div class="dialog-title">Front 9 Complete</div>
        <div class="dialog-body" style="text-align:center">
          <div style="font-size:34px;font-weight:700;line-height:1.1">${s.tot} <span style="font-size:18px;color:var(--text2)">(${_diffStr(s.diff)})</span></div>
          <div style="margin-top:6px;font-size:13px;color:var(--text2)">${_statLine(s)}</div>
        </div>
        <div class="dialog-sep"></div>
        <button class="dialog-btn" id="dlg-cont">Continue to Back 9 ▶</button>
        <div class="dialog-sep"></div>
        <button class="dialog-btn" id="dlg-fin9">Finish — 9 Holes</button>
      </div>
      <div class="dialog-card"><button class="dialog-btn is-cancel" id="dlg-cancel">Cancel</button></div>
    </div>`);
  el.querySelector("#dlg-cont").addEventListener("click", () => {
    el.remove();
    S.currentHoleIdx = 9;
    saveDraft();
    renderLogEntry();
  });
  el.querySelector("#dlg-fin9").addEventListener("click", () => {
    el.remove();
    finishAsNine();
  });
  el.querySelector("#dlg-cancel").addEventListener("click", () => el.remove());
}

// 9-hole round, last hole reached → finish or extend to 18.
function showFinishOrExtend() {
  const s = _nineStats(0, S.holesToScore.length);
  const canExtend = S.logCourse.pars.length >= 18;
  const extLabel = S.logHoles === "back_9" ? "Add Front 9 (play 18)" : "Add Back 9 (play 18)";
  const el = _showDialog(`
    <div class="dialog-sheet">
      <div class="dialog-card">
        <div class="dialog-title">Round Complete</div>
        <div class="dialog-body" style="text-align:center">
          <div style="font-size:34px;font-weight:700;line-height:1.1">${s.tot} <span style="font-size:18px;color:var(--text2)">(${_diffStr(s.diff)})</span></div>
          <div style="margin-top:6px;font-size:13px;color:var(--text2)">${_statLine(s)}</div>
        </div>
        <div class="dialog-sep"></div>
        <button class="dialog-btn" id="dlg-fin">Finish &amp; Review</button>
        ${canExtend ? `<div class="dialog-sep"></div><button class="dialog-btn" id="dlg-ext">${extLabel}</button>` : ""}
      </div>
      <div class="dialog-card"><button class="dialog-btn is-cancel" id="dlg-cancel">Cancel</button></div>
    </div>`);
  el.querySelector("#dlg-fin").addEventListener("click", () => {
    el.remove();
    checkFinish();
  });
  if (canExtend)
    el.querySelector("#dlg-ext").addEventListener("click", () => {
      el.remove();
      extendTo18();
    });
  el.querySelector("#dlg-cancel").addEventListener("click", () => el.remove());
}

// @pure-begin handicap
// Round half to even on the exact binary value, same rule as roundTo in
// server/num.ts (every stored handicap was computed with it). Keep in sync.
function roundTo(x: number, digits = 0): number {
  if (!Number.isFinite(x) || Math.abs(x) >= 1e21) return x;
  const [whole, frac] = Math.abs(x).toFixed(100).split(".");
  const rest = frac.slice(digits);
  let n = BigInt(whole + frac.slice(0, digits));
  const tie = /^50*$/.test(rest);
  if (rest[0] > "5" || (rest[0] === "5" && (!tie || n % 2n === 1n))) n += 1n;
  const v = Number(`${n}e-${digits}`);
  return x < 0 && v !== 0 ? -v : v;
}
/* WHS stroke allocation, mirrored from server/whs.ts (courseHandicap /
   strokesPerHole) so live entry can show "HCP 7 •" without a request. */
function courseHandicapJs(index, tee, par, nine, fullPar) {
  if (index == null || !tee || tee.rating == null || !tee.slope) return null;
  const r = tee.rating,
    sl = tee.slope;
  if (nine)
    return r < 50 ? roundTo(((index / 2) * sl) / 113 + (r - par)) : roundTo(((index * sl) / 113 + (r - fullPar)) / 2);
  return roundTo((index * sl) / 113 + (r - par));
}
function strokesPerHoleJs(ch, hcps) {
  const n = hcps.length,
    out = new Array(n).fill(0);
  if (!n || ch == null) return out;
  const order = [...Array(n).keys()].sort((a, b) => hcps[a] - hcps[b]);
  const neg = ch < 0,
    base = Math.floor(Math.abs(ch) / n),
    extra = Math.abs(ch) % n;
  (neg ? order.reverse() : order).forEach((i, rank) => {
    out[i] = (neg ? -1 : 1) * (base + (rank < extra ? 1 : 0));
  });
  return out;
}
// @pure-end handicap
// Strokes received per hole of the round being entered, keyed by course hole index.
function _liveStrokes() {
  const c = S.logCourse,
    hcp = c && c.hole_hcp;
  if (!hcp || S.handicap == null) return null;
  const holes = S.holesToScore,
    nine = holes.length <= 9;
  const par = holes.reduce((a, h) => a + c.pars[h], 0);
  const tee = (c.tee_boxes || []).find((t) => t.color === S.logTee);
  const ch = courseHandicapJs(
    S.handicap,
    tee,
    par,
    nine,
    c.pars.reduce((a, b) => a + b, 0),
  );
  if (ch == null) return null;
  const given = strokesPerHoleJs(
    ch,
    holes.map((h) => hcp[h]),
  );
  const out = {};
  holes.forEach((h, i) => (out[h] = given[i]));
  return out;
}
function _entryHcpInfo(hi) {
  const c = S.logCourse,
    hcp = c && c.hole_hcp;
  if (!hcp) return "";
  const h = S.holesToScore[hi];
  const st = (_liveStrokes() || {})[h] || 0;
  const dots = st > 0 ? " " + "•".repeat(Math.min(st, 3)) : st < 0 ? " +" : "";
  return ` · HCP ${hcp[h]}${dots ? `<span class="entry-stroke-dots" title="Handicap strokes on this hole">${dots}</span>` : ""}`;
}

// Truncate an 18-hole round to its first 9 played holes and finish. A round
// started on the back 9 then extended keeps holes 10-18, so label the nine
// from the holes actually kept, not by position.
function finishAsNine() {
  S.holesToScore = S.holesToScore.slice(0, 9);
  S.holeScores = S.holeScores.slice(0, 9);
  S.holeClubs = S.holeClubs.slice(0, 9);
  if (S.holeSimPutts) S.holeSimPutts = S.holeSimPutts.slice(0, 9);
  S.logHoles = S.holesToScore.every((h) => h >= 9) ? "back_9" : "front_9";
  if (S.currentHoleIdx > 8) S.currentHoleIdx = 8;
  saveDraft();
  checkFinish();
}

// Grow a 9-hole round to the full 18 by appending the holes not yet played.
function extendTo18() {
  const pars = S.logCourse.pars;
  if (pars.length < 18) return;
  const have = new Set(S.holesToScore);
  const missing = [];
  for (let i = 0; i < 18; i++) if (!have.has(i)) missing.push(i);
  if (!missing.length) return;
  for (const h of missing) {
    S.holesToScore.push(h);
    S.holeScores.push(null);
    S.holeClubs.push([]);
    if (S.holeSimPutts) S.holeSimPutts.push(null);
  }
  S.logHoles = "full_18";
  S.currentHoleIdx++; // step into the first newly added hole
  saveDraft();
  renderLogEntry();
}
// Compute per-hole results from S state. Returns one entry per hole in S.holesToScore.
// detailed mode: {score, putts, stg, allClubs}  quick mode: {score, putts:null, stg:null, allClubs:null}
function computeHoleScores() {
  const isD = S.logMode === "detailed";
  const course = S.logCourse;
  return S.holesToScore.map((holeNum, i) => {
    if (!isD) {
      const entered = S.holeScores[i];
      const simP = _quickSimPutts(i);
      // Sim round: entered number is strokes to green, auto-rolled putts added on top.
      if (entered && simP != null) return { score: entered + simP, putts: simP, stg: entered, allClubs: null };
      return { score: entered, putts: null, stg: null, allClubs: null };
    }
    const clubs = [...S.holeClubs[i]];
    const isForfeited = clubs.length === 1 && clubs[0] === "X";
    if (isForfeited) {
      const sc = course.pars[holeNum] + 2;
      return { score: sc, putts: null, stg: null, allClubs: null };
    }
    const tappedPutts = clubs.filter((c) => c === "P").length;
    // Tally penalties by type so the stats page can report them.
    const pen = { water: 0, ob: 0, unplayable: 0 };
    for (const c of clubs) {
      if (c === "PNW") pen.water++;
      else if (c === "PNO") pen.ob++;
      else if (c === "PNU") pen.unplayable++;
    }
    const penTotal = pen.water + pen.ob + pen.unplayable;
    const penObj = penTotal ? { ...pen, total: penTotal } : null;
    // Penalty tokens count toward the score (and strokes-to-green) but are not
    // real club hits, so they're stripped from clubs_used / analytics.
    if (S.logIsSim && S.holeSimPutts && S.holeSimPutts[i] != null && tappedPutts === 0) {
      const putts = S.holeSimPutts[i];
      const shotClubs = clubs.filter((c) => c !== "P"); // includes penalties
      const sc = shotClubs.length + putts;
      const realClubs = shotClubs.filter((c) => !isPenalty(c));
      return {
        score: sc,
        putts,
        stg: shotClubs.length,
        allClubs: [...realClubs, ...Array(putts).fill("P")],
        penalties: penObj,
      };
    }
    const sc = clubs.length;
    return {
      score: sc,
      putts: tappedPutts,
      stg: sc - tappedPutts,
      allClubs: clubs.filter((c) => !isPenalty(c)),
      penalties: penObj,
    };
  });
}

function checkFinish() {
  _flushPending(); // commit any in-progress Nokia selection
  const isD = S.logMode === "detailed";
  const empties = [];
  for (let i = 0; i < S.holesToScore.length; i++) {
    const empty = isD ? !S.holeClubs[i].length : S.holeScores[i] === null || S.holeScores[i] === 0;
    if (empty) empties.push(i);
  }
  if (empties.length) {
    const nums = empties.map((i) => S.holesToScore[i] + 1);
    showConfirm(
      "Forfeit Empty Holes?",
      `Holes ${nums.slice(0, 8).join(", ")}${nums.length > 8 ? " +" + (nums.length - 8) + " more" : ""} have no score. Record each as double bogey (par+2) and finish?`,
      "Forfeit & Finish",
      () => {
        for (const i of empties) {
          if (isD) S.holeClubs[i] = ["X"];
          else {
            S.holeScores[i] = S.logCourse.pars[S.holesToScore[i]] + 2;
            if (S.holeSimPutts) S.holeSimPutts[i] = null; // forfeit = flat par+2, no sim putts
          }
        }
        S.logFillIdxs = null;
        saveDraft();
        show("log-notes");
      },
    );
    return;
  }
  S.logFillIdxs = null;
  saveDraft();
  show("log-notes");
}

/* ================================================================
   LOG ROUND NOTES — shows scorecard + notes textarea
   ================================================================ */
function renderLogNotes() {
  const v = document.getElementById("v-log-notes");
  const course = S.logCourse;
  const teeColor = S.logTee || "White";
  const teeCSS_ = teeColorCSS(teeColor);
  const headerBg = teeColor === "White" ? "#F8F8F8" : teeCSS_;
  const headerFg = teeTextColor(headerBg);

  const computed = computeHoleScores();
  const scores = computed.map((h) => h.score ?? 0);
  const puttsArr = computed.map((h) => h.putts);
  const total = scores.reduce((a, b) => a + b, 0);
  const parTotal = S.holesToScore.reduce((a, hi) => a + course.pars[hi], 0);
  const diff = total - parTotal;
  const ds = diff > 0 ? `+${diff}` : diff === 0 ? "E" : `${diff}`;

  // Build scorecard grids (reuse the buildNine logic from renderScorecard)
  const liveStrokes = _liveStrokes() || {};
  function buildMiniNine(label, startIdx, count) {
    const pars = [],
      sc = [],
      yds = [],
      pt_ = [],
      hc = [],
      stk = [];
    const yardages = course.yardages?.[teeColor] || [];
    for (let i = startIdx; i < startIdx + count && i < course.pars.length; i++) {
      pars.push(course.pars[i]);
      // Find this hole in our holesToScore
      const hi = S.holesToScore.indexOf(i);
      sc.push(hi >= 0 ? scores[hi] : null);
      pt_.push(hi >= 0 ? puttsArr[hi] : null);
      yds.push(yardages[i] || null);
      hc.push(course.hole_hcp ? course.hole_hcp[i] : null);
      stk.push(liveStrokes[i] || 0);
    }
    if (!sc.some((s) => s != null)) return "";

    let holeRow = '<div class="sc-cell sc-cell-header sc-cell-hole"></div>';
    for (let i = 0; i < pars.length; i++)
      holeRow += `<div class="sc-cell sc-cell-header sc-cell-hole">${startIdx + i + 1}</div>`;
    holeRow += `<div class="sc-cell sc-cell-header sc-cell-hole">TOT</div>`;

    let parRow =
      '<div class="sc-cell sc-cell-header" style="font-weight:700;font-size:10px;color:var(--text2)">PAR</div>';
    let pt = 0;
    for (const p of pars) {
      pt += p;
      parRow += `<div class="sc-cell sc-cell-par">${p}</div>`;
    }
    parRow += `<div class="sc-cell sc-cell-total">${pt}</div>`;

    let scoreRow = '<div class="sc-cell sc-cell-header" style="font-weight:700;font-size:10px">ST</div>';
    let st = 0;
    let has = false;
    for (let i = 0; i < pars.length; i++) {
      const s = sc[i];
      if (s != null && s > 0) {
        has = true;
        st += s;
        scoreRow += scoreCellHtml(s, pars[i], pt_[i], S.logIsSim, stk[i]);
      } else scoreRow += `<div class="sc-cell" style="color:var(--text3)">—</div>`;
    }
    scoreRow += `<div class="sc-cell sc-cell-total">${has ? st : ""}</div>`;
    if (!has) return "";

    const hcpRow = course.hole_hcp ? hcpRowHtml(hc, pars.length) : "";
    return `<div class="sc-wrap"><div class="sc-grid sc-grid-9">${holeRow}${parRow}${hcpRow}${scoreRow}</div></div>`;
  }

  let frontGrid = "",
    backGrid = "";
  if (S.logHoles === "front_9") {
    frontGrid = buildMiniNine("FRONT OUT", 0, 9);
  } else if (S.logHoles === "back_9") {
    backGrid = buildMiniNine("BACK IN", 9, 9);
  } else {
    frontGrid = buildMiniNine("FRONT OUT", 0, 9);
    backGrid = buildMiniNine("BACK IN", 9, 9);
  }

  const holesLabel = S.logHoles === "front_9" ? "Front 9" : S.logHoles === "back_9" ? "Back 9" : "18 Holes";
  let pills = `<span class="sc-pill">${holesLabel}</span>`;
  pills += `<span class="sc-pill">${S.logType === "scramble" ? "Scramble" : "Solo"}</span>`;
  if (!S.logSerious) pills += `<span class="sc-pill">Casual</span>`;
  if (S.logIsSim) pills += `<span class="sc-pill">Sim</span>`;
  const teeDotBorder = teeCSS_ === "#FFFFFF" ? "1px solid rgba(0,0,0,0.2)" : "none";
  const teePill = `<span class="sc-pill"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${teeCSS_};border:${teeDotBorder};vertical-align:middle;margin-right:4px"></span>${esc(teeColor)} Tees</span>`;

  // Holes left empty by a settings edit (new nine after a course swap).
  const missing = _emptyIdxs();
  const missHtml = missing.length
    ? (() => {
        const nums = missing.map((i) => S.holesToScore[i] + 1);
        const rng = nums.length > 1 ? `${nums[0]}–${nums[nums.length - 1]}` : `${nums[0]}`;
        return `<div class="sc-missing" onclick="editLogScores()" role="button">
      <div>
        <div class="sc-missing-title">${nums.length} hole${nums.length > 1 ? "s" : ""} not played yet</div>
        <div class="sc-missing-sub">Hole${nums.length > 1 ? "s" : ""} ${rng} on ${esc(course.name)}</div>
      </div>
      <span class="sc-missing-cta">Play ▶</span>
    </div>`;
      })()
    : "";

  v.innerHTML = `
    <div class="page-header">
      <div class="page-title">Review & Save</div>
    </div>

    <div class="sc-header-card sc-tappable" onclick="editLogSettings()" role="button" title="Change round settings" style="background:${headerBg};color:${headerFg};border:${teeColor === "White" ? "1px solid var(--sep)" : "none"}">
      <div class="sc-header-stripe" style="background:${teeCSS_}"></div>
      <div class="sc-header-main">
        <div class="sc-header-left">
          <div class="sc-header-course">${esc(course.name)}</div>
          <div class="sc-header-meta">${S.logDate}</div>
        </div>
        <div class="sc-header-right">
          <div class="sc-header-total">${total}</div>
          <div class="sc-header-diff" style="background:${headerFg === "#FFFFFF" ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.08)"}">${ds === "E" ? "Even" : ds}<span class="sc-header-diff-lbl">par</span></div>
        </div>
      </div>
      <div class="sc-header-footer" style="border-top-color:${headerFg === "#FFFFFF" ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.1)"}">
        ${teePill}${pills}
      </div>
    </div>

    <div class="sc-tappable" onclick="editLogScores()" role="button" title="Edit scores">
      ${frontGrid}
      ${backGrid}
    </div>
    ${missHtml}
    <div class="sc-edit-hint">Tap the header to change settings · tap the scorecard to edit scores</div>

    <div class="sc-notes">
      <div class="sc-notes-title">Notes (optional)</div>
      <textarea class="form-input" id="ln-notes" placeholder="How was the round?" style="margin-top:6px"></textarea>
    </div>

    <div class="sc-actions">
      <button id="btn-submit-round" class="btn btn-green" style="flex:1;display:flex;align-items:center;justify-content:center;gap:6px" onclick="submitRound()"><img src="/static/save-96.png" class="icon-16"> Save Round</button>
    </div>
  `;
}
async function submitRound() {
  // A settings edit can leave holes unplayed; saving them silently would post a
  // wrong total, so forfeit them explicitly (same rule as the finish flow).
  const missing = _emptyIdxs();
  if (missing.length) {
    const nums = missing.map((i) => S.holesToScore[i] + 1);
    showConfirm(
      "Holes Not Played",
      `Hole${nums.length > 1 ? "s" : ""} ${nums.slice(0, 8).join(", ")}${nums.length > 8 ? " +" + (nums.length - 8) + " more" : ""} ${nums.length > 1 ? "have" : "has"} no score. Record each as double bogey (par+2) and save?`,
      "Forfeit & Save",
      () => {
        for (const i of missing) {
          if (S.logMode === "detailed") S.holeClubs[i] = ["X"];
          else {
            S.holeScores[i] = S.logCourse.pars[S.holesToScore[i]] + 2;
            if (S.holeSimPutts) S.holeSimPutts[i] = null;
          }
        }
        S.logFillIdxs = null;
        saveDraft();
        submitRound(); // no re-render: keeps typed notes
      },
    );
    return;
  }
  const btn = document.getElementById("btn-submit-round") as HTMLButtonElement;
  if (btn) {
    btn.disabled = true;
    btn.style.opacity = "0.6";
  }
  const course = S.logCourse;
  const computed = computeHoleScores();
  const scores = computed.map((h) => h.score);
  const det = computed.map((h) =>
    h.allClubs != null
      ? {
          score: h.score,
          putts: h.putts,
          strokes_to_green: h.stg,
          clubs_used: h.allClubs.map((c) => S.clubFullNames[c] || c),
          ...(h.penalties ? { penalties: h.penalties } : {}),
        }
      : h.stg != null
        ? { score: h.score, putts: h.putts, strokes_to_green: h.stg }
        : { score: h.score },
  );
  const total = scores.reduce((a, b) => a + b, 0);
  const parP = S.holesToScore.reduce((a, hi) => a + course.pars[hi], 0);
  const fullScores = new Array(course.pars.length).fill(null);
  const fullDet = new Array(course.pars.length).fill(null).map(() => ({}));
  for (let i = 0; i < S.holesToScore.length; i++) {
    fullScores[S.holesToScore[i]] = scores[i];
    fullDet[S.holesToScore[i]] = det[i];
  }
  const now = new Date();
  const dateStr =
    S.logDate + " " + String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  const notes = ((document.getElementById("ln-notes") || {}) as HTMLInputElement).value || "";
  const res = await POST("/api/rounds", {
    course_name: course.name,
    tee_color: S.logTee,
    scores: fullScores,
    is_serious: S.logSerious,
    is_sim: S.logIsSim || false,
    round_type: S.logType,
    notes,
    holes_played: S.holesToScore.length,
    holes_choice: S.logHoles,
    total_score: total,
    date: dateStr,
    entry_mode: S.logMode,
    detailed_stats: fullDet,
  });
  if (res && res.ok === false) {
    if (btn) {
      btn.disabled = false;
      btn.style.opacity = "1";
    }
    showAlert("Save Failed", res.error || "Unknown error");
    return;
  }
  clearDraft();
  clearStatsCache();
  const diff = total - parP;
  const ds = diff > 0 ? `+${diff}` : diff === 0 ? "E" : `${diff}`;
  showAlert("Round Saved!", `${total} (${ds}) · ${course.name} · ${S.holesToScore.length} holes`);
  navHome();
}

/* ================================================================
   COURSES LIST
   ================================================================ */
async function renderCourses() {
  // Re-fetch only when courses haven't been loaded yet; saveCourse() updates S.courses after mutations
  if (!S.courses.length) S.courses = await GET("/api/courses");
  const v = document.getElementById("v-courses");
  // Home club first, then clubs A-Z, courses A-Z within each
  const sorted = [...S.courses].sort(
    (a, b) =>
      (isHomeClub(b.club) as any) - (isHomeClub(a.club) as any) ||
      (a.club || "").localeCompare(b.club || "") ||
      a.name.localeCompare(b.name),
  );
  let rows = "";
  if (!sorted.length) {
    rows = `<div class="empty"><div class="empty-icon"><img src="${ico("golf-course")}" style="width:80px;height:80px;object-fit:contain;display:block;margin:0 auto"></div><div class="empty-headline">No Courses Yet</div><div class="empty-text">Add a course to start logging rounds.</div><div class="empty-cta"><button class="btn btn-primary" style="max-width:220px;margin:0 auto" onclick="editCourse(null)">Add a Course</button></div></div>`;
  } else {
    // Group by club
    const clubs: Record<string, any[]> = {};
    for (const c of sorted) {
      const k = c.club || "Other";
      if (!clubs[k]) clubs[k] = [];
      clubs[k].push(c);
    }
    for (const [clubName, courses] of Object.entries(clubs)) {
      rows += `<div class="club-section-label"><span class="club-section-label-title">${esc(clubName)}</span>${homeBadge(courses[0].club)}</div>`;
      rows += '<div class="club-items-card">';
      for (let i = 0; i < courses.length; i++) {
        const c = courses[i];
        const tp = c.pars.reduce((a, b) => a + b, 0);
        const teeColors = c.tee_boxes.map((t) => t.color);
        let dots = "";
        for (const tc of teeColors)
          dots += `<span class="tee-dot" style="width:10px;height:10px;display:inline-block;background:${teeColorCSS(tc)}"></span>`;
        const solo = courses.length === 1;
        const br = solo ? "12px" : i === 0 ? "12px 12px 0 0" : i === courses.length - 1 ? "0 0 12px 12px" : "0";
        rows += `<div class="course-row" style="display:flex;align-items:center;padding:14px 16px;cursor:pointer;background:var(--card);border-radius:${br};overflow:hidden;${i < courses.length - 1 ? "border-bottom:0.5px solid var(--sep);" : ""}" onclick="viewCourse(${jsq(c.name)})">
          <div style="flex:1;min-width:0">
            <div style="font-size:16px;font-weight:500">${esc(c.name)}</div>
            <div style="font-size:12px;color:var(--text2);margin-top:2px;display:flex;align-items:center;gap:6px">
              ${c.pars.length} holes · Par ${tp} <span style="display:flex;gap:3px">${dots}</span>
            </div>
          </div>
          <div style="color:var(--text2);font-size:14px">›</div>
        </div>`;
      }
      rows += "</div>";
    }
  }

  v.innerHTML = `
    <div class="page-header" style="text-align:right"><div class="page-title">Courses</div></div>
    <div class="hint">Tap a course to view details</div>
    ${rows}
  `;
}

const _parseColorCache = {};
function parseColor(css) {
  if (_parseColorCache[css]) return _parseColorCache[css];
  let result;
  if (css.startsWith("#")) {
    const h = css.slice(1);
    result = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  } else {
    // Named color: resolve through a temporary DOM element (cached so this only runs once per color)
    const el = document.createElement("div");
    el.style.color = css;
    document.body.appendChild(el);
    const v = getComputedStyle(el).color.match(/\d+/g);
    document.body.removeChild(el);
    result = v ? [+v[0], +v[1], +v[2]] : [142, 142, 147];
  }
  _parseColorCache[css] = result;
  return result;
}

function wcagLuminance(r, g, b) {
  const lin = (x) => {
    x /= 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

// Returns '#FFFFFF' or '#1C1C1E' — whichever passes WCAG AA contrast on cssColor.
function teeTextColor(cssColor) {
  // Design overrides: colors where convention beats pure luminance math.
  // Red (#FF3B30) computes to dark text at 5.5:1, but white on red is the
  // universal golf convention and looks far better in practice.
  const overrides = { "#FF3B30": "#FFFFFF", "#34C759": "#FFFFFF", "#007AFF": "#FFFFFF" };
  if (overrides[cssColor]) return overrides[cssColor];
  const [r, g, b] = parseColor(cssColor);
  const L = wcagLuminance(r, g, b);
  // Crossover point where white and dark text have equal contrast is L≈0.179
  return L < 0.179 ? "#FFFFFF" : "#1C1C1E";
}

function teeColorCSS(name) {
  // Golf-specific overrides: names that exist in CSS but map to the wrong shade,
  // or names that need a specific brand/platform color.
  const m = {
    Black: "#1C1C1E", // true near-black, not CSS black
    Blue: "#007AFF", // iOS blue, CSS blue (#0000FF) is too saturated
    White: "#FFFFFF",
    Yellow: "#FFD60A", // warm gold-yellow, CSS yellow is too harsh
    Red: "#FF3B30", // iOS red
    Gold: "#FFB800", // warm amber gold, CSS gold (#FFD700) is too yellow
    Green: "#34C759", // bright fairway green, CSS green (#008000) is too dark
    Silver: "#C7C7CC", // iOS system gray, CSS silver (#C0C0C0) is close but mismatched
  };
  // Case-insensitive lookup so legacy lowercase names ("red") still hit the overrides
  const key = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  if (m[key]) return m[key];
  // For any other name (Purple, Pink, Brown, Maroon, Orange, Teal, etc.)
  // try it as a CSS named color directly — covers ~140 colors automatically.
  if (CSS.supports("color", name.toLowerCase())) return name.toLowerCase();
  return "#8E8E93"; // fallback gray
}

function viewCourse(name) {
  S.viewCourseName = name;
  S.viewCourseTee = null;
  show("course-detail");
}

function editCourse(name) {
  S.editCourse = name ? S.courses.find((c) => c.name === name) : null;
  show("course-editor");
}

/* ================================================================
   COURSE DETAIL — pretty read view with tee selector + hole grid
   ================================================================ */
async function renderCourseDetail() {
  const v = document.getElementById("v-course-detail");
  const c = S.courses.find((x) => x.name === S.viewCourseName);
  if (!c) {
    nav("courses");
    return;
  }

  const totalPar = c.pars.reduce((a, b) => a + b, 0);
  const tees = c.tee_boxes || [];
  // Default tee selection
  if (!S.viewCourseTee) {
    const pref = tees.find((t) => t.color === "White") || tees[0];
    S.viewCourseTee = pref ? pref.color : null;
  }
  const activeTee = tees.find((t) => t.color === S.viewCourseTee) || tees[0];
  const yardages = c.yardages?.[S.viewCourseTee] || [];
  const totalYards = yardages.reduce((a, b) => a + (b || 0), 0);

  // Tee pills
  let teePills = "";
  for (const t of tees) {
    const active = t.color === S.viewCourseTee ? " active" : "";
    teePills += `<div class="tee-pill${active}" onclick="S.viewCourseTee=${jsq(t.color)};renderCourseDetail()">
      <span class="tee-dot" style="background:${teeColorCSS(t.color)}"></span>
      <span>${esc(t.color)}</span>
    </div>`;
  }

  // Hole grid table (HCP column only when the course has a stroke index row)
  const hcp = c.hole_hcp;
  const hcpTd = (i) => (hcp ? `<td class="hole-hcp">${hcp[i] ?? "—"}</td>` : "");
  const blankTd = hcp ? "<td></td>" : "";
  let holeRows = "";
  let f9par = 0,
    b9par = 0,
    f9yds = 0,
    b9yds = 0;
  for (let i = 0; i < c.pars.length; i++) {
    const par = c.pars[i];
    const yd = yardages[i] || "";
    const parClass = par === 3 ? "par-3" : par === 5 ? "par-5" : "par-4";
    holeRows += `<tr>
      <td class="hole-num">${i + 1}</td>
      <td class="${parClass}">${par}</td>
      ${hcpTd(i)}
      <td>${yd || "—"}</td>
    </tr>`;
    if (i < 9) {
      f9par += par;
      f9yds += yd || 0;
    } else {
      b9par += par;
      b9yds += yd || 0;
    }

    // Insert front-9 subtotal
    if (i === 8 && c.pars.length > 9) {
      holeRows += `<tr class="nine-sep"><td>OUT</td><td>${f9par}</td>${blankTd}<td>${f9yds || "—"}</td></tr>`;
    }
  }
  // Back-9 subtotal + total
  if (c.pars.length > 9) {
    holeRows += `<tr class="nine-sep"><td>IN</td><td>${b9par}</td>${blankTd}<td>${b9yds || "—"}</td></tr>`;
  }
  holeRows += `<tr class="total-row"><td>TOT</td><td>${totalPar}</td>${blankTd}<td>${totalYards || "—"}</td></tr>`;

  // Tee detail card
  let teeDetailHtml = "";
  if (activeTee) {
    teeDetailHtml = `<div class="tee-detail">
      <div class="tee-detail-header">
        <span class="tee-dot" style="background:${teeColorCSS(activeTee.color)};width:18px;height:18px"></span>
        <span class="tee-detail-color">${esc(activeTee.color)} Tees</span>
      </div>
      <div class="tee-detail-row">
        <div class="tee-detail-item"><div class="tee-detail-val">${activeTee.rating}</div><div class="tee-detail-lbl">Rating</div></div>
        <div class="tee-detail-item"><div class="tee-detail-val">${activeTee.slope}</div><div class="tee-detail-lbl">Slope</div></div>
        <div class="tee-detail-item"><div class="tee-detail-val">${totalYards || "—"}</div><div class="tee-detail-lbl">Yards</div></div>
        <div class="tee-detail-item"><div class="tee-detail-val">${activeTee.handicap != null ? (activeTee.handicap > 0 ? "+" : "") + activeTee.handicap : "—"}</div><div class="tee-detail-lbl">Rating − Par</div></div>
      </div>
    </div>`;
  }

  v.innerHTML = `
    <div class="course-hero">
      <div class="course-hero-name">${esc(c.name)}</div>
      <div class="course-hero-club">${esc(c.club || "")} ${homeBadge(c.club)}</div>
      ${c.club ? `<button class="home-toggle${isHomeClub(c.club) ? " on" : ""}" onclick="setHomeClub(${isHomeClub(c.club) ? "''" : jsq(c.club)},renderCourseDetail)">${isHomeClub(c.club) ? "★ Home club · Unset" : "☆ Set as home club"}</button>` : ""}
      <div class="course-hero-stats">
        <div class="course-hero-stat"><div class="course-hero-stat-val">${c.pars.length}</div><div class="course-hero-stat-lbl">Holes</div></div>
        <div class="course-hero-stat"><div class="course-hero-stat-val">${totalPar}</div><div class="course-hero-stat-lbl">Par</div></div>
        <div class="course-hero-stat"><div class="course-hero-stat-val">${totalYards || "—"}</div><div class="course-hero-stat-lbl">Yards</div></div>
      </div>
    </div>

    <div class="tee-pills">${teePills}</div>

    ${teeDetailHtml}

    <div class="hole-grid">
      <div style="border-radius:12px;overflow:hidden;background:var(--card)">
        <table>
          <tr><th>Hole</th><th>Par</th>${hcp ? "<th>HCP</th>" : ""}<th>Yards</th></tr>
          ${holeRows}
        </table>
      </div>
    </div>

    <div style="padding:12px 16px;display:flex;gap:8px">
      <button class="btn btn-primary" style="flex:1;display:flex;align-items:center;justify-content:center;gap:6px" onclick="editCourse(${jsq(c.name)})"><img src="/static/pencil-96.png" class="icon-16"> Edit Course</button>
      <button class="btn btn-red" style="flex:0;padding:10px 20px" onclick="deleteCourse(${jsq(c.name)})"><img src="/static/trash-96.png" style="width:18px;height:18px;object-fit:contain"></button>
    </div>
  `;
}

async function deleteCourse(name) {
  showConfirm(`Delete "${name}"?`, "This cannot be undone.", "Delete", async () => {
    await DEL(`/api/courses/${encodeURIComponent(name)}`);
    S.courses = S.courses.filter((c) => c.name !== name);
    nav("courses");
  });
}

/* ================================================================
   COURSE EDITOR — full editor with per-hole par + yardage per tee
   ================================================================ */

// Temp storage for yardages while editing — keyed by tee color
let ceYardages = {};
let ceActiveTee = "";
let cePars = [];
let ceParTouched = new Set(); // hole indices whose par the user (or saved course) set
let ceHcp = []; // hole handicap (stroke index) per hole; '' = blank
let _ceRestore = null; // draft to render instead of S.editCourse (scan round-trip)

function renderCourseEditor() {
  const v = document.getElementById("v-course-editor");
  const c = S.editCourse;
  const d = _ceRestore;
  _ceRestore = null;
  const title = c ? "Edit Course" : "Add New Course";
  const numHoles = d ? d.pars.length : c ? c.pars.length : 18;

  // Initialize pars and yardages storage from draft / course data / defaults.
  // An untouched new-course default tee is flagged placeholder so a scan may fill it.
  let tees;
  ceYardages = {};
  if (d) {
    cePars = [...d.pars];
    ceHcp = [...(d.hcp || [])];
    ceParTouched = new Set(d.parTouched);
    tees = d.tees;
    for (const t of tees) ceYardages[t.color] = [...(d.yardages[t.color] || new Array(numHoles).fill(0))];
  } else {
    cePars = c ? [...c.pars] : new Array(numHoles).fill(4);
    ceHcp = c && c.hole_hcp ? [...c.hole_hcp] : [];
    ceParTouched = new Set(c ? cePars.map((_, i) => i) : []);
    tees = c ? c.tee_boxes : [{ color: "White", rating: 72.0, slope: 113, placeholder: true }];
    for (const t of tees) {
      ceYardages[t.color] = c?.yardages?.[t.color] ? [...c.yardages[t.color]] : new Array(numHoles).fill(0);
    }
  }
  ceActiveTee = d && d.activeTee && tees.some((t) => t.color === d.activeTee) ? d.activeTee : tees[0]?.color || "White";
  ceHcp = cePars.map((_, i) => ceHcp[i] ?? "");

  // Tee boxes editor
  let teesHtml = "";
  tees.forEach((t, i) => {
    teesHtml += `<div class="tee-editor-card" data-tee-idx="${i}"${t.placeholder ? ' data-placeholder="1"' : ""} oninput="delete this.dataset.placeholder">
      <button class="tee-editor-remove" onclick="removeTeeEditor(this)" title="Remove" aria-label="Remove tee box">✕</button>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <div class="form-group" style="flex:1;min-width:70px">
          <div class="form-label">Color</div>
          <input class="form-input tee-color" value="${esc(t.color)}" onchange="onTeeColorRenamed()">
        </div>
        <div class="form-group" style="flex:1;min-width:70px">
          <div class="form-label">Rating</div>
          <input class="form-input tee-rating" value="${t.rating ?? ""}" type="number" inputmode="decimal" step="0.1">
        </div>
        <div class="form-group" style="flex:1;min-width:70px">
          <div class="form-label">Slope</div>
          <input class="form-input tee-slope" value="${t.slope ?? ""}" type="number" inputmode="numeric">
        </div>
      </div>
    </div>`;
  });

  v.innerHTML = `
    <div class="page-header" style="display:flex;justify-content:space-between;align-items:center">
      <button class="back-btn" onclick="show('courses')" style="margin-bottom:0">‹ Courses</button>
      <div class="page-title">${title}</div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <div class="section-head">Course Information</div>
        ${ocrEnabled() ? `<button class="btn btn-primary" style="width:auto;padding:6px 12px;font-size:12px;display:flex;align-items:center;gap:5px" onclick="openScanForEditor()"><img src="/static/camera-w-96.png" style="width:14px;height:14px;object-fit:contain"> Scan Card</button>` : ""}
      </div>
      <div class="form-group">
        <div class="form-label">Course Name</div>
        <input class="form-input" id="ce-name" value="${d ? esc(d.name) : c ? esc(c.name) : ""}">
      </div>
      <div class="form-group">
        <div class="form-label">Club / Facility</div>
        <input class="form-input" id="ce-club" value="${d ? esc(d.club) : c ? esc(c.club || "") : ""}">
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;user-select:none" onclick="toggleParGrid()">
        <div class="section-head">Hole Pars &amp; Handicaps</div>
        <span id="ce-par-chevron" style="font-size:12px;color:var(--text2);transition:transform .2s">▼</span>
      </div>
      <div id="ce-par-grid" style="margin-top:8px"></div>
    </div>

        <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <div class="section-head">Tee Boxes</div>
        <button class="btn btn-primary" style="width:auto;padding:6px 14px;font-size:12px" onclick="addTeeBox()">+ Add Tee</button>
      </div>
      <div id="ce-tees">${teesHtml}</div>
    </div>

    <div class="card">
      <div class="section-head" style="margin-bottom:4px">Yardages by Tee</div>
      <div style="font-size:11px;color:var(--text2);margin-bottom:8px">Select a tee color to edit its yardages</div>
      <div class="tee-pills" id="ce-tee-pills" style="padding:4px 0 12px;justify-content:flex-start"></div>
      <div id="ce-hole-grid"></div>
    </div>

    <div style="padding:12px 16px;display:flex;gap:8px">
      <button class="btn btn-primary" style="flex:2;display:flex;align-items:center;justify-content:center;gap:6px" onclick="saveCourse()"><img src="/static/save-96.png" class="icon-16"> Save Course</button>
      <button class="btn" style="flex:1;background:var(--bg)" onclick="${c ? `viewCourse('${esc(c.name)}')` : "nav('courses')"}">Cancel</button>
    </div>
  `;

  refreshCeParGrid();
  refreshCeTeePills();
  refreshCeHoleGrid();
}

function toggleParGrid() {
  const grid = document.getElementById("ce-par-grid");
  const chev = document.getElementById("ce-par-chevron");
  if (!grid) return;
  const collapsed = grid.style.display === "none";
  grid.style.display = collapsed ? "" : "none";
  if (chev) chev.style.transform = collapsed ? "" : "rotate(-90deg)";
}

/** Render the static par-per-hole grid (shown once, independent of active tee) */
function refreshCeParGrid() {
  const container = document.getElementById("ce-par-grid");
  if (!container) return;
  const numHoles = cePars.length;
  let html = `<div class="ce-hcp-help">HCP is the hole's handicap (stroke index) from the card: 1 = hardest. Optional; used for handicap strokes and the net double bogey cap.</div>
  <div class="hole-input-row" style="border-bottom:1px solid var(--sep)">
    <div class="hole-input-num" style="font-size:10px">Hole</div>
    <div class="hole-input-label" style="flex:1">Par</div>
    <div class="hole-input-label ce-hcp-col">HCP</div>
  </div>`;
  for (let i = 0; i < numHoles; i++) {
    const p = cePars[i] || 4;
    html += `<div class="hole-input-row">
      <div class="hole-input-num">${i + 1}</div>
      <div class="par-stepper">
        <button type="button" class="par-step-btn" onclick="ceAdjustPar(${i},-1)" aria-label="Decrease par for hole ${i + 1}"${p <= PAR_MIN ? " disabled" : ""}>−</button>
        <div class="par-step-val" id="ce-par-val-${i}" aria-live="polite">${p}</div>
        <button type="button" class="par-step-btn" onclick="ceAdjustPar(${i},1)" aria-label="Increase par for hole ${i + 1}"${p >= PAR_MAX ? " disabled" : ""}>+</button>
      </div>
      <input class="ce-par-input" type="hidden" value="${p}" data-hole="${i}">
      <input class="hole-input-field ce-hcp-input ce-hcp-col" type="number" inputmode="numeric" min="1" max="18" value="${ceHcp[i] ?? ""}" placeholder="—" data-hole="${i}" oninput="ceHcp[${i}]=this.value" aria-label="Handicap for hole ${i + 1}">
    </div>`;
  }
  container.innerHTML = html;
}

const PAR_MIN = 3,
  PAR_MAX = 6;
/** Bump a hole's par by delta, clamped to [PAR_MIN, PAR_MAX], updating display + hidden input + state. */
function ceAdjustPar(i, delta) {
  const cur = parseInt(cePars[i]) || 4;
  const next = Math.max(PAR_MIN, Math.min(PAR_MAX, cur + delta));
  if (next === cur) return;
  cePars[i] = next;
  ceParTouched.add(i);
  const val = document.getElementById("ce-par-val-" + i);
  if (val) val.textContent = next as any;
  const row = val ? val.closest(".hole-input-row") : null;
  if (row) {
    const hidden = row.querySelector<HTMLInputElement>(".ce-par-input");
    if (hidden) hidden.value = next as any;
    const [minus, plus] = row.querySelectorAll<HTMLButtonElement>(".par-step-btn");
    if (minus) minus.disabled = next <= PAR_MIN;
    if (plus) plus.disabled = next >= PAR_MAX;
  }
  if (navigator.vibrate) navigator.vibrate(8);
}

/** Save current yardage inputs into ceYardages before switching tees */
function ceStashCurrentYards() {
  const inputs = document.querySelectorAll<HTMLInputElement>(".ce-yard-input");
  if (!inputs.length) return;
  const arr = [];
  inputs.forEach((inp) => {
    arr.push(parseInt(inp.value) || 0);
  });
  ceYardages[ceActiveTee] = arr;
}

/** Rebuild the tee pill selector based on current tee-editor cards */
function refreshCeTeePills() {
  const colors = getCurrentTeeColors();
  // Ensure ceYardages has an entry for every color
  const numHoles = cePars.length || 18;
  for (const col of colors) {
    if (!ceYardages[col]) ceYardages[col] = new Array(numHoles).fill(0);
  }
  // If active tee no longer exists, switch to first
  if (!colors.includes(ceActiveTee) && colors.length) ceActiveTee = colors[0];

  const container = document.getElementById("ce-tee-pills");
  if (!container) return;
  let html = "";
  for (const col of colors) {
    const active = col === ceActiveTee ? " active" : "";
    html += `<div class="tee-pill${active}" onclick="ceSwitchTee(${jsq(col)})">
      <span class="tee-dot" style="background:${teeColorCSS(col)}"></span>
      <span>${esc(col)}</span>
    </div>`;
  }
  if (!colors.length) html = '<div style="font-size:12px;color:var(--text2)">Add a tee box above first</div>';
  container.innerHTML = html;
}

function getCurrentTeeColors() {
  const cards = document.querySelectorAll("#ce-tees .tee-editor-card");
  const colors = [];
  cards.forEach((el) => {
    const c = el.querySelector<HTMLInputElement>(".tee-color").value.trim();
    if (c) colors.push(c);
  });
  return colors;
}

function ceSwitchTee(color) {
  if (color === ceActiveTee) return;
  ceStashCurrentYards();
  ceActiveTee = color;
  refreshCeTeePills();
  refreshCeHoleGrid();
}

function refreshCeHoleGrid() {
  const container = document.getElementById("ce-hole-grid");
  if (!container) return;
  const numHoles = cePars.length;
  const yards = ceYardages[ceActiveTee] || [];

  let html = `<div class="hole-input-row" style="border-bottom:1px solid var(--sep)">
    <div class="hole-input-num" style="font-size:10px">Hole</div>
    <div class="hole-input-label" style="flex:1">${esc(ceActiveTee)} Yds</div>
  </div>`;

  for (let i = 0; i < numHoles; i++) {
    const yd = yards[i] || "";
    html += `<div class="hole-input-row">
      <div class="hole-input-num">${i + 1}</div>
      <input class="hole-input-field ce-yard-input" type="number" inputmode="numeric" value="${yd || ""}" placeholder="—" data-hole="${i}" aria-label="Yardage for hole ${i + 1}">
    </div>`;
  }
  container.innerHTML = html;
}

function removeTeeEditor(btn) {
  const card = btn.closest(".tee-editor-card");
  const color = card.querySelector(".tee-color").value.trim();
  card.remove();
  // Remove yardages for this tee
  if (color) delete ceYardages[color];
  refreshCeTeePills();
  refreshCeHoleGrid();
}

function onTeeColorRenamed() {
  // When a tee color is changed, refresh the pill selector
  refreshCeTeePills();
  refreshCeHoleGrid();
}

function addTeeBox() {
  const container = document.getElementById("ce-tees");
  const div = document.createElement("div");
  div.className = "tee-editor-card";
  div.innerHTML = `<button class="tee-editor-remove" onclick="removeTeeEditor(this)" title="Remove" aria-label="Remove tee box">✕</button>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <div class="form-group" style="flex:1;min-width:70px"><div class="form-label">Color</div><input class="form-input tee-color" value="" onchange="onTeeColorRenamed()" placeholder="e.g. Blue"></div>
      <div class="form-group" style="flex:1;min-width:70px"><div class="form-label">Rating</div><input class="form-input tee-rating" value="" type="number" inputmode="decimal" step="0.1"></div>
      <div class="form-group" style="flex:1;min-width:70px"><div class="form-label">Slope</div><input class="form-input tee-slope" value="" type="number" inputmode="numeric"></div>
    </div>`;
  container.appendChild(div);
  refreshCeTeePills();
}

let _courseSaving = false; // guards Save against double-tap while the POST is in flight
let _ceDropOk = false; // user confirmed saving without rating-less tees
async function saveCourse() {
  if (_courseSaving) return;
  const name = (document.getElementById("ce-name") as HTMLInputElement).value.trim();
  const club = (document.getElementById("ce-club") as HTMLInputElement).value.trim();
  if (!name) {
    showAlert("Course Name Required", "Enter a name for this course.");
    return;
  }

  // Stash current yardage inputs
  ceStashCurrentYards();

  // Collect pars
  const parInputs = document.querySelectorAll<HTMLInputElement>(".ce-par-input");
  const pars = [];
  parInputs.forEach((inp) => {
    pars.push(parseInt(inp.value) || 4);
  });
  if (pars.length < 9) {
    showAlert("Need More Holes", "A course must have at least 9 holes.");
    return;
  }

  // Hole handicaps: all blank = none; otherwise every hole, 1-18, no repeats
  const hcpRaw = pars.map((_, i) => String(ceHcp[i] ?? "").trim());
  let hole_hcp = null;
  if (hcpRaw.some((v) => v !== "")) {
    const blanks = [],
      bad = [],
      seen = {},
      dup = new Set();
    hole_hcp = hcpRaw.map((v, i) => {
      if (v === "") {
        blanks.push(i + 1);
        return null;
      }
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 18) {
        bad.push(i + 1);
        return null;
      }
      if (seen[n]) {
        dup.add(seen[n]);
        dup.add(i + 1);
      } else seen[n] = i + 1;
      return n;
    });
    const msgs = [];
    if (blanks.length) msgs.push(`Missing on hole${blanks.length > 1 ? "s" : ""} ${blanks.join(", ")}.`);
    if (bad.length) msgs.push(`Must be 1–18 on hole${bad.length > 1 ? "s" : ""} ${bad.join(", ")}.`);
    if (dup.size) msgs.push(`Repeated on holes ${[...dup].sort((a: any, b: any) => a - b).join(", ")}.`);
    if (msgs.length) {
      showAlert("Check Hole Handicaps", msgs.join(" ") + " Fill every hole or clear them all.");
      return;
    }
  }

  // Collect tee boxes. Tees without rating + slope can't be saved; say which.
  const teeEls = document.querySelectorAll("#ce-tees .tee-editor-card");
  const teeBoxes = [],
    dropped = [];
  teeEls.forEach((el) => {
    const color = el.querySelector<HTMLInputElement>(".tee-color").value.trim();
    const rating = parseFloat(el.querySelector<HTMLInputElement>(".tee-rating").value);
    const slope = parseInt(el.querySelector<HTMLInputElement>(".tee-slope").value);
    if (color && !isNaN(rating) && !isNaN(slope)) teeBoxes.push({ color, rating, slope });
    else if (color) dropped.push(color);
  });
  if (!teeBoxes.length) {
    showAlert("Add a Tee Box", "Add at least one tee box with rating and slope.");
    return;
  }
  if (dropped.length && !_ceDropOk) {
    showConfirm(
      "Some Tees Will Not Be Saved",
      `${dropped.join(", ")} ${dropped.length > 1 ? "have" : "has"} no rating or slope and will be left out. Their yardages are lost.`,
      "Save Anyway",
      () => {
        _ceDropOk = true;
        saveCourse();
      },
      "Go Back",
    );
    return;
  }
  _ceDropOk = false;

  // Build yardages from ceYardages — only include tees that still exist
  const yardages = {};
  for (const tb of teeBoxes) {
    if (ceYardages[tb.color]) yardages[tb.color] = ceYardages[tb.color];
  }

  const data = { name, club, pars, hole_hcp, tee_boxes: teeBoxes, yardages };

  _courseSaving = true;
  try {
    const res = S.editCourse
      ? await PUT(`/api/courses/${encodeURIComponent(S.editCourse.name)}`, data)
      : await POST("/api/courses", data);
    if (res && res.ok === false) {
      showAlert("Save Failed", res.error || "Could not save course.");
      return;
    }
    S.courses = await GET("/api/courses");
    S.viewCourseName = name;
    show("course-detail");
  } finally {
    _courseSaving = false;
  }
}

/* ================================================================
   STATISTICS — redesigned
   ================================================================ */
// biome-ignore lint/style/useConst: reassigned from inline onclick strings (invisible to the linter)
let statsTab = "overview";

// Shared stats data cached for the lifetime of one "visit" to the stats view.
// Cleared after any mutation that changes stats (round add/delete).
let _statsCache = null;
function clearStatsCache() {
  _statsCache = null;
}

function buildPracticeStats(sessions) {
  if (!sessions || !sessions.length) {
    return `<div class="stat-card" style="text-align:center;padding:28px 20px">
      <img src="/static/golf-ball-96.png" style="width:48px;height:48px;object-fit:contain;opacity:0.35;margin-bottom:10px">
      <div style="font-size:15px;font-weight:600;color:var(--text2)">No Practice Sessions Yet</div>
      <div style="font-size:13px;color:var(--text2);margin-top:6px">Start a session from the home screen.</div>
    </div>`;
  }

  // ── HEATMAP ──────────────────────────────────────────────────────────────
  const sessionByDate = {};
  for (const s of sessions) {
    const date = (s.date || "").substring(0, 10);
    if (!date) continue;
    const drills = s.drills || [];
    const total = drills.length;
    const done = drills.filter((d) => d.completed).length;
    sessionByDate[date] = total ? done / total : 0;
  }

  const WEEKS = 18;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // Align start to Monday
  const todayDow = (today.getDay() + 6) % 7; // 0=Mon
  const startDay = new Date(today);
  startDay.setDate(today.getDate() - todayDow - (WEEKS - 1) * 7);

  let hmCells = "";
  const cur = new Date(startDay);
  for (let col = 0; col < WEEKS; col++) {
    for (let row = 0; row < 7; row++) {
      const dateStr = cur.toISOString().substring(0, 10);
      const isFuture = cur > today;
      const pct = sessionByDate[dateStr];
      let cls = "hm-future";
      if (!isFuture) {
        if (pct === undefined) cls = "hm0";
        else if (pct < 0.5) cls = "hm1";
        else if (pct < 0.8) cls = "hm2";
        else cls = "hm3";
      }
      const tip = !isFuture ? (pct !== undefined ? `${dateStr} · ${Math.round(pct * 100)}% complete` : dateStr) : "";
      hmCells += `<div class="hm-cell ${cls}" title="${tip}"></div>`;
      cur.setDate(cur.getDate() + 1);
    }
  }

  const dowLabels = ["M", "T", "W", "T", "F", "S", "S"].map((l) => `<div class="hm-dow">${l}</div>`).join("");

  const _MNAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dateRangeLabel = `${_MNAMES[today.getMonth()]} ${today.getFullYear()}`;

  // ── PER-DRILL PERFORMANCE ─────────────────────────────────────────────────
  const sortedSessions = [...sessions].sort((a, b) => ((a.date || "") < (b.date || "") ? -1 : 1));

  // Collect numeric results per drill name, across sessions.
  // Works regardless of whether resultType is stored (infers from result format).
  const PERF_CATS = new Set(["PUTTING", "CHIPPING", "WEDGE MATRIX", "IRONS", "WOODS", "DRIVER"]);
  const drillData: Record<string, any> = {}; // name → { cat, points[], isPct }
  for (const s of sortedSessions) {
    for (const d of s.drills || []) {
      if (!d.name || !d.completed) continue;
      if (!PERF_CATS.has(d.category)) continue;
      if (d.resultType === "check" || d.resultType === "distance") continue;

      const result = String(d.result || "").trim();
      if (!result) continue;

      let val = null,
        isPct = false;
      const fracM = result.match(/^(\d+)\/(\d+)$/);
      const pctM = result.match(/^(\d+)%$/);
      if (fracM) {
        const h = parseInt(fracM[2]);
        if (h > 0) {
          val = Math.round((parseInt(fracM[1]) / h) * 100);
          isPct = true;
        }
      } else if (pctM) {
        val = parseInt(pctM[1]);
        isPct = true;
      } else {
        const n = parseInt(result);
        if (!isNaN(n) && n >= 0) val = n;
      }
      if (val === null) continue;

      if (!drillData[d.name]) drillData[d.name] = { cat: d.category, points: [], isPct: false };
      drillData[d.name].points.push(val);
      if (isPct) drillData[d.name].isPct = true;
    }
  }

  // Build sparkline SVG (last 8 sessions for a drill)
  function sparkline(vals) {
    const recent = vals.slice(-8);
    if (!recent.length) return "";
    const BAR_W = 6,
      GAP = 2,
      H = 30;
    const max = Math.max(...recent, 1);
    const bars = recent
      .map((v, i) => {
        const h = Math.max(2, Math.round((v / max) * H));
        return `<rect x="${i * (BAR_W + GAP)}" y="${H - h}" width="${BAR_W}" height="${h}" rx="1" fill="var(--accent)"/>`;
      })
      .join("");
    return `<svg width="${recent.length * (BAR_W + GAP) - GAP}" height="${H}" style="flex-shrink:0">${bars}</svg>`;
  }

  // Group by category — DRIVER is legacy name for WOODS
  const CAT_ORDER = ["PUTTING", "CHIPPING", "WEDGE MATRIX", "IRONS", "WOODS", "DRIVER"];
  const catDrills = {};
  for (const [name, data] of Object.entries(drillData)) {
    if (!data.points.length) continue;
    const key = data.cat === "DRIVER" ? "WOODS" : data.cat;
    if (!CAT_ORDER.includes(key)) continue;
    (catDrills[key] = catDrills[key] || []).push({ name, ...data });
  }

  const DISPLAY_ORDER = ["PUTTING", "CHIPPING", "WEDGE MATRIX", "IRONS", "WOODS"];
  let perfCards = "";
  for (const cat of DISPLAY_ORDER) {
    const drills = catDrills[cat];
    if (!drills) continue;

    let rows = "";
    for (const drill of drills) {
      const pts = drill.points;
      const latest = pts[pts.length - 1];
      const prev = pts.length > 1 ? pts[pts.length - 2] : null;
      const latestStr = drill.isPct ? `${latest}%` : String(latest);
      let trendIcon = "",
        trendColor = "var(--text2)";
      if (prev !== null) {
        if (latest > prev) {
          trendIcon = "↑";
          trendColor = "var(--green)";
        } else if (latest < prev) {
          trendIcon = "↓";
          trendColor = "var(--red)";
        } else {
          trendIcon = "→";
        }
      }

      // Friendly short name: strip "25 Balls — " prefix for woods
      const displayName = drill.name.replace(/^25 Balls — /, "");

      rows += `<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:0.5px solid var(--sep)">
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(displayName)}</div>
          <div style="font-size:11px;color:var(--text2);margin-top:1px">${pts.length} session${pts.length !== 1 ? "s" : ""}</div>
        </div>
        ${sparkline(pts)}
        <div style="text-align:right;min-width:48px">
          <div style="font-size:16px;font-weight:700">${latestStr}</div>
          ${trendIcon ? `<div style="font-size:12px;font-weight:700;color:${trendColor}">${trendIcon}</div>` : ""}
        </div>
      </div>`;
    }

    const catLabel = cat === "WEDGE MATRIX" ? "PITCHING" : cat;
    perfCards += `<div class="stat-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px">
        <div class="stat-card-title" style="margin-bottom:0">${esc(catLabel)}</div>
        <div class="muted-xs">Latest · Trend</div>
      </div>
      <div class="perf-drill-list">${rows}</div>
    </div>`;
  }

  return `
  <div class="stat-card">
    <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:10px">
      <div class="stat-card-title" style="margin-bottom:0">Practice Activity</div>
      <span style="font-size:11px;font-weight:500;color:var(--text2)">${dateRangeLabel}</span>
    </div>
    <div class="hm-wrap">
      <div class="hm-dow-col">${dowLabels}</div>
      <div class="practice-heatmap">${hmCells}</div>
    </div>
    <div class="hm-legend">
      <div class="hm-legend-cell hm0"></div><span>None</span>
      <div class="hm-legend-cell hm1"></div><span>&lt;50%</span>
      <div class="hm-legend-cell hm2"></div><span>50–79%</span>
      <div class="hm-legend-cell hm3"></div><span>80%+</span>
      <span style="margin-left:auto">${sessions.length} session${sessions.length !== 1 ? "s" : ""}</span>
    </div>
  </div>
  ${perfCards}`;
}

function svgRing(pct, color, size = 80, stroke = 7) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - Math.min(pct, 100) / 100);
  return `<div class="stat-ring" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--sep)" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${offset}"/></svg>
    <div class="stat-ring-val" style="color:${color}">${pct != null ? pct + "%" : "—"}</div></div>`;
}

async function renderStats() {
  const v = document.getElementById("v-stats");
  await _clubsReady;
  if (!_statsCache) {
    v.innerHTML =
      '<div class="page-header" style="text-align:right"><div class="page-title">Statistics</div></div><div class="skeleton-card" style="margin:8px 16px"><div class="skeleton skeleton-num" style="margin:20px auto;width:80px;height:80px"></div><div class="skeleton skeleton-line" style="margin:8px 20px"></div><div class="skeleton skeleton-line-sm" style="margin:4px 20px"></div></div>';
    // One request for the whole screen (see /api/stats/bundle in server/app.ts)
    const B = await GET("/api/stats/bundle");
    if (!B || B.ok === false || B.error) {
      v.innerHTML = errorCardHtml(B && B.error, "renderStats");
      return;
    }
    _statsCache = {
      stats: B.stats || {},
      hc: { handicap_index: B.handicap_index ?? null, progress: B.handicap_progress },
      adv: B.advanced,
      leaks: B.leaks,
      diffs: B.differentials,
      best: B.best,
      analytics: B.club_analytics,
    };
  }
  const { stats, hc, adv, leaks, diffs, best, analytics: cachedAnalytics } = _statsCache;
  const idx = hc.handicap_index;

  const tabs = [
    ["overview", "Overview"],
    ["perf", "Performance"],
    ["clubs", "Clubs"],
    ["analysis", "Analysis"],
  ];
  let tabHtml = '<div class="stats-tabs">';
  for (const [k, lbl] of tabs)
    tabHtml += `<button class="stats-tab${statsTab === k ? " active" : ""}" onclick="statsTab='${k}';S.editingClub=null;renderStats()">${lbl}</button>`;
  tabHtml += "</div>";

  let body = "";

  /* ---- OVERVIEW ---- */
  if (statsTab === "overview") {
    const hcColor =
      idx != null ? (idx < 15 ? "var(--green)" : idx < 25 ? "var(--accent)" : "var(--orange)") : "var(--text2)";

    body = `
      <!-- Handicap hero -->
      <div class="stat-card">
        <div class="stat-hero">
          ${(() => {
            const h = handicapHero(idx, hc.progress);
            return `
          <div class="stat-hero-val" style="color:${hcColor}">${idx != null ? h.value : hc.progress && hc.progress.provisional != null ? h.value : "—"}</div>
          <div class="stat-hero-label">${esc(idx != null ? h.label : hc.progress && hc.progress.provisional != null ? h.label : "Not yet established")}</div>
          ${h.sub ? `<div class="stat-hero-sub" style="font-size:12px;color:var(--text2);margin-top:4px">${esc(h.sub)}</div>` : ""}`;
          })()}
        </div>
      </div>

      <!-- Quick numbers -->
      <div class="stat-mini-grid">
        <div class="stat-mini">
          <div class="stat-mini-val">${stats.total_irl || 0}</div>
          <div class="stat-mini-label">Total IRL</div>
        </div>
        <div class="stat-mini">
          <div class="stat-mini-val">${stats.total_sim || 0}</div>
          <div class="stat-mini-label">Total Sim</div>
        </div>
        <div class="stat-mini">
          <div class="stat-mini-val">${stats.avg_score_9 || "—"}</div>
          <div class="stat-mini-label">Avg Score (9h)</div>
        </div>
        <div class="stat-mini">
          <div class="stat-mini-val">${stats.avg_score_18 || "—"}</div>
          <div class="stat-mini-label">Avg Score (18h)</div>
        </div>
      </div>

      <!-- Differentials -->
      ${
        diffs && diffs.length
          ? `<div class="stat-card">
        <div class="stat-card-title">Score Differentials</div>
        ${diffs
          .slice(0, 8)
          .map((d, i) => {
            const c = i < 3 ? "var(--green)" : "var(--text)";
            return `<div class="diff-row">
            <div class="diff-rank">${i + 1}</div>
            <div class="diff-info">
              <div class="diff-course">${esc(d.course)}</div>
              <div class="diff-meta">${(d.date || "").substring(0, 10)} · ${d.holes}h · Score ${d.score}${d.ags != null && d.ags !== d.score ? ` · AGS ${d.ags}` : ""}</div>
            </div>
            <div class="diff-val" style="color:${c}">${d.diff.toFixed(1)}</div>
          </div>`;
          })
          .join("")}
      </div>`
          : ""
      }
    `;
  } else if (statsTab === "perf") {
    /* ---- PERFORMANCE ---- */
    // Always fetch training sessions for the practice section
    const trainingSessions = await GET("/api/training");

    if (!adv || !adv.total_holes_tracked) {
      body = `<div class="stat-card" style="text-align:center;padding:40px 20px">
        <div style="font-size:40px;margin-bottom:12px"><div class="empty-icon"><img src="${ico("golf-clubs")}" style="width:90px;height:90px;object-fit:contain;margin:1px auto 0;display:block"></div></div>
        <div style="font-size:16px;font-weight:600">No Performance Data</div>
        <div style="font-size:13px;color:var(--text2);margin-top:8px;line-height:1.5">Use "Detailed" entry mode when<br>logging rounds to track these stats.</div>
      </div>
      ${buildPracticeStats(trainingSessions)}`;
    } else {
      // GIR ring + breakdown
      const girPct = adv.gir_overall;
      const girColor =
        girPct != null
          ? girPct >= 30
            ? "var(--green)"
            : girPct >= 20
              ? "var(--orange)"
              : "var(--red)"
          : "var(--text2)";

      // Putting
      const avgP = adv.avg_putts_overall;
      const puttColor =
        avgP != null ? (avgP <= 2 ? "var(--green)" : avgP <= 2.5 ? "var(--accent)" : "var(--red)") : "var(--text2)";

      // Scramble
      const scrPct = adv.scramble_rate;
      const scrColor =
        scrPct != null
          ? scrPct >= 30
            ? "var(--green)"
            : scrPct >= 15
              ? "var(--orange)"
              : "var(--red)"
          : "var(--text2)";

      body = `
        <!-- GIR -->
        <div class="stat-card">
          <div class="stat-card-title">Greens in Regulation</div>
          <div style="display:flex;align-items:center;gap:20px">
            ${svgRing(girPct, girColor)}
            <div style="flex:1">
              <div class="muted-sm">Overall GIR</div>
              <div style="font-size:11px;color:var(--text2);margin-top:2px">Amateur target: 30–40%</div>
            </div>
          </div>
          <div class="stat-trio">
            <div class="stat-trio-col"><div class="stat-trio-val">${adv.gir_par3 != null ? adv.gir_par3 + "%" : "—"}</div><div class="stat-trio-label">Par 3</div></div>
            <div class="stat-trio-col"><div class="stat-trio-val">${adv.gir_par4 != null ? adv.gir_par4 + "%" : "—"}</div><div class="stat-trio-label">Par 4</div></div>
            <div class="stat-trio-col"><div class="stat-trio-val">${adv.gir_par5 != null ? adv.gir_par5 + "%" : "—"}</div><div class="stat-trio-label">Par 5</div></div>
          </div>
        </div>

        <!-- Putting -->
        <div class="stat-card">
          <div class="stat-card-title">Putting</div>
          <div class="stat-hero">
            <div class="stat-hero-val" style="color:${puttColor};font-size:40px">${avgP != null ? avgP.toFixed(1) : "—"}</div>
            <div class="stat-hero-label">Avg Putts per Hole <span style="color:var(--text2)">(Tour: ~1.8)</span></div>
          </div>
          <div class="stat-trio">
            <div class="stat-trio-col"><div class="stat-trio-val" style="color:var(--green)">${adv.one_putt_rate != null ? adv.one_putt_rate + "%" : "—"}</div><div class="stat-trio-label">1-Putt</div></div>
            <div class="stat-trio-col"><div class="stat-trio-val">${adv.two_putt_rate != null ? adv.two_putt_rate + "%" : "—"}</div><div class="stat-trio-label">2-Putt</div></div>
            <div class="stat-trio-col"><div class="stat-trio-val" style="color:${adv.three_putt_rate != null && adv.three_putt_rate > 25 ? "var(--red)" : "var(--text)"}">${adv.three_putt_rate != null ? adv.three_putt_rate + "%" : "—"}</div><div class="stat-trio-label">3-Putt</div></div>
          </div>
        </div>

        <!-- Scramble + Rounds/Holes -->
        <div class="stat-mini-grid">
          <div class="stat-mini">
            ${svgRing(scrPct, scrColor, 64, 6)}
            <div class="stat-mini-label" style="margin-top:6px">Scramble Rate</div>
          </div>
          <div class="stat-mini" style="display:flex;flex-direction:column;align-items:center;justify-content:center">
            <div class="stat-mini-val" style="font-size:20px">${stats.total_irl || 0} <span style="color:var(--text2)">/</span> ${stats.total_sim || 0}</div>
            <div class="stat-mini-label">Rounds (IRL / Sim)</div>
            <div style="font-size:10px;color:var(--text2)">${stats.all_holes_played || 0} holes played</div>
          </div>
        </div>

        <!-- Penalties -->
        ${(() => {
          const ppr = adv.penalties_per_round;
          const penColor =
            (adv.penalties_total || 0) === 0
              ? "var(--green)"
              : ppr == null
                ? "var(--text)"
                : ppr < 1
                  ? "var(--orange)"
                  : "var(--red)";
          return `<div class="stat-card">
            <div class="stat-card-title">Penalties</div>
            <div class="stat-hero">
              <div class="stat-hero-val" style="color:${penColor};font-size:40px">${adv.penalties_total || 0}</div>
              <div class="stat-hero-label">Total Penalty Strokes${ppr != null ? ` · ${ppr}/round` : ""}</div>
            </div>
            <div class="stat-trio">
              <div class="stat-trio-col"><div class="stat-trio-val">${adv.penalties_water || 0}</div><div class="stat-trio-label">Water</div></div>
              <div class="stat-trio-col"><div class="stat-trio-val">${adv.penalties_ob || 0}</div><div class="stat-trio-label">OB / Lost</div></div>
              <div class="stat-trio-col"><div class="stat-trio-val">${adv.penalties_unplayable || 0}</div><div class="stat-trio-label">Unplayable</div></div>
            </div>
          </div>`;
        })()}

        ${buildPracticeStats(trainingSessions)}
      `;
    }
  } else if (statsTab === "clubs") {
    /* ---- CLUBS ---- */
    const analytics = cachedAnalytics;
    const usageMap = {};
    const totalShots = analytics.total_shots || 0;
    for (const c of analytics.ranked_clubs || []) usageMap[c.name] = c;

    // Sort: by usage count when available, putter always last, else by distance
    const putterLast = (a, b) => {
      const pa = a.name.toLowerCase() === "putter",
        pb = b.name.toLowerCase() === "putter";
      if (pa) return 1;
      if (pb) return -1;
      return 0;
    };
    const outOfBagLast = (a, b) => {
      const oa = a.in_bag === false,
        ob = b.in_bag === false;
      if (oa && !ob) return 1;
      if (!oa && ob) return -1;
      return 0;
    };
    const sorted = [...S.clubs];
    if (totalShots > 0) {
      sorted.sort(
        (a, b) =>
          putterLast(a, b) || outOfBagLast(a, b) || (usageMap[b.name]?.count || 0) - (usageMap[a.name]?.count || 0),
      );
    } else {
      sorted.sort((a, b) => putterLast(a, b) || outOfBagLast(a, b) || (b.distance || 0) - (a.distance || 0));
    }

    const maxUsage = totalShots > 0 ? Math.max(...sorted.map((c) => usageMap[c.name]?.count || 0), 1) : 0;
    const maxDist = sorted.length ? Math.max(...sorted.map((c) => c.distance || 0), 1) : 300;

    let itemsHtml = "";
    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i];
      const isExp = S.editingClub === c.name;
      const usage = usageMap[c.name];
      const barPct =
        totalShots > 0 && maxUsage > 0
          ? Math.round(((usage?.count || 0) / maxUsage) * 100)
          : Math.round(((c.distance || 0) / maxDist) * 100);
      const usageLbl = usage ? `${usage.percentage}% of shots` : "";
      const posClass =
        sorted.length === 1 ? "is-solo" : i === 0 ? "is-first" : i === sorted.length - 1 ? "is-last" : "";
      const isOutOfBag = c.in_bag === false;
      itemsHtml += `<div class="club-item${isExp ? " expanded" : ""}${posClass ? " " + posClass : ""}${isOutOfBag ? " club-out-of-bag" : ""}">
        <div class="club-item-main" onclick="clubToggle('${esc(c.name)}')">
          <div class="club-item-name">${esc(c.name)}${isOutOfBag ? ` <span style="font-size:10px;font-weight:600;color:var(--text2);background:var(--sep);border-radius:4px;padding:1px 5px;vertical-align:middle">out</span>` : ""}</div>
          <div class="club-item-bar-wrap"><div class="club-item-bar" style="width:${barPct}%;opacity:${isOutOfBag ? "0.3" : "1"}"></div></div>
          <div class="club-item-right">
            <div class="club-item-dist" style="opacity:${isOutOfBag ? "0.4" : "1"}">${c.distance} <span style="font-size:11px;font-weight:400;color:var(--text2)">yd</span></div>
            ${usageLbl ? `<div class="club-item-usage">${usageLbl}</div>` : ""}
          </div>
          <div class="club-item-chevron">›</div>
        </div>
        ${
          isExp
            ? (
                () => {
                  const isWedge =
                    !!c.partials ||
                    ["PW", "GW", "SW", "LW", "AW"].includes(c.name) ||
                    c.name.toLowerCase().includes("wedge");
                  const p = c.partials || {};
                  return `<div class="club-item-edit">
          <div class="club-edit-row">
            <div class="club-edit-lbl">Full</div>
            <input class="form-input" id="club-edit-dist" type="number" value="${c.distance}" style="flex:1">
            <span class="muted-sm">yd</span>
          </div>
          ${
            isWedge
              ? `
          <div class="club-edit-row">
            <div class="club-edit-lbl">¾ swing</div>
            <input class="form-input" id="club-edit-p34" type="number" value="${p["3/4"] || ""}" placeholder="yd" style="flex:1">
            <span class="muted-sm">yd</span>
          </div>
          <div class="club-edit-row">
            <div class="club-edit-lbl">½ swing</div>
            <input class="form-input" id="club-edit-p12" type="number" value="${p["1/2"] || ""}" placeholder="yd" style="flex:1">
            <span class="muted-sm">yd</span>
          </div>
          <div class="club-edit-row">
            <div class="club-edit-lbl">¼ swing</div>
            <input class="form-input" id="club-edit-p14" type="number" value="${p["1/4"] || ""}" placeholder="yd" style="flex:1">
            <span class="muted-sm">yd</span>
          </div>`
              : ""
          }
          <div class="club-edit-actions">
            <button class="club-edit-save club-edit-save-icon" onclick="clubSave('${esc(c.name)}')"><img src="/static/save-96.png" style="width:18px;height:18px;object-fit:contain"></button>
            <button class="club-edit-bag-toggle${isOutOfBag ? " is-out" : ""}" onclick="clubToggleInBag('${esc(c.name)}')">${isOutOfBag ? "Back in Bag" : "Out of Bag"}</button>
          </div>
          <div class="club-edit-actions club-edit-actions-secondary">
            <button class="club-edit-delete" onclick="clubDelete('${esc(c.name)}')">Remove</button>
            <button class="club-edit-cancel" onclick="clubToggle(null)">Cancel</button>
          </div>
        </div>`;
                }
              )()
            : ""
        }
      </div>`;
    }

    const CLUB_NAMES = [
      "Driver",
      "3 Wood",
      "5 Wood",
      "Hybrid",
      "3 Iron",
      "4 Iron",
      "5 Iron",
      "6 Iron",
      "7 Iron",
      "8 Iron",
      "9 Iron",
      "PW",
      "GW",
      "SW",
      "LW",
      "Putter",
    ];
    const existing = new Set(sorted.map((c) => c.name));
    const available = CLUB_NAMES.filter((n) => !existing.has(n));
    const isAdding = S.editingClub === "__new__";

    const sortLbl = totalShots > 0 ? "Sorted by usage" : "Sorted by distance";
    const bagHtml = sorted.length
      ? `
      <div class="club-section-label">
        <span class="club-section-label-title">My Bag</span>
        <span class="club-section-label-sub">${sortLbl}</span>
      </div>
      <div class="club-items-card">${itemsHtml}</div>`
      : `<div class="empty"><div class="empty-icon"><img src="/static/golf-clubs-96.png" style="width:72px;height:72px;display:block;margin:0 auto"></div><div class="empty-headline">Bag is Empty</div><div class="empty-text">Add your clubs to get distance suggestions while scoring.</div></div>`;

    const addSection = isAdding
      ? `
      <div class="club-section-label"><span class="club-section-label-title">Add Club</span></div>
      <div class="club-items-card">
        <div class="club-item is-solo club-item-edit" style="border-top:none">
          <div class="club-edit-row">
            <div class="club-edit-lbl">Club</div>
            <select class="form-select" id="club-new-name" style="flex:1">
              ${available.length ? available.map((n) => `<option>${n}</option>`).join("") : "<option disabled>All clubs added</option>"}
            </select>
          </div>
          <div class="club-edit-row">
            <div class="club-edit-lbl">Distance</div>
            <input class="form-input" id="club-new-dist" type="number" placeholder="Yards" style="flex:1">
            <span class="muted-sm">yd</span>
          </div>
          <div class="club-edit-actions">
            <button class="club-edit-save" onclick="clubAdd()"><img src="/static/save-96.png" style="width:15px;height:15px;object-fit:contain"> Add to Bag</button>
            <button class="club-edit-cancel" onclick="clubToggle(null)">Cancel</button>
          </div>
        </div>
      </div>`
      : available.length
        ? `<button class="club-add-btn" onclick="clubToggle('__new__')">+ Add Club</button>`
        : "";

    body = `${bagHtml}${addSection}`;
  } else if (statsTab === "analysis") {
    /* ---- ANALYSIS ---- */
    const trainingSessions = await GET("/api/training");

    // Map each leak area → practice category + specific drills
    // LEAK_DRILL_MAP is global (defined at top of script)

    // Build a "last practiced" index: category → days ago (null = never)
    const catLastPracticed = {};
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (const ts of [...trainingSessions].sort((a, b) => (b.date || "").localeCompare(a.date || ""))) {
      const tsDate = new Date((ts.date || "").substring(0, 10));
      const daysAgo = Math.round(((today as any) - (tsDate as any)) / 86400000);
      for (const d of ts.drills || []) {
        const cat = d.category;
        if (cat && !(cat in catLastPracticed)) catLastPracticed[cat] = daysAgo;
      }
    }

    function freshnessTag(cat) {
      if (!(cat in catLastPracticed)) return `<span class="drill-fresh never">Never practiced</span>`;
      const d = catLastPracticed[cat];
      if (d === 0) return `<span class="drill-fresh today">Practiced today</span>`;
      if (d <= 7) return `<span class="drill-fresh recent">${d}d ago</span>`;
      if (d <= 21) return `<span class="drill-fresh stale">${d}d ago</span>`;
      return `<span class="drill-fresh old">${d}d ago — overdue</span>`;
    }

    if (!adv || !adv.total_holes_tracked) {
      body = `<div class="stat-card" style="text-align:center;padding:40px 20px">
        <div style="font-size:40px;margin-bottom:12px"><img src="/static/golfer-96.png" style="width:40px;height:40px"></div>
        <div style="font-size:16px;font-weight:600">No Data Available</div>
        <div style="font-size:13px;color:var(--text2);margin-top:8px;line-height:1.5">Use "Detailed" entry mode when<br>logging rounds to track stats.</div>
      </div>`;
    } else if (!leaks || !leaks.length) {
      body = `<div class="stat-card" style="text-align:center;padding:32px 20px">
        <div style="margin-bottom:8px"><img src="${ico("golfer")}" style="width:48px;height:48px;object-fit:contain"></div>
        <div style="font-size:20px;font-weight:700;color:var(--green)">Looking Good!</div>
        <div style="font-size:13px;color:var(--text2);margin-top:8px">No significant weaknesses detected.<br>Keep up the consistent play.</div>
      </div>
      <div class="stat-mini-grid">
        <div class="stat-mini">
          <div class="stat-mini-val">${adv.total_holes_tracked}</div>
          <div class="stat-mini-label">Holes Analyzed</div>
        </div>
        <div class="stat-mini">
          <div class="stat-mini-val">${adv.gir_overall != null ? adv.gir_overall + "%" : "—"}</div>
          <div class="stat-mini-label">GIR</div>
        </div>
      </div>`;
    } else {
      // Collect unique focus areas for the Next Session card (high severity first)
      const focusCats = [];
      const seenCats = new Set();
      for (const l of [...leaks].sort((a, b) => (a.severity === "high" ? 0 : 1) - (b.severity === "high" ? 0 : 1))) {
        const map = LEAK_DRILL_MAP[l.area];
        if (map && !seenCats.has(map.cat)) {
          seenCats.add(map.cat);
          focusCats.push({ cat: map.cat, drills: map.drills, sev: l.severity || "medium" });
        }
      }

      let insightsHtml = "";
      for (const l of leaks) {
        const sev = l.severity || "medium";
        const sevLabel = sev === "high" ? "High Priority" : "Medium Priority";
        const sevColor = sev === "high" ? "var(--red)" : "var(--orange)";
        const map = LEAK_DRILL_MAP[l.area];
        const drillsHtml = map ? map.drills.map((name) => `<span class="drill-pill">${esc(name)}</span>`).join("") : "";
        insightsHtml += `<div class="insight-card">
          <div class="insight-body">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">
              <div class="insight-sev" style="color:${sevColor};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.4px">${sevLabel}</div>
              ${map ? freshnessTag(map.cat) : ""}
            </div>
            <div class="insight-text">${esc(l.message)}</div>
            ${
              drillsHtml
                ? `<div style="margin-top:8px">
              <div style="font-size:11px;font-weight:600;color:var(--text2);margin-bottom:5px;text-transform:uppercase;letter-spacing:.4px">Focus Drills</div>
              <div style="display:flex;flex-wrap:wrap;gap:5px">${drillsHtml}</div>
            </div>`
                : ""
            }
          </div>
        </div>`;
      }

      // Next Session card — ranked focus cats
      let nextSessionRows = "";
      for (let i = 0; i < focusCats.length; i++) {
        const { cat, drills } = focusCats[i];
        const rank = i === 0 ? "1st" : i === 1 ? "2nd" : "3rd";
        nextSessionRows += `<div style="display:flex;align-items:flex-start;gap:10px;padding:10px 0;${i > 0 ? "border-top:1px solid var(--sep)" : ""}">
          <div style="width:28px;height:28px;border-radius:50%;background:var(--accent);color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0">${rank}</div>
          <div style="flex:1">
            <div style="font-size:14px;font-weight:600">${cat}</div>
            <div style="font-size:12px;color:var(--text2);margin-top:2px">${drills
              .slice(0, 2)
              .map((d) => esc(d))
              .join(" · ")}</div>
          </div>
          ${freshnessTag(cat)}
        </div>`;
      }

      body = `
        <div style="padding:12px 16px 4px;font-size:12px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:0.5px">
          ${leaks.length} Area${leaks.length > 1 ? "s" : ""} to Work On
        </div>
        ${insightsHtml}
        ${
          focusCats.length
            ? `<div class="stat-card" style="margin-top:4px">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:2px">
            <div class="stat-card-title" style="margin-bottom:0">Next Session Priority</div>
            <button onclick="roundsFilter='practice';show('rounds')" style="background:none;border:none;color:var(--accent);font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;padding:0">History →</button>
          </div>
          ${nextSessionRows}
          <button class="btn btn-primary" style="width:100%;margin-top:12px" onclick="startTraining()">Start Practice Session</button>
        </div>`
            : ""
        }
      `;
    }
  }

  v.innerHTML = `
    <div class="page-header" style="text-align:right">
      <div class="page-title">Statistics</div>
    </div>
    ${tabHtml}
    ${body}
  `;
}

function clubToggle(name) {
  S.editingClub = S.editingClub === name ? null : name;
  renderStats();
}

// @pure-begin partials
// Auto-calculate partial swing distances based on full swing
function autoFillPartials(clubName, fullDist) {
  let p34Pct = 0.95,
    p12Pct = 0.75,
    p14Pct = 0.5;
  if (
    clubName.includes("Wedge") ||
    clubName.includes("W") ||
    clubName === "PW" ||
    clubName === "GW" ||
    clubName === "SW" ||
    clubName === "LW"
  ) {
    p34Pct = 0.9;
    p12Pct = 0.7;
    p14Pct = 0.45;
  }
  return {
    "3/4": roundTo(fullDist * p34Pct),
    "1/2": roundTo(fullDist * p12Pct),
    "1/4": roundTo(fullDist * p14Pct),
  };
}
// @pure-end partials

async function clubSave(origName) {
  const dist = parseInt(((document.getElementById("club-edit-dist") || {}) as HTMLInputElement).value);
  if (isNaN(dist) || dist <= 0) {
    showAlert("Invalid Distance", "Enter a valid carry distance in yards.");
    return;
  }
  const p34 = parseInt(((document.getElementById("club-edit-p34") || {}) as HTMLInputElement).value);
  const p12 = parseInt(((document.getElementById("club-edit-p12") || {}) as HTMLInputElement).value);
  const p14 = parseInt(((document.getElementById("club-edit-p14") || {}) as HTMLInputElement).value);
  const autoPartials = autoFillPartials(origName, dist);
  const partials = {};
  partials["3/4"] = !isNaN(p34) && p34 > 0 ? p34 : autoPartials["3/4"];
  partials["1/2"] = !isNaN(p12) && p12 > 0 ? p12 : autoPartials["1/2"];
  partials["1/4"] = !isNaN(p14) && p14 > 0 ? p14 : autoPartials["1/4"];
  const payload = { name: origName, distance: dist, notes: "", partials };
  await PUT(`/api/clubs/${encodeURIComponent(origName)}`, payload);
  S.editingClub = null;
  S.clubs = await GET("/api/clubs");
  renderStats();
}
async function clubDelete(name) {
  showConfirm(`Remove ${name}?`, "It will be removed from your bag.", "Remove", async () => {
    await DEL(`/api/clubs/${encodeURIComponent(name)}`);
    S.editingClub = null;
    S.clubs = await GET("/api/clubs");
    renderStats();
  });
}
async function clubAdd() {
  const name = ((document.getElementById("club-new-name") || {}) as HTMLInputElement).value;
  const dist = parseInt(((document.getElementById("club-new-dist") || {}) as HTMLInputElement).value);
  if (!name || isNaN(dist) || dist <= 0) {
    showAlert("Missing Info", "Enter a club and carry distance.");
    return;
  }
  const partials = autoFillPartials(name, dist);
  await POST("/api/clubs", { name, distance: dist, notes: "", partials });
  S.editingClub = null;
  S.clubs = await GET("/api/clubs");
  renderStats();
}
async function clubToggleInBag(name) {
  const club = S.clubs.find((c) => c.name === name);
  if (!club) return;
  const newInBag = club.in_bag === false;
  await PUT(`/api/clubs/${encodeURIComponent(name)}`, {
    name,
    distance: club.distance,
    notes: club.notes || "",
    partials: club.partials,
    in_bag: newInBag,
  });
  S.clubs = await GET("/api/clubs");
  renderStats();
}

/* ================================================================
   SCAN SCORECARD FLOW
   ================================================================ */

// Scan state
let _scanOcr = null; // raw OCR response from /api/courses/scan
let _scanStep = "upload"; // upload | loading | nine-q
let _scanBase = null; // editor snapshot taken when Scan Card was tapped

/** Capture everything currently in the course editor form. */
function ceSnapshot() {
  ceStashCurrentYards();
  const tees = [];
  document.querySelectorAll<HTMLElement>("#ce-tees .tee-editor-card").forEach((el) => {
    const color = el.querySelector<HTMLInputElement>(".tee-color").value.trim();
    if (!color) return;
    tees.push({
      color,
      rating: el.querySelector<HTMLInputElement>(".tee-rating").value.trim(),
      slope: el.querySelector<HTMLInputElement>(".tee-slope").value.trim(),
      placeholder: el.dataset.placeholder === "1",
    });
  });
  const yardages = {};
  for (const t of tees) yardages[t.color] = [...(ceYardages[t.color] || [])];
  return {
    name: (document.getElementById("ce-name") as HTMLInputElement)?.value.trim() || "",
    club: (document.getElementById("ce-club") as HTMLInputElement)?.value.trim() || "",
    pars: [...cePars],
    hcp: [...ceHcp],
    parTouched: [...ceParTouched],
    tees,
    yardages,
    activeTee: ceActiveTee,
  };
}

function scanBackToEditor() {
  _ceRestore = _scanBase;
  show("course-editor");
}

function openScanForEditor() {
  if (!S.prefs.ocr_llm_ready) {
    showConfirm(
      "Set Up Scanning",
      "Scorecard scanning needs a vision LLM. Enter its URL and model in Settings → Scan LLM and tap Test Connection.",
      "Open Settings",
      () => show("settings"),
      "Not Now",
    );
    return;
  }
  _scanBase = ceSnapshot();
  _scanOcr = null;
  _scanStep = "upload";
  show("scan");
  renderScan();
}

function renderScan() {
  const v = document.getElementById("v-scan");
  if (!v) return;
  const backBtn = `<button class="back-btn" onclick="scanBackToEditor()">◀ ${S.editCourse ? "Edit Course" : "Add Course"}</button>`;
  v.innerHTML =
    `<div class="page-header">${backBtn}<div class="page-title">Scan Scorecard</div></div>` + _renderScanBody();
  _scanBindEvents();
}

function _renderScanBody() {
  if (_scanStep === "upload") return _renderScanUpload();
  if (_scanStep === "loading") return _renderScanLoading();
  if (_scanStep === "nine-q") return _renderScanNineQ();
  return "";
}

// ── Step 1: Upload ────────────────────────────────────────────────────────────

function _renderScanUpload() {
  return `
    <div class="hint">Take a photo of the scorecard or upload an image file.</div>

    <div class="scan-upload-zone" id="scan-drop-zone" onclick="document.getElementById('scan-file-hidden').click()">
      <input type="file" id="scan-file-hidden" accept="image/*" style="display:none" onchange="scanFileSelected(this)">
      <div class="scan-upload-icon"><img src="${ico("camera")}" style="width:30px;height:30px;object-fit:contain;margin:1px auto 0;display:block"></div>
      <div class="scan-upload-label">Tap to take photo or choose file</div>
      <div class="scan-upload-sub">JPG, PNG, HEIC — lay card flat in good light</div>
    </div>

    <input type="file" id="scan-camera-input" accept="image/*" capture="environment" style="display:none" onchange="scanFileSelected(this)">

    <div style="padding:12px 16px;display:flex;gap:8px;margin-top:4px">
      <button class="btn btn-primary" style="flex:1;display:flex;align-items:center;justify-content:center;gap:6px" onclick="document.getElementById('scan-camera-input').click()"><img src="/static/camera-w-96.png" class="icon-16"> Take Photo</button>
      <button class="btn btn-primary" style="flex:1;display:flex;align-items:center;justify-content:center;gap:6px" onclick="document.getElementById('scan-file-hidden').click()"><img src="/static/folder-w-96.png" class="icon-16"> Choose File</button>
    </div>

    <div id="scan-preview-container" style="display:none">
      <div class="scan-preview"><img id="scan-preview-img" src="" alt="Preview"></div>
      <div style="padding:12px 16px;display:flex;gap:8px">
        <button class="btn btn-primary" style="flex:1" id="scan-submit-btn" onclick="scanSubmit()">Scan This Card</button>
        <button class="btn" style="flex:0;padding:10px 16px;background:var(--bg)" onclick="scanClearFile()">✕</button>
      </div>
    </div>
  `;
}

function _renderScanLoading() {
  return `
    <div class="scan-spinner">
      <div class="scan-spinner-ring"></div>
      <div style="font-size:14px;color:var(--text2)">Reading scorecard…</div>
      <div style="font-size:12px;color:var(--text3);margin-top:4px">This takes 5–15 seconds</div>
    </div>
  `;
}

// ── Step 3: 9-hole question ───────────────────────────────────────────────────

function _renderScanNineQ() {
  return `
    <div class="card" style="margin-top:8px">
      <div style="font-size:16px;font-weight:600;margin-bottom:6px">9-Hole Card Detected</div>
      <div style="font-size:14px;color:var(--text2)">Which 9 holes does this card cover?</div>
    </div>
    <div class="scan-nine-choice">
      <button class="scan-nine-btn" onclick="scanNineChoice('front')">🔵 Front 9 — Holes 1–9</button>
      <button class="scan-nine-btn" onclick="scanNineChoice('back')">🟢 Back 9 — Holes 10–18</button>
      <button class="scan-nine-btn" onclick="scanNineChoice('full')">⚪ It's actually a full 18-hole card</button>
    </div>
  `;
}

// ── Events & binding ──────────────────────────────────────────────────────────

function _scanBindEvents() {
  const zone = document.getElementById("scan-drop-zone");
  if (!zone) return;
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("drag-over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("drag-over");
    const files = e.dataTransfer?.files;
    if (files?.length) _scanPreviewFile(files[0]);
  });
}

let _scanFile = null;

function scanFileSelected(input) {
  if (!input.files?.length) return;
  _scanPreviewFile(input.files[0]);
}

function _scanPreviewFile(file) {
  _scanFile = file;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = document.getElementById("scan-preview-img") as HTMLImageElement;
    const container = document.getElementById("scan-preview-container");
    if (img) img.src = e.target.result as string;
    if (container) container.style.display = "";
  };
  reader.readAsDataURL(file);
}

function scanClearFile() {
  _scanFile = null;
  const container = document.getElementById("scan-preview-container");
  if (container) container.style.display = "none";
  const inputs = document.querySelectorAll<HTMLInputElement>("#scan-file-hidden, #scan-camera-input");
  inputs.forEach((i) => (i.value = ""));
}

async function scanSubmit() {
  if (!_scanFile) {
    showAlert("No Image Selected", 'Tap "Take Photo" or "Choose File" first.');
    return;
  }
  _scanStep = "loading";
  renderScan();

  const fd = new FormData();
  fd.append("image", _scanFile);

  try {
    const res = await fetch("/api/courses/scan", { method: "POST", body: fd });
    const data = await res.json();

    if (!res.ok) {
      showAlert("Scan Failed", data.tip || data.error || "Unknown error");
      _scanStep = "upload";
      renderScan();
      return;
    }

    _scanOcr = data;

    // Route to correct next step
    if (data.nine_hole_card) {
      _scanStep = "nine-q";
      renderScan();
    } else {
      _mergeOcrIntoEditor(_scanOcrToCourse(data));
    }
  } catch (err) {
    showAlert("Network Error", "Make sure the app is running and try again.");
    _scanStep = "upload";
    renderScan();
  }
}

function scanNineChoice(choice) {
  // Editor already holds a 9-hole course: merge the 9 scanned holes 1:1.
  const nineBase = _scanBase && _scanBase.pars.length === 9;
  _mergeOcrIntoEditor(_scanOcrToCourse(_scanOcr, nineBase ? "full" : choice));
}

function _scanOcrToCourse(ocrData, nineChoice?) {
  const d = JSON.parse(JSON.stringify(ocrData));
  if (!nineChoice || nineChoice === "full") return d;

  const offset = nineChoice === "back" ? 9 : 0;

  // Expand pars to 18-hole array
  const pars9 = d.pars || [];
  const pars18 = new Array(18).fill(null);
  for (let i = 0; i < 9 && i < pars9.length; i++) {
    pars18[offset + i] = pars9[i];
  }
  d.pars = pars18;

  // Expand hole handicaps (stroke index) the same way
  const h9 = d.handicaps || [];
  const h18 = new Array(18).fill(null);
  for (let i = 0; i < 9 && i < h9.length; i++) {
    h18[offset + i] = h9[i];
  }
  d.handicaps = h18;

  // Expand tee yardages
  for (const tee of d.tee_boxes || []) {
    const y9 = tee.yardages || [];
    const y18 = new Array(18).fill(null);
    for (let i = 0; i < 9 && i < y9.length; i++) {
      y18[offset + i] = y9[i];
    }
    tee.yardages = y18;
  }

  return d;
}

// ── Merge OCR data into the course editor ────────────────────────────────────
// Scan only fills what the user has NOT filled: blank name/club, untouched
// pars, blank rating/slope, zero yardages, and tees not yet on the form.

function _mergeOcrIntoEditor(ocr) {
  const base = _scanBase || ceSnapshot();
  const d = JSON.parse(JSON.stringify(base));
  let filled = 0,
    kept = 0;
  const blank = (v) => v === "" || v == null;

  // Name / club
  for (const [key, src] of [
    ["name", "course_name"],
    ["club", "club_name"],
  ]) {
    if (!ocr[src]) continue;
    if (blank(d[key])) {
      d[key] = ocr[src];
      filled++;
    } else if (d[key] !== ocr[src]) kept++;
  }

  // Hole count: adopt the card's when the user hasn't entered any hole data yet
  const ocrPars = ocr.pars || [];
  const anyYards = Object.values(d.yardages).some((a: any) => a.some((y) => y > 0));
  const fresh = !S.editCourse && !d.parTouched.length && !anyYards;
  if (fresh && (ocrPars.length === 9 || ocrPars.length === 18) && ocrPars.length !== d.pars.length) {
    d.pars = new Array(ocrPars.length).fill(4);
  }
  const n = d.pars.length;
  const fit = (arr) => {
    const a = (arr || []).slice(0, n);
    while (a.length < n) a.push(0);
    return a;
  };

  // Pars
  const touched = new Set(d.parTouched);
  for (let i = 0; i < n; i++) {
    const p = ocrPars[i];
    if (p == null || p < 3 || p > 6) continue;
    if (touched.has(i)) {
      if (d.pars[i] !== p) kept++;
      continue;
    }
    d.pars[i] = p;
    touched.add(i);
    filled++;
  }
  d.parTouched = [...touched];
  for (const c of Object.keys(d.yardages)) d.yardages[c] = fit(d.yardages[c]);

  // Hole handicaps (stroke index): positional, fill blanks only
  const hc = (d.hcp || []).slice(0, n);
  while (hc.length < n) hc.push("");
  (ocr.handicaps || []).forEach((h, i) => {
    if (i >= n || h == null || h < 1 || h > 18) return;
    if (!blank(hc[i])) {
      if (Number(hc[i]) !== h) kept++;
      return;
    }
    hc[i] = h;
    filled++;
  });
  d.hcp = hc;

  // Tees
  // Tee name: canonical color when no other scanned tee shares it (gives the
  // right color dot), else the printed label, so "Championship" and "Black",
  // or "Blue/White" and "Blue", stay separate tee boxes.
  const cap = (v) => {
    v = String(v || "").trim();
    return v ? v.charAt(0).toUpperCase() + v.slice(1) : "";
  };
  const scanned = ocr.tee_boxes || [];
  const colorCount = {};
  for (const t of scanned)
    if (t.color) colorCount[t.color.toLowerCase()] = (colorCount[t.color.toLowerCase()] || 0) + 1;
  const seen = new Set();
  const ocrTees = scanned
    .map((t) => {
      const uniqueColor = t.color && colorCount[t.color.toLowerCase()] === 1;
      let name = cap(uniqueColor ? t.color : t.label || t.color);
      // Two rows with the same printed name: number them rather than merge
      for (let k = 2; name && seen.has(name.toLowerCase()); k++) name = `${cap(t.label || t.color)} ${k}`;
      if (name) seen.add(name.toLowerCase());
      return { ...t, color: name };
    })
    .filter((t) => t.color);
  const findTee = (col) => d.tees.find((t) => t.color.toLowerCase() === col.toLowerCase());

  // An untouched default tee that the card doesn't list gets dropped
  if (ocrTees.length) {
    d.tees = d.tees.filter((t) => {
      const drop =
        t.placeholder &&
        !(d.yardages[t.color] || []).some((y) => y > 0) &&
        !ocrTees.some((o) => o.color.toLowerCase() === t.color.toLowerCase());
      if (drop) delete d.yardages[t.color];
      return !drop;
    });
  }

  for (const o of ocrTees) {
    let t = findTee(o.color);
    if (!t) {
      t = { color: o.color, rating: "", slope: "", placeholder: false };
      d.tees.push(t);
      d.yardages[t.color] = new Array(n).fill(0);
    }
    // Placeholder defaults (72.0/113) count as blank
    for (const k of ["rating", "slope"]) {
      if (o[k] == null) continue;
      if (blank(t[k]) || t.placeholder) {
        t[k] = o[k];
        filled++;
      } else if (Number(t[k]) !== Number(o[k])) kept++;
    }
    t.placeholder = false;
    const yards = d.yardages[t.color];
    (o.yardages || []).forEach((y, i) => {
      if (i >= n || y == null || y <= 0) return;
      if (yards[i] > 0) {
        if (yards[i] !== y) kept++;
        return;
      }
      yards[i] = y;
      filled++;
    });
  }
  if (!d.tees.some((t) => t.color === d.activeTee)) d.activeTee = d.tees[0]?.color || "";

  _ceRestore = d;
  show("course-editor");

  const msg = filled
    ? `Filled ${filled} field${filled === 1 ? "" : "s"} from the scorecard.` +
      (kept ? ` Kept ${kept} value${kept === 1 ? "" : "s"} you'd already entered.` : "")
    : "Nothing new to fill — every field the scan could read is already filled in.";
  showAlert("Scan Complete", msg + " Review before saving.");
}

/* ================================================================
   THEME-AWARE ICONS
   Returns the correct icon path for the current color scheme.
   Pattern: /static/{name}-96.png (light) or /static/{name}-w-96.png (dark)
   ================================================================ */
function ico(name) {
  return `/static/${name}${DARK_MQ.matches ? "-w" : ""}-96.png${window.GALF_V ? `?v=${window.GALF_V}` : ""}`;
}

function updateTabIcons() {
  const t = (sel, name) => {
    const el = document.querySelector(sel);
    if (el) el.src = ico(name);
  };
  t('[data-tab="rounds"] .tab-icon img', "logbook");
  t('[data-tab="home"] .tab-icon img', "golfer");
  t('[data-tab="courses"] .tab-icon img', "golf-course");
}

DARK_MQ.addEventListener("change", () => {
  updateTabIcons();
  applyTheme(S.prefs.theme);
  if (_currentPage && RENDERERS[_currentPage]) RENDERERS[_currentPage]();
});

/* ================================================================
   MANUAL — full-page reader (HIG: large titles, inset grouped list,
   search, back-navigation, prev/next pagination, 17pt body)
   ================================================================ */
let _manualSections = null; // [{title, label, num, body, subs:[{level,text,id}]}]
let _manualIdx = null; // null = section list, number = open section
let _manualQuery = "";
let _manualJumpId = null; // heading id to scroll to after render

function _slug(t) {
  return String(t)
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

function _parseSections(raw) {
  raw = raw.replace(/^<h1>[\s\S]*?<\/h1>\s*/m, "");
  const chunks = raw.split(/^## /m).filter(Boolean);
  return chunks
    .map((chunk) => {
      const nl = chunk.indexOf("\n");
      const title = chunk.slice(0, nl).trim();
      const body = chunk.slice(nl + 1).trim();
      const m = title.match(/^(\d+)\.?\s*(.*)$/);
      const subs = [];
      for (const line of body.split("\n")) {
        const h = line.match(/^(#{3,4}) (.+)$/);
        if (h) {
          const text = h[2].replace(/^\d+(\.\d+)*\.?\s*/, "").trim();
          subs.push({ level: h[1].length, text, id: _slug(h[2]) });
        }
      }
      return { title, num: m ? m[1] : "", label: m ? m[2] : title, body, subs, slug: _slug(title) };
    })
    .filter((s) => s.title !== "Table of Contents");
}

// marked is only needed by the manual — load it on first open, not on page load.
// Pinned to the version the old unversioned CDN URL resolved to (15.0.12).
let _markedLoading = null;
function _loadMarked() {
  if (typeof marked !== "undefined") return Promise.resolve();
  if (!_markedLoading) {
    _markedLoading = new Promise<void>((resolve) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/marked@15.0.12/marked.min.js";
      s.onload = s.onerror = () => resolve(); // on error, _mdToHtml falls back to regex
      document.head.appendChild(s);
    });
  }
  return _markedLoading;
}

function _mdToHtml(md) {
  if (typeof marked !== "undefined") return marked.parse(md);
  return md
    .replace(/^#{4} (.+)$/gm, "<h4>$1</h4>")
    .replace(/^#{3} (.+)$/gm, "<h3>$1</h3>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/^---$/gm, "<hr>")
    .replace(/^- (.+)$/gm, "<li>$1</li>")
    .replace(/\n\n/g, "</p><p>");
}

async function _loadManual() {
  if (_manualSections) return true;
  try {
    const markedReady = _loadMarked(); // fetched in parallel with the manual text
    const res = await fetch("/api/manual");
    _manualSections = _parseSections(await res.text());
    await markedReady;
    return true;
  } catch (e) {
    return false;
  }
}

// Entry point (hero button, settings row, deep links)
function showManual(idx = null, jumpId = null) {
  _manualIdx = idx;
  _manualJumpId = jumpId;
  _manualQuery = "";
  show("manual");
}

function openManualSection(i, jumpId = null) {
  _manualIdx = i;
  _manualJumpId = jumpId;
  renderManual();
  _contentEl.scrollTop = 0;
}

function manualBack() {
  if (_manualIdx === null) {
    show("settings");
    return;
  }
  _manualIdx = null;
  renderManual();
  _contentEl.scrollTop = 0;
}

// Resolve an in-manual anchor ("#9-settings", "#simulator-auto-putts") to
// {idx, id}. Section slugs first, then any subsection heading.
function _manualResolveAnchor(hash) {
  const slug = hash.replace(/^#/, "");
  let i = _manualSections.findIndex((s) => s.slug === slug);
  if (i >= 0) return { idx: i, id: null };
  for (i = 0; i < _manualSections.length; i++) {
    if (_manualSections[i].subs.some((h) => h.id === slug)) return { idx: i, id: slug };
  }
  return null;
}

function manualSearch(q) {
  _manualQuery = q;
  const list = document.getElementById("manual-list");
  if (list) list.innerHTML = _manualListHtml();
}

function _manualListHtml() {
  const q = _manualQuery.trim().toLowerCase();
  if (!q) {
    return `<div class="manual-group"><div class="manual-card">${_manualSections
      .map(
        (s, i) => `
        <div class="manual-row" onclick="openManualSection(${i})" role="button" tabindex="0">
          <div class="manual-row-num">${s.num || "•"}</div>
          <div class="manual-row-text">
            <div class="manual-row-label">${esc(s.label)}</div>
            <div class="manual-row-sub">${esc(
              s.subs
                .filter((h) => h.level === 3)
                .slice(0, 3)
                .map((h) => h.text)
                .join(" · ") || "Overview",
            )}</div>
          </div>
          <span class="manual-chevron">›</span>
        </div>`,
      )
      .join("")}</div></div>`;
  }
  // Search: match section labels, subsection headings, and body text
  const hits = [];
  _manualSections.forEach((s, i) => {
    if (s.label.toLowerCase().includes(q)) hits.push({ i, id: null, title: s.label, crumb: `Section ${s.num}` });
    s.subs.forEach((h) => {
      if (h.text.toLowerCase().includes(q)) hits.push({ i, id: h.id, title: h.text, crumb: s.label });
    });
    if (!s.label.toLowerCase().includes(q)) {
      const at = s.body.toLowerCase().indexOf(q);
      if (at >= 0 && !hits.some((h) => h.i === i && h.id === null)) {
        const from = Math.max(0, at - 40);
        const snippet = s.body
          .slice(from, at + 60)
          .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // [text](#link) -> text
          .replace(/[#*`|>\n-]+/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        hits.push({ i, id: null, title: s.label, crumb: "…" + snippet + "…" });
      }
    }
  });
  if (!hits.length) return `<div class="manual-empty">No results for “${esc(_manualQuery)}”</div>`;
  return `<div class="manual-group"><div class="manual-card">${hits
    .slice(0, 30)
    .map(
      (h) => `
      <div class="manual-row" onclick="openManualSection(${h.i}${h.id ? `,'${h.id}'` : ""})" role="button" tabindex="0">
        <div class="manual-row-text">
          <div class="manual-row-label">${esc(h.title)}</div>
          <div class="manual-row-sub">${esc(h.crumb)}</div>
        </div>
        <span class="manual-chevron">›</span>
      </div>`,
    )
    .join("")}</div></div>`;
}

async function renderManual() {
  const v = document.getElementById("v-manual");
  if (!_manualSections) {
    v.innerHTML = `<div class="page-header" style="text-align:right"><div class="page-title">Manual</div></div><div class="hint">Loading…</div>`;
    const ok = await _loadManual();
    if (!ok) {
      v.innerHTML += `<div class="manual-empty" style="color:var(--red)">Could not load manual.</div>`;
      return;
    }
    if (_currentPage !== "manual") return;
  }

  // ---- List ----
  if (_manualIdx === null) {
    v.innerHTML = `
      <div class="manual-page">
        <div class="page-header" style="text-align:right"><div class="page-title">Manual</div></div>
        <div class="manual-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>
          <input type="search" placeholder="Search the manual" value="${esc(_manualQuery)}" oninput="manualSearch(this.value)" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="Search the manual">
        </div>
        <div id="manual-list">${_manualListHtml()}</div>
        <div class="manual-foot">Served live from MANUAL.md — always matches the version you're running.</div>
      </div>`;
    return;
  }

  // ---- Section detail ----
  const s = _manualSections[_manualIdx];
  const prev = _manualIdx > 0 ? _manualSections[_manualIdx - 1] : null;
  const next = _manualIdx < _manualSections.length - 1 ? _manualSections[_manualIdx + 1] : null;
  const chips = s.subs.filter((h) => h.level === 3);
  v.innerHTML = `
    <div class="manual-page">
      <div class="page-header" style="text-align:right">
        ${s.num ? `<div class="manual-eyebrow">Section ${s.num}</div>` : ""}
        <div class="page-title">${esc(s.label)}</div>
      </div>
      ${
        chips.length > 1
          ? `<div class="manual-chips" role="navigation" aria-label="On this page">${chips
              .map((h) => `<button class="manual-chip" onclick="manualJump('${h.id}')">${esc(h.text)}</button>`)
              .join("")}</div>`
          : ""
      }
      <article class="manual-detail" id="manual-body">${_mdToHtml(s.body)}</article>
      <div class="manual-pager">
        ${prev ? `<button class="manual-pager-btn" onclick="openManualSection(${_manualIdx - 1})"><span class="manual-pager-dir">‹ Previous</span><span class="manual-pager-title">${esc(prev.label)}</span></button>` : "<span></span>"}
        ${next ? `<button class="manual-pager-btn is-next" onclick="openManualSection(${_manualIdx + 1})"><span class="manual-pager-dir">Next ›</span><span class="manual-pager-title">${esc(next.label)}</span></button>` : "<span></span>"}
      </div>
    </div>`;

  const body = v.querySelector("#manual-body");
  // Stable heading ids for chips + cross-links
  body.querySelectorAll("h3,h4").forEach((h) => {
    h.id = _slug(h.textContent);
  });
  // Tables scroll sideways instead of breaking the page
  body.querySelectorAll("table").forEach((t) => {
    const w = document.createElement("div");
    w.className = "manual-table-wrap";
    t.parentNode.insertBefore(w, t);
    w.appendChild(t);
  });
  // In-manual links navigate inside the reader; external ones open a new tab
  body.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
    const href = a.getAttribute("href");
    if (href.startsWith("#")) {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const t = _manualResolveAnchor(href);
        if (!t) return;
        if (t.idx === _manualIdx) manualJump(t.id);
        else openManualSection(t.idx, t.id);
      });
    } else {
      a.target = "_blank";
      a.rel = "noopener";
    }
  });

  if (_manualJumpId) {
    const id = _manualJumpId;
    _manualJumpId = null;
    requestAnimationFrame(() => manualJump(id));
  }
}

function manualJump(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  document
    .querySelectorAll(".manual-chip")
    .forEach((c) => c.classList.toggle("active", c.textContent === el.textContent));
}

/* ================================================================
   SETTINGS — theme, OCR toggle, handicap rules, manual
   ================================================================ */
const THEMES = {
  green: { name: "Royal Green", sub: "Fairway green · classic", swatches: ["#1B6B3A", "#34C759", "#EEF2EB"] },
  burgundy: { name: "Burgundy", sub: "Deep red · slate ground", swatches: ["#8C282A", "#5A1E1A", "#5B6493"] },
};
const THEME_COLOR_META = {
  green: { light: "#EEF2EB", dark: "#1C1C1E" },
  burgundy: { light: "#E8EAF2", dark: "#1A1A1F" },
};

// Scan Card is offered only when the setting is on AND the server has an OCR engine
function ocrEnabled() {
  return S.prefs.ocr_enabled !== false;
}

function applyTheme(name) {
  const t = THEMES[name] ? name : "green";
  if (t === "green") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem("galf-theme", t);
  } catch (e) {}
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = THEME_COLOR_META[t][DARK_MQ.matches ? "dark" : "light"];
}

async function loadPrefs() {
  const p = await GET("/api/prefs");
  if (p && !p.error) S.prefs = { ...S.prefs, ...p };
  applyTheme(S.prefs.theme);
}

// Persist one setting. Server is the source of truth; theme is mirrored to
// localStorage by applyTheme so the next load paints correctly before the fetch.
async function savePref(key, value) {
  S.prefs[key] = value;
  if (key === "theme") applyTheme(value);
  if (key === "sim_in_handicap") clearStatsCache(); // handicap + eligible counts change
  const res = await PUT("/api/prefs", { [key]: value });
  if (res && res.error) showAlert("Save Failed", res.error);
}

// Scan LLM settings. Nothing is saved until Test Connection passes: the
// server stores url/model/key only on success. The key never comes back from
// the server; we only learn whether one is saved (ocr_llm_api_key_set).
let _llmClearKey = false; // user tapped Remove on the saved key (pending test)
let _llmStatus = null; // {ok, text} to show after a re-render

function llmFieldsChanged() {
  const st = document.getElementById("set-llm-status");
  if (st) {
    st.style.color = "var(--text2)";
    st.textContent = "Not saved — tap Test Connection to save.";
  }
}

function llmRemoveKey() {
  _llmClearKey = true;
  const k = document.getElementById("set-llm-key") as HTMLInputElement;
  if (k) {
    k.value = "";
    k.placeholder = "Will be removed on next successful test";
  }
  const b = document.getElementById("set-llm-key-rm");
  if (b) b.remove();
  llmFieldsChanged();
}

async function testLlm() {
  const btn = document.getElementById("set-llm-test") as HTMLButtonElement,
    st = document.getElementById("set-llm-status");
  if (!btn || !st) return;
  const body = {
    url: (document.getElementById("set-llm-url") as HTMLInputElement).value.trim(),
    model: (document.getElementById("set-llm-model") as HTMLInputElement).value.trim(),
    api_key: (document.getElementById("set-llm-key") as HTMLInputElement).value.trim(),
    clear_key: _llmClearKey,
  };
  if (!body.url || !body.model) {
    st.style.color = "var(--red)";
    st.textContent = "Enter both a Base URL and a model.";
    return;
  }
  btn.disabled = true;
  st.style.color = "var(--text2)";
  st.textContent = "Testing…";
  try {
    const r = await POST("/api/ocr/test", body);
    if (r && r.prefs) S.prefs = { ...S.prefs, ...r.prefs };
    if (r && r.ok) {
      _llmClearKey = false;
      _llmStatus = { ok: true, text: "Connected — settings saved. Scanning is ready." };
      renderSettings(); // clears the key field, refreshes saved-key state
      return;
    }
    st.style.color = "var(--red)";
    st.textContent = ((r && r.error) || "Test failed.") + " Nothing was saved.";
    if (r && r.models && r.models.length) st.textContent += ` Available models: ${r.models.join(", ")}`;
  } catch (e) {
    st.style.color = "var(--red)";
    st.textContent = "Test failed: could not reach Galf. Nothing was saved.";
  } finally {
    btn.disabled = false;
  }
}

function renderSettings() {
  const v = document.getElementById("v-settings");
  const p = S.prefs;
  const sw = (key, checked, disabled?) => `
    <label class="switch">
      <input type="checkbox" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} onchange="savePref('${key}',this.checked)">
      <span class="switch-track"></span>
    </label>`;
  const themeOpts = Object.entries(THEMES)
    .map(
      ([k, t]) => `
    <button class="theme-opt${p.theme === k ? " active" : ""}" onclick="savePref('theme','${k}');renderSettings()" aria-pressed="${p.theme === k}">
      <div class="theme-swatches">${t.swatches.map((c) => `<span class="theme-swatch" style="background:${c}"></span>`).join("")}</div>
      <div class="theme-opt-name">${t.name}</div>
      <div class="theme-opt-sub">${t.sub}</div>
    </button>`,
    )
    .join("");

  const llmStatus =
    _llmStatus ||
    (p.ocr_llm_ready
      ? { ok: true, text: "Connected and saved." }
      : { ok: false, text: "Not set up — enter a URL and model, then tap Test Connection." });
  _llmStatus = null;
  v.innerHTML = `
    <div class="page-header" style="text-align:right"><div class="page-title">Settings</div></div>

    <div class="settings-group">
      <div class="settings-group-title">Appearance</div>
      <div class="settings-card">
        <div class="theme-picker">${themeOpts}</div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Handicap</div>
      <div class="settings-card">
        <div class="settings-row">
          <div class="settings-row-text">
            <div class="settings-row-label">Count simulator rounds</div>
            <div class="settings-row-sub">Serious sim rounds feed your Handicap Index. Off = real rounds only.</div>
          </div>
          ${sw("sim_in_handicap", p.sim_in_handicap === true)}
        </div>
        <div class="settings-row">
          <div class="settings-row-text">
            <div class="settings-row-label">Show hole handicaps</div>
            <div class="settings-row-sub">HCP (stroke index) row on scorecards.</div>
          </div>
          ${sw("show_hole_hcp", p.show_hole_hcp !== false)}
        </div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Home Club</div>
      <div class="settings-card">
        <div class="settings-row">
          <div class="settings-row-text">
            <div class="settings-row-label" id="set-home-club">${p.home_club ? "★ " + esc(p.home_club) : "Not set"}</div>
            <div class="settings-row-sub">Set it from any course page. Home courses are pinned first when you log a round.</div>
          </div>
          ${p.home_club ? `<button class="btn" id="set-home-clear" style="width:auto;padding:6px 12px;font-size:12px" onclick="setHomeClub('');document.getElementById('set-home-club').textContent='Not set';this.remove()">Clear</button>` : ""}
        </div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Courses</div>
      <div class="settings-card">
        <div class="settings-row">
          <div class="settings-row-text">
            <div class="settings-row-label">Scorecard scanning</div>
            <div class="settings-row-sub">Shows the Scan Card button when adding a course.</div>
          </div>
          ${sw("ocr_enabled", p.ocr_enabled !== false)}
        </div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Scan LLM</div>
      <div class="settings-card">
        <div class="settings-row" style="display:block">
          <div class="form-group">
            <div class="form-label">Base URL</div>
            <input class="form-input" id="set-llm-url" type="url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false"
              value="${esc(p.ocr_llm_url || "")}" placeholder="http://host:port/v1" oninput="llmFieldsChanged()">
          </div>
          <div class="form-group">
            <div class="form-label">Model</div>
            <input class="form-input" id="set-llm-model" autocapitalize="off" autocorrect="off" spellcheck="false"
              value="${esc(p.ocr_llm_model || "")}" placeholder="Vision model name" oninput="llmFieldsChanged()">
          </div>
          <div class="form-group" style="margin-bottom:6px">
            <div class="form-label">API Key <span style="font-weight:400;color:var(--text2)">(optional)</span></div>
            <div style="display:flex;gap:8px">
              <input class="form-input" id="set-llm-key" type="password" autocomplete="off" style="flex:1"
                placeholder="${p.ocr_llm_api_key_set ? "•••••••• saved — type to replace" : "None"}" oninput="llmFieldsChanged()">
              ${p.ocr_llm_api_key_set ? `<button class="btn" id="set-llm-key-rm" style="width:auto;padding:6px 12px;background:var(--bg)" onclick="llmRemoveKey()">Remove</button>` : ""}
            </div>
          </div>
          <div class="settings-row-sub" style="margin-bottom:10px">Settings are saved only when Test Connection succeeds. The key is stored on the server and never shown again.</div>
          <div style="display:flex;gap:8px;align-items:center">
            <button class="btn btn-primary" style="width:auto;padding:8px 14px" id="set-llm-test" onclick="testLlm()">Test Connection</button>
            <div id="set-llm-status" class="settings-row-sub" style="margin:0;flex:1;color:${llmStatus.ok ? "var(--green)" : "var(--text2)"}" aria-live="polite">${esc(llmStatus.text)}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Help</div>
      <div class="settings-card">
        <div class="settings-row is-link" onclick="showManual()" role="button" tabindex="0">
          <div class="settings-row-text">
            <div class="settings-row-label">Manual</div>
            <div class="settings-row-sub">Every screen, explained.</div>
          </div>
          <span class="settings-chevron">›</span>
        </div>
      </div>
    </div>
    <div class="settings-version">Galf</div>
  `;
}

async function init() {
  _contentEl = document.getElementById("content");
  _tabbarEl = document.getElementById("tabbar");
  // Clubs load in parallel with home; readers (startLog, renderStats) await _clubsReady
  _clubsReady = GET("/api/clubs").then((c) => {
    if (Array.isArray(c)) S.clubs = c;
  });
  await loadPrefs();
  updateTabIcons();
  history.replaceState({ page: "home" }, "", "");
  nav("home");
}
init();
