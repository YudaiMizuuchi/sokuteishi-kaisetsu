import { createLocalStore, createStore } from "./store.js";
import { SUPABASE } from "./config.js";
import { gradeAnswer, makeAttempt, pruneIds, overflowIds, splitInvalidated, INVALIDATED, statsByQuestion, matches, orderQuestions, summarize, selectReview, selectDrill, drillStats, makeDrillAttempt, drillExpected, withTableDrill, aggregate, aggregateDrill, weakChapters, subjectOfId, SESSION_SIZE, MIN_SOLVED_FOR_WEAK, MIN_SOLVED_FOR_WEAK_DRILL, RANK_ORDER } from "./logic.js";
import { esc, withBase, renderQuestion, renderResult, renderDrill, renderDrillResult, isMulti } from "./render.js";

const cfg = window.PRACTICE_CONFIG;
const $ = (s) => document.querySelector(s);
const store = createStore(createLocalStore());
let authClient = null, authUser = null;
const cache = {};
let meta = null;
let attempts = [];
let queue = [], pos = 0, results = [], checked = false;
const state = { tab: "exam", view: "exam", subjects: new Set(), exam: "", chapter: "", ranks: new Set(), scope: "all", order: "new" };
let invalidCount = 0, invalidNote = "";   // 差し替えた回の記録を外したときの案内（このページを開いている間だけ出す）
let runMode = "exam";   // いま解いている回の種類（記録の mode）

// ---- この端末に覚えておくもの（解答の記録とは別）：前回の条件と、解きかけの位置。使えない端末では、覚えないだけ。
const UI_KEY = "sokuteishi.practice.ui.v1", RUN_KEY = "sokuteishi.practice.run.v1";
const RUN_KEEP_DAYS = 14;   // 解きかけを覚えておく日数
const MISS_SHOWN = 20;      // おわりの画面に並べる、間違えた問題の数の上限
const mem = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 覚えられなくても、演習は続ける */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* 同上 */ } },
};
const keyOf = (e) => (e.item ? `${e.q.id}#${e.item.n}` : e.id);   // 出題の並びの1件（五肢択一は問題、一問一答は {q, item}）
const TAB_NAME = { exam: "五肢択一", review: "復習", drill: "一問一答" };

async function getJson(path, bust) {
  const url = withBase(cfg.base, path) + (bust ? `?v=${encodeURIComponent(bust)}` : "");
  const r = await fetch(url, bust ? undefined : { cache: "no-store" });
  if (!r.ok) throw new Error(`${path} を読み込めませんでした（${r.status}）`);
  return r.json();
}
const loadSubject = (id) => (cache[id] ||= getJson(`/data/${id}.json`, meta.generated).then(withTableDrill).catch((e) => { delete cache[id]; throw e; }));

// ---- 絞り込みの部品
function buildFilters() {
  $("#p-subjects").innerHTML = ["共通", "選択"].map((kind) => `<div class="sub-kind">${kind === "共通" ? "共通科目" : "選択科目"}</div><div class="chips">${
    meta.subjects.filter((s) => s.kind === kind).map((s) => `<label class="chip"><input type="checkbox" name="subject" value="${s.id}"><span>${esc(s.name)}</span></label>`).join("")}</div>`).join("");
  $("#f-exam").innerHTML = `<option value="">すべての年度・回</option>` + meta.exams.map((e) => `<option value="${e.key}">${esc(e.label)}（${esc(e.held)}）</option>`).join("");
  $("#p-ranks").innerHTML = [["S", "得点必須S"], ["A", "得点必須A"], ["B", "何とか得点B"], ["C", "余裕があれば得点C"], ["D", "失点やむなしD"]]
    .map(([r, l]) => `<label class="chip"><input type="checkbox" name="rank" value="${r}"><span>${l}</span></label>`).join("");
  fillChapters();
}
function fillChapters() {
  const subs = meta.subjects.filter((s) => !state.subjects.size || state.subjects.has(s.id));
  $("#f-chapter").innerHTML = `<option value="">すべての章</option>` + subs.map((s) => {
    const cs = meta.chapters.filter((c) => c.subject === s.id);
    return cs.length ? `<optgroup label="${esc(s.name)}">${cs.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  if (![...$("#f-chapter").options].some((o) => o.value === state.chapter)) state.chapter = "";
  $("#f-chapter").value = state.chapter;
}

// ---- URL のハッシュに条件を残す（共有・ブックマーク用）
function writeHash() {
  const p = new URLSearchParams();
  if (state.tab !== "exam") p.set("tab", state.tab);
  if (state.tab === "stats" && state.view === "drill") p.set("view", "drill");
  if (state.subjects.size) p.set("subject", [...state.subjects].join(","));
  if (state.exam) p.set("exam", state.exam);
  if (state.chapter) p.set("chapter", state.chapter);
  if (state.ranks.size) p.set("rank", [...state.ranks].join(","));
  if (state.scope !== "all") p.set("scope", state.scope);
  if (state.order !== "new") p.set("order", state.order);
  history.replaceState(null, "", p.toString() ? "#" + p : location.pathname);
  saveUi();
}
function saveUi() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get("tab") === "stats") { p.delete("tab"); p.delete("view"); }   // 次に開いたとき、成績からは始めない
  mem.set(UI_KEY, { hash: p.toString(), size: $("#f-size").value, incC: $("#f-incC").checked, incD: $("#f-incD").checked });
}
function restoreUi() {
  const u = mem.get(UI_KEY);
  if (!u || typeof u !== "object") return;
  if (["5", "10", "20"].includes(u.size)) $("#f-size").value = u.size;
  if (typeof u.incC === "boolean") $("#f-incC").checked = u.incC;
  if (typeof u.incD === "boolean") $("#f-incD").checked = u.incD;
  if (!location.hash && typeof u.hash === "string" && u.hash) history.replaceState(null, "", "#" + u.hash);
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const split = (k) => (p.get(k) || "").split(",").filter(Boolean);
  const ids = meta.subjects.map((s) => s.id);
  state.tab = ["review", "drill", "stats"].includes(p.get("tab")) ? p.get("tab") : "exam";
  state.view = p.get("view") === "drill" ? "drill" : "exam";
  state.subjects = new Set(split("subject").filter((s) => ids.includes(s)));
  state.ranks = new Set(split("rank").filter((r) => meta.ranks.includes(r)));
  state.exam = meta.exams.some((e) => e.key === p.get("exam")) ? p.get("exam") : "";
  state.chapter = p.get("chapter") || "";
  state.scope = ["unsolved", "wrong"].includes(p.get("scope")) ? p.get("scope") : "all";
  state.order = ["old", "random"].includes(p.get("order")) ? p.get("order") : "new";
  document.querySelectorAll('input[name="subject"]').forEach((i) => (i.checked = state.subjects.has(i.value)));
  document.querySelectorAll('input[name="rank"]').forEach((i) => (i.checked = state.ranks.has(i.value)));
  $("#f-exam").value = state.exam;
  fillChapters();
  $("#f-scope").value = state.scope;
  $("#f-order").value = state.order;
  applyTab();
}

// ---- タブ（五肢択一／復習／一問一答／成績）
function applyTab() {
  document.querySelectorAll(".ptabs [role=tab]").forEach((b) => {
    const on = b.dataset.tab === state.tab;
    b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll("[data-for]").forEach((el) => { el.hidden = !el.dataset.for.split(" ").includes(state.tab); });
  $("#p-filters").hidden = state.tab === "stats";
  $("#p-layout").classList.toggle("nofilter", state.tab === "stats");
  $("#p-start").textContent = { review: "復習を始める", drill: "一問一答を始める" }[state.tab] || "この条件で始める";
  queue = []; say(""); startMsg(""); setRunning(false);
  $("#p-resume-slot").innerHTML = resumeHtml(); wireResume();   // 解きかけの知らせは、タブの上に出す（スマートフォンの幅でも、開いてすぐ見える）
  if (state.tab === "stats") renderStats();
  else {
    $("#p-stage").innerHTML = `<div class="empty">${{
      review: "条件の欄で科目などを選んで、「復習を始める」を押してください。間違えた問題・日がたった問題・まだ解いていない問題から、自動で選びます。",
      drill: "条件の欄で科目などを選んで、「一問一答を始める」を押してください。選択肢を1つずつ出します。「正しい」か「誤り」かを答えてください。",
    }[state.tab] || "条件の欄で科目などを選んで、「この条件で始める」を押してください。"}</div>`;
  }
}

// ---- 解いている間は、スマートフォンの幅では、条件の欄をたたむ（問題までの距離を短くする）。「条件を変える」で開く。
function setRunning(on) {
  const lay = $("#p-layout");
  lay.classList.toggle("prun", on);
  lay.classList.remove("pshowf");
  if (on) $("#p-resume-slot").innerHTML = "";
  const b = $("#p-cond"); if (b) { b.hidden = !on; b.setAttribute("aria-expanded", "false"); b.textContent = "条件を変える"; }
}
function toggleFilters() {
  const open = $("#p-layout").classList.toggle("pshowf");
  const b = $("#p-cond"); b.setAttribute("aria-expanded", String(open)); b.textContent = open ? "条件の欄を閉じる" : "条件を変える";
  if (open) $("#p-filters").scrollIntoView({ block: "start", behavior: "smooth" });
}
/** 始められないときの知らせ。スマートフォンの幅では、ボタンと問題の欄が離れているので、ボタンのすぐ下にも出す。 */
function startMsg(text) { const el = $("#p-start-msg"); if (el) el.textContent = text; }
function needSubject() {
  if (state.subjects.size) { startMsg(""); return false; }
  say(`<span class="warn">科目を1つ以上、選んでください。</span>`); startMsg("科目を1つ以上、選んでください。");
  if ($("#p-layout").classList.contains("prun") && !$("#p-layout").classList.contains("pshowf")) toggleFilters();   // たたんであれば、開く
  return true;
}

// ---- 解きかけ（途中でページを閉じても、続きから解ける）
function saveRun() {
  if (!queue.length) return;
  const at = checked ? pos + 1 : pos;   // 答え合わせまで済んだ問題は、済んだものとして数える
  if (at >= queue.length) { mem.del(RUN_KEY); return; }
  mem.set(RUN_KEY, { mode: runMode, keys: queue.map(keyOf), pos: at, results: results.map((r) => ({ id: r.id, ok: r.ok })), at: Date.now() });
}
function savedRun() {
  const r = mem.get(RUN_KEY);
  if (!r || !Array.isArray(r.keys) || !TAB_NAME[r.mode] || !(r.pos >= 0) || r.pos >= r.keys.length) return null;
  if (!(Date.now() - r.at < RUN_KEEP_DAYS * 86400000)) { mem.del(RUN_KEY); return null; }
  return r;
}
function resumeHtml() {
  const r = savedRun();
  if (!r) return "";
  const subs = [...new Set(r.keys.map((k) => subjectOfId(k.split("#")[0])))].map((id) => meta.subjects.find((s) => s.id === id)?.name).filter(Boolean);
  return `<div class="presume" id="p-resume"><p><strong>前回の続きがあります。</strong>${TAB_NAME[r.mode]}（${esc(subs.join("・"))}）の ${r.keys.length} 問のうち、${r.pos} 問まで済んでいます。</p>
    <p class="pactions"><button type="button" class="reveal-like" id="p-resume-go">続きから解く</button><button type="button" class="reset" id="p-resume-drop">続きを消す</button></p></div>`;
}
function wireResume() {
  $("#p-resume-go")?.addEventListener("click", resumeRun);
  $("#p-resume-drop")?.addEventListener("click", () => { mem.del(RUN_KEY); $("#p-resume")?.remove(); });
}
async function resumeRun() {
  const r = savedRun();
  if (!r) { $("#p-resume")?.remove(); return; }
  const btn = $("#p-resume-go"); if (btn) btn.disabled = true;
  say("読み込み中…");
  let items;
  try {
    const ids = [...new Set(r.keys.map((k) => subjectOfId(k.split("#")[0])))].filter((id) => meta.subjects.some((s) => s.id === id));
    items = (await Promise.all(ids.map(loadSubject))).flat();
  } catch (e) { say(`<span class="warn">${esc(e.message)}。ページを再読み込みしてください。</span>`); if (btn) btn.disabled = false; return; }
  const byId = new Map(items.map((q) => [q.id, q]));
  // 問題が差し替わって、なくなったものは、飛ばす（済んだ数は、その分だけ詰める）
  const list = []; let done = 0;
  r.keys.forEach((k, i) => {
    const [id, n] = k.split("#"); const q = byId.get(id);
    const e = !q ? null : r.mode !== "drill" ? q : (() => { const item = q.drill?.items.find((it) => String(it.n) === n); return item ? { q, item } : null; })();
    if (e) { list.push(e); if (i < r.pos) done += 1; }
  });
  if (done >= list.length) { mem.del(RUN_KEY); applyTab(); return; }
  if (state.tab !== r.mode) { state.tab = r.mode; writeHash(); applyTab(); }
  const have = new Set(list.map(keyOf));
  runMode = r.mode; queue = list; pos = done; results = (r.results || []).filter((x) => have.has(x.id));
  setRunning(true);
  say(`続きから解きます。${score()}`);
  runMode === "drill" ? showDrill() : show();
}
/** 並びを指定して、解き始める（間違えた問題の解き直し） */
function startWith(list) {
  queue = list; pos = 0; results = [];
  setRunning(true);
  say(`間違えた <strong>${queue.length}</strong> 問を、もう一度解きます。`);
  runMode === "drill" ? showDrill() : show();
}
const score = () => {
  const g = results.filter((r) => r.ok !== null);
  return g.length ? `ここまで ${g.length} 問のうち、<strong>${g.filter((r) => r.ok).length}</strong> 問正解。` : "";
};
function setTab(tab) { state.tab = tab; writeHash(); applyTab(); }

// ---- 差し替えのあった回の、以前の記録を外す（集計・復習に入れない。保存先からも消す）
async function dropInvalidated(list) {
  const { keep, drop } = splitInvalidated(list);
  if (!drop.length) return list;
  invalidCount += drop.length;
  invalidNote = `問題を差し替えた回（${INVALIDATED.map((r) => r.label).join("、")}）の、以前の記録 ${invalidCount} 件を、成績と復習から外しました。`;
  try { await store.remove(drop.map((a) => a.id)); } catch { /* 消せなくても、集計からは外れている。次に開いたときに、また試す */ }
  return keep;
}

// ---- 読み込んだ記録の後始末：差し替え前の記録を外し、同じ問題（選択肢）の記録を、最新10件までに間引く
async function tidy(list) {
  let out = await dropInvalidated(list);
  const extra = overflowIds(out);
  if (extra.length) {
    const gone = new Set(extra);
    out = out.filter((a) => !gone.has(a.id));
    try { await store.remove(extra); } catch { /* 消せなくても、演習は続ける。次に開いたときに、また試す */ }
  }
  return out;
}

// ---- 出題
const say = (html) => { $("#p-status").innerHTML = html; };

async function begin() { saveUi(); return state.tab === "review" ? startReview() : state.tab === "drill" ? startDrill() : start(); }

async function start() {
  runMode = "exam";
  if (needSubject()) return;
  say("読み込み中…");
  $("#p-start").disabled = true;
  let items;
  try {
    items = (await Promise.all([...state.subjects].map(loadSubject))).flat();
  } catch (e) {
    say(`<span class="warn">${esc(e.message)}。ページを再読み込みしてください。</span>`);
    $("#p-start").disabled = false;
    return;
  }
  $("#p-start").disabled = false;
  const stats = statsByQuestion(attempts);
  const subjectOrder = meta.subjects.map((s) => s.id);
  queue = orderQuestions(items.filter((q) => matches(q, state, stats)), state.order, subjectOrder);
  pos = 0; results = [];
  if (!queue.length) {
    $("#p-stage").innerHTML = `<div class="empty">条件に合う問題がありません。条件をゆるめてください。</div>`;
    say(""); startMsg("条件に合う問題がありません。条件をゆるめてください。");
    return;
  }
  say(`<strong>${queue.length}</strong> 問から始めます。`);
  setRunning(true);
  show();
}

// ---- 復習：間違えた問題・日がたった問題・まだ解いていない問題を、自動で選ぶ
async function startReview() {
  runMode = "review";
  if (needSubject()) return;
  say("読み込み中…");
  $("#p-start").disabled = true;
  let items;
  try { items = (await Promise.all([...state.subjects].map(loadSubject))).flat(); }
  catch (e) { say(`<span class="warn">${esc(e.message)}。ページを再読み込みしてください。</span>`); $("#p-start").disabled = false; return; }
  $("#p-start").disabled = false;
  const stats = statsByQuestion(attempts);
  const filter = { ...state, scope: "all" };
  const { picked, counts } = selectReview(items.filter((q) => matches(q, filter, stats)), stats, {
    size: Number($("#f-size").value) || SESSION_SIZE, includeC: $("#f-incC").checked, includeD: $("#f-incD").checked,
  });
  queue = picked; pos = 0; results = [];
  const summary = `復習の対象：<b>${counts.wrong}</b> 問（直近で間違えた）・<b>${counts.due}</b> 問（日がたった）・<b>${counts.unsolved}</b> 問（まだ解いていない）`;
  if (!queue.length) {
    $("#p-stage").innerHTML = `<div class="empty">いま復習する問題はありません。<br>間違えた問題も、日がたった問題も、まだ解いていない問題（設定に合うもの）もありません。条件をゆるめるか、日をおいて、また開いてください。</div>`;
    say(summary); startMsg("いま復習する問題はありません。条件をゆるめてください。");
    return;
  }
  say(`${summary}。このうち <strong>${queue.length}</strong> 問を出します。`);
  setRunning(true);
  show();
}

// ---- 成績（解いたことのある科目だけ読み込む）
const pct = (x) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const bar = (x) => `<span class="pbar" aria-hidden="true"><i style="width:${Math.round((x || 0) * 100)}%"></i></span>${pct(x)}`;

async function renderStats() {
  const stage = $("#p-stage");
  const drill = state.view === "drill";
  const isDrill = (a) => a.mode === "drill" && a.choice_n != null;
  const mine = attempts.filter((a) => (drill ? isDrill(a) : a.choice_n == null && a.mode !== "drill"));
  const hasOther = attempts.some((a) => (drill ? a.choice_n == null && a.mode !== "drill" : isDrill(a)));
  // 切り替え（五肢択一／一問一答）
  const toggle = `<div class="pview" role="group" aria-label="成績の種類">
    <button type="button" data-view="exam" aria-pressed="${!drill}">五肢択一</button><button type="button" data-view="drill" aria-pressed="${drill}">一問一答</button></div>`;
  const wire = () => stage.querySelectorAll(".pview [data-view]").forEach((b) => b.addEventListener("click", () => {
    if (state.view === b.dataset.view) return;
    state.view = b.dataset.view; writeHash(); renderStats();
  }));
  const unit = drill ? "肢" : "問", what = drill ? "選択肢" : "問題";
  const ids = [...new Set(mine.map((a) => subjectOfId(a.question_id)))].filter((id) => meta.subjects.some((s) => s.id === id));
  if (!ids.length) {
    stage.innerHTML = `<div class="pstats">${toggle}<div class="empty">${drill
      ? "まだ、一問一答の記録がありません。「一問一答」のタブで解くと、ここに科目別・区分別・章別の成績が出ます。"
      : "まだ、五肢択一の記録がありません。「五肢択一」「復習」のタブで問題を解くと、ここに科目別・区分別・章別の成績が出ます。"}${hasOther ? `<br>（${drill ? "五肢択一" : "一問一答"}の記録はあります。上のボタンで切り替えられます。）` : ""}</div></div>`;
    wire(); return;
  }
  stage.innerHTML = `<div class="pstats">${toggle}<div class="empty">成績を集計しています…</div></div>`;
  let items;
  try { items = (await Promise.all(ids.map(loadSubject))).flat(); }
  catch (e) { stage.innerHTML = `<div class="pstats">${toggle}<div class="empty">${esc(e.message)}。ページを再読み込みしてください。</div></div>`; wire(); return; }
  if (state.tab !== "stats" || (state.view === "drill") !== drill) return;   // 読み込み中に、別の表示へ移っていた
  const ag = drill ? aggregateDrill(items, drillStats(attempts)) : aggregate(items, statsByQuestion(attempts));
  const subjName = (id) => meta.subjects.find((s) => s.id === id)?.name || id;
  const chapterOf = (id) => meta.chapters.find((c) => c.id === id);
  const tot = ag.bySubject.reduce((t, g) => ({ solved: t.solved + g.solved, total: t.total + g.total, n: t.n + g.n, correct: t.correct + g.correct }), { solved: 0, total: 0, n: 0, correct: 0 });
  const rankName = (r) => ({ S: "得点必須S", A: "得点必須A", B: "何とか得点B", C: "余裕があれば得点C", D: "失点やむなしD", "-": "区分なし" }[r] || r);
  const row = (name, g) => `<tr><th scope="row">${name}</th><td class="num">${g.solved} / ${g.total}</td><td class="num">${bar(g.acc)}</td><td class="num">${pct(g.latestAcc)}</td></tr>`;
  const head = (first) => `<thead><tr><th scope="col">${first}</th><th scope="col" class="num">解いた${what} / 全${what}</th><th scope="col" class="num">通算の正答率</th><th scope="col" class="num">直近の正解率</th></tr></thead>`;
  const minWeak = drill ? MIN_SOLVED_FOR_WEAK_DRILL : MIN_SOLVED_FOR_WEAK;
  const weak = weakChapters(ag.byChapter, { min: minWeak });
  const weakHtml = weak.length ? `<ol class="pweak">${weak.map((g) => {
    const c = chapterOf(g.key) || { label: g.key, subject: "", bookUrl: null };
    const book = c.bookUrl ? `<a href="${withBase(cfg.base, c.bookUrl)}" target="_blank" rel="noopener">参考書の章を開く<span class="ext" aria-label="（新しいタブで開きます）">↗</span></a>`
      : `<a href="${withBase(cfg.base, `/chapter/${g.key}/`)}" target="_blank" rel="noopener">この章の問題一覧を開く<span class="ext" aria-label="（新しいタブで開きます）">↗</span></a>`;
    const go = `<a href="#tab=${drill ? "drill" : "exam"}&subject=${encodeURIComponent(c.subject)}&chapter=${encodeURIComponent(g.key)}">${drill ? "この章を一問一答で解く" : "この章を五肢択一で解く"}</a>`;
    return `<li><strong>${esc(c.label)}</strong>　通算の正答率 ${bar(g.acc)}（${g.solved} ${unit}・延べ ${g.n} 回）<div class="links">${book}${go}</div></li>`;
  }).join("")}</ol>` : `<p class="hint">まだ、判定できる章がありません（1つの章で、${minWeak} ${unit}以上解くと、出ます）。</p>`;
  const ranks = RANK_ORDER.concat(["-"]).map((r) => ag.byRank.find((g) => g.key === r)).filter(Boolean);
  stage.innerHTML = `<div class="pstats">
    ${toggle}
    <p class="hint">${store.signedIn ? "ログイン中の記録（クラウド）" : "この端末の記録"}から集計しています。${drill
      ? "一問一答の記録です（選択肢1つを、1問と数えます。表の「組合せ」の問は、1行を1問と数えます。穴埋め・計算の問題と、正しい組合せを選ぶ問題は、一問一答の対象外です）。"
      : "五肢択一の記録です（「五肢択一」と「復習」のタブで解いた分）。"}解いたことのある科目だけが対象です。章は、問題の決め手の章（先頭の章）に数えます。</p>
    <h2>全体</h2>
    <p>解いた${what} <strong>${tot.solved}</strong> / ${tot.total} ${unit}　通算の正答率 <strong>${pct(tot.n ? tot.correct / tot.n : null)}</strong>（延べ ${tot.n} 回）</p>
    <h2>科目別</h2>
    <table><caption>科目ごとの解いた数と正答率</caption>${head("科目")}<tbody>${ag.bySubject.map((g) => row(esc(subjName(g.key)), g)).join("")}</tbody></table>
    <h2>区分別</h2>
    <table><caption>区分ごとの解いた数と正答率（区分は、過去の出題頻度から決めた学習の優先度）</caption>${head("区分")}<tbody>${ranks.map((g) => row(rankName(g.key), g)).join("")}</tbody></table>
    <h2>弱い章（正答率の低い順）</h2>
    ${weakHtml}
    <p class="hint">通算の正答率＝これまでの全解答のうち、正解の割合。直近の正解率＝${what}ごとの最新の解答だけで見た、正解の割合。同じ${what}の記録は、最新の10件までを残します。</p>
  </div>`;
  wire();
  say("");
}

// ---- 一問一答：選択肢を1つずつ「正しい／誤り」で判定する
async function startDrill() {
  runMode = "drill";
  if (needSubject()) return;
  say("読み込み中…");
  $("#p-start").disabled = true;
  let items;
  try { items = (await Promise.all([...state.subjects].map(loadSubject))).flat(); }
  catch (e) { say(`<span class="warn">${esc(e.message)}。ページを再読み込みしてください。</span>`); $("#p-start").disabled = false; return; }
  $("#p-start").disabled = false;
  const qstats = statsByQuestion(attempts);
  const filter = { ...state, scope: "all" };
  const { picked, counts } = selectDrill(items.filter((q) => matches(q, filter, qstats)), drillStats(attempts), {
    size: Number($("#f-size").value) || SESSION_SIZE, includeC: $("#f-incC").checked, includeD: $("#f-incD").checked,
  });
  queue = picked; pos = 0; results = [];
  const summary = `一問一答の対象：<b>${counts.wrong}</b> 肢（直近で間違えた）・<b>${counts.due}</b> 肢（日がたった）・<b>${counts.unsolved}</b> 肢（まだ解いていない）`;
  if (!queue.length) {
    $("#p-stage").innerHTML = `<div class="empty">いま出せる選択肢がありません。条件をゆるめるか、日をおいて、また開いてください。<br>（穴埋め・計算の問題と、正しい組合せを選ぶ問題は、一問一答の対象外です。）</div>`;
    say(summary); startMsg("いま出せる選択肢がありません。条件をゆるめてください。");
    return;
  }
  say(`${summary}。このうち <strong>${queue.length}</strong> 問を出します（同じ論点は、1回に1問まで）。`);
  setRunning(true);
  showDrill();
}

function showDrill() {
  const { q, item } = queue[pos];
  checked = false;
  $("#p-stage").innerHTML = renderDrill(q, item, { base: cfg.base, index: pos + 1, total: queue.length });
  document.querySelectorAll("#p-stage [data-judge]").forEach((b) => b.addEventListener("click", () => answerDrill(b.dataset.judge === "true")));
  addQuit(); saveRun();
  $("#p-stage").scrollIntoView({ block: "start", behavior: "smooth" });
}

async function answerDrill(judged) {
  if (checked) return;
  checked = true;
  const { q, item } = queue[pos];
  const expected = drillExpected(q, item);   // ふつうの問は truth、語句だけの問は isAnswer
  const ok = judged === expected;
  document.querySelectorAll("#p-stage [data-judge]").forEach((b) => {
    b.disabled = true;
    const right = (b.dataset.judge === "true") === expected;
    if (right) { b.classList.add("pj-right"); b.insertAdjacentHTML("beforeend", " ✓ こちらが正解"); }
    else if ((b.dataset.judge === "true") === judged) { b.classList.add("pj-wrong"); b.insertAdjacentHTML("beforeend", " ✗ あなたの答え"); }
  });
  const last = pos + 1 >= queue.length;
  $("#p-result").innerHTML = renderDrillResult(q, item, { base: cfg.base, ok, judged, expected })
    + `<div class="pactions"><button type="button" class="reveal-like" id="p-next">${last ? "結果を見る" : "次の問題へ"}</button><span class="hint" id="p-hint"></span></div>`;
  $("#p-next").addEventListener("click", next);
  results.push({ id: `${q.id}#${item.n}`, ok });
  say(score()); saveRun();
  await record(makeDrillAttempt(q, item, judged));
  const v = $("#p-result").querySelector(".pverdict"); v?.setAttribute("tabindex", "-1"); v?.focus({ preventScroll: false });
}

function show() {
  const q = queue[pos];
  checked = false;
  $("#p-stage").innerHTML = renderQuestion(q, { base: cfg.base, index: pos + 1, total: queue.length });
  const chk = $("#p-check");
  const onChange = () => {
    const any = document.querySelector('#p-stage input[name="choice"]:checked');
    chk.disabled = !any;
    $("#p-hint").textContent = any ? "" : "選択肢を選んでください（数字キーでも選べます）";
  };
  document.querySelectorAll('#p-stage input[name="choice"]').forEach((i) => i.addEventListener("change", onChange));
  chk.addEventListener("click", check);
  if (!q.stemHtml) { // 問題文が載せられない問題は、採点せず、次へ進める
    chk.textContent = "次の問題へ"; chk.disabled = false; chk.onclick = next; $("#p-hint").textContent = "";
  }
  addQuit(); saveRun();
  $("#p-stage").scrollIntoView({ block: "start", behavior: "smooth" });
}

async function check() {
  if (checked) return next();
  const q = queue[pos];
  const sel = [...document.querySelectorAll('#p-stage input[name="choice"]:checked')].map((i) => i.value);
  if (!sel.length) return;
  checked = true;
  const ok = gradeAnswer(q, sel);
  document.querySelectorAll('#p-stage input[name="choice"]').forEach((i) => (i.disabled = true));
  const ans = q.answer[0] === "all" ? [] : q.answer.map(String);
  document.querySelectorAll("#p-stage [data-n]").forEach((el) => {
    const n = el.dataset.n, picked = sel.includes(n), right = ans.includes(n);
    if (right) { el.classList.add("p-correct"); el.querySelector("label")?.insertAdjacentHTML("beforeend", `<span class="p-mark">✓ 正答</span>`); }
    else if (picked) { el.classList.add("p-wrong"); el.querySelector("label")?.insertAdjacentHTML("beforeend", `<span class="p-mark">✗ あなたの選択</span>`); }
  });
  const last = pos + 1 >= queue.length;
  // 解説が長いと、「次の問題へ」まで戻るのが遠いので、解説の下にも、同じボタンを出す
  $("#p-result").innerHTML = renderResult(q, { base: cfg.base, ok })
    + `<div class="pactions"><button type="button" class="reveal-like" id="p-next2">${last ? "結果を見る" : "次の問題へ"}</button></div>`;
  $("#p-next2").addEventListener("click", next);
  results.push({ id: q.id, ok });
  say(score()); saveRun();
  $("#p-check").textContent = last ? "結果を見る" : "次の問題へ";
  $("#p-hint").textContent = "";
  if (ok !== null) {
    await record(makeAttempt(q, sel, ok, new Date(), undefined, runMode));
  }
  $("#p-result").querySelector(".pverdict")?.setAttribute("tabindex", "-1");
  $("#p-result").querySelector(".pverdict")?.focus({ preventScroll: false });
}

/** 解答を記録し、同じ問題（選択肢）の古い記録を間引く。結果は、ボタンの横に出す。 */
async function record(a) {
  const hint = (t) => { const h = $("#p-hint"); if (h) h.textContent = t; };
  try {
    const where = await store.add(a);
    if (where === "full") { hint("クラウドに保存できる記録の上限に達しているため、この解答は保存されませんでした。「解答の記録をすべて消す」で、記録を消すと、また保存できます。"); return; }
    attempts.push(a);
    const drop = pruneIds(attempts, a);
    if (drop.length) {
      const gone = new Set(drop);
      attempts = attempts.filter((x) => !gone.has(x.id));
      try { await store.remove(drop); } catch { /* 消せなくても、演習は続ける（次に同じ問題を解いたときに、また試す） */ }
    }
    await updateRecord();
    if (where === "pending") hint("クラウドに送れなかったので、この端末に一時的に保存しました。つながったときに、自動で送ります。");
  } catch { hint("この解答は、記録できませんでした（保存領域がいっぱいか、使えません）。"); }
}

/** 途中で終えて、ここまでの結果を見るためのボタン（最後の問題には、出さない） */
function addQuit() {
  if (pos + 1 >= queue.length) return;
  $("#p-stage .pq")?.insertAdjacentHTML("beforeend", `<p class="pquit"><button type="button" class="reset" id="p-quit">ここで終える（ここまでの結果を見る）</button></p>`);
  $("#p-quit")?.addEventListener("click", finish);
}

function next() {
  pos += 1;
  if (pos >= queue.length) return finish();
  runMode === "drill" ? showDrill() : show();
}

function finish() {
  const s = summarize(results);
  const left = queue.length - results.length;
  const byKey = new Map(queue.map((e) => [keyOf(e), e]));
  const missed = results.filter((r) => r.ok === false).map((r) => byKey.get(r.id)).filter(Boolean);
  const label = (e) => { const q = e.q || e; return `${esc(q.examLabel)}　${esc(q.subjectName)}　問${q.num}${e.item ? `　選択肢(${e.item.n})` : ""}`; };
  const missHtml = missed.length ? `<h3 class="pmiss-h">間違えた${runMode === "drill" ? "選択肢" : "問題"}（${missed.length}）</h3>
    <ul class="pmiss">${missed.slice(0, MISS_SHOWN).map((e) => `<li><a href="${withBase(cfg.base, (e.q || e).url)}" target="_blank" rel="noopener">${label(e)}<span class="ext" aria-label="（新しいタブで開きます）">↗</span></a></li>`).join("")}</ul>
    ${missed.length > MISS_SHOWN ? `<p class="hint">ほか ${missed.length - MISS_SHOWN} 問。</p>` : ""}
    <p><button type="button" class="reveal-like" id="p-retry">間違えた ${missed.length} 問を、もう一度解く</button></p>` : "";
  mem.del(RUN_KEY);
  $("#p-stage").innerHTML = `<div class="q pq"><h2 class="qtitle">おつかれさまでした</h2>
    <p>${s.answered} 問を解きました。${s.graded ? `正解は <strong>${s.correct}</strong> 問（${Math.round((s.correct / s.graded) * 100)}%）でした。` : ""}${left > 0 ? `（残りの ${left} 問は、解いていません。）` : ""}</p>
    ${missHtml}
    <p><button type="button" class="${missed.length ? "more pagain" : "reveal-like"}" id="p-again">${runMode === "review" ? "続けて復習する（次の問題を選び直します）" : runMode === "drill" ? "続けて一問一答（次の選択肢を選び直します）" : "同じ条件でもう一度"}</button></p>
    <p class="hint">${runMode === "review" ? "解いた結果をもとに、次に復習する問題を選び直します。「成績」のタブで、科目別・区分別・章別の正答率を見られます。" : runMode === "drill" ? "間違えた選択肢は、あとでもう一度出ます。正解した選択肢は、日をおいて出ます。「成績」のタブで、一問一答の正答率も見られます。" : "条件を変えて、「この条件で始める」を押すと、別の問題を解けます。「まだ解いていない問題」「間違えた問題」だけに絞ることもできます。"}</p></div>`;
  $("#p-again").addEventListener("click", begin);
  $("#p-retry")?.addEventListener("click", () => startWith(missed));
  say("");
  $("#p-stage").scrollIntoView({ block: "start", behavior: "smooth" });
}

/** 復習のタブに、直近で間違えたままの問題の数を出す（復習のタブが、あまり使われていないため。数は、五肢択一・復習の記録から） */
function updateBadge() {
  const tab = $("#tab-review"); if (!tab) return;
  let wrong = 0;
  for (const s of statsByQuestion(attempts).values()) if (s.lastOk === false) wrong += 1;
  tab.innerHTML = wrong ? `復習<span class="pbadge" aria-label="（直近で間違えた問題 ${wrong} 問）">${wrong}</span>` : "復習";
}

async function updateRecord() {
  updateBadge();
  const n = attempts.length;
  if (store.signedIn) {
    const pend = await store.pendingCount();
    $("#p-record").textContent = `ログイン中：${n} 件の解答を、クラウドに保存しています（別の端末でも続きから解けます）。`
      + (pend ? ` うち ${pend} 件は、まだ送れていません（この端末に保存済み。つながったときに送ります）。` : "");
  } else {
    $("#p-record").textContent = store.persistent
      ? `この端末に、${n} 件の解答を記録しています。` : `この端末では、記録を保存できません（このページを開いている間だけ覚えます）。現在 ${n} 件。`;
  }
  if (invalidNote) $("#p-record").textContent += " " + invalidNote;
}

// ---- ログイン（Google。Supabase Auth）。使えないときも、ログインなしで演習は続けられる。
const authMsg = (html, warn = false) => { const el = $("#p-auth-msg"); if (el) { el.innerHTML = html; el.classList.toggle("warn", warn); } };

function renderAuth() {
  const box = $("#p-auth-box");
  if (!box) return;
  if (!authClient) { box.innerHTML = ""; return; }
  if (authUser) {
    const md = authUser.user_metadata || {};
    const name = md.name || md.full_name || authUser.email || "ログイン中";
    box.innerHTML = `<span class="pauth-name">${esc(name)} でログイン中</span><button type="button" class="reset" id="p-logout">ログアウト</button><button type="button" class="reset" id="p-delacc">アカウントを削除</button>`;
    $("#p-logout").addEventListener("click", logout);
    $("#p-delacc").addEventListener("click", deleteAccount);
  } else {
    box.innerHTML = `<button type="button" class="reveal-like" id="p-login">Google でログイン</button>`;
    $("#p-login").addEventListener("click", login);
  }
}

async function login() {
  authMsg("Google のログイン画面に移動します…");
  const { error } = await authClient.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: location.origin + location.pathname },
  });
  if (error) authMsg(`ログインを始められませんでした（${esc(error.message)}）。ログインなしで、続けられます。`, true);
}

async function logout() {
  await authClient.auth.signOut();   // SIGNED_OUT で applySession(null) が呼ばれる
  authMsg("ログアウトしました。この端末には記録が残っていません（クラウドには残っています）。");
}

/** アカウント（ログインの登録情報）と、クラウドの記録を、本人が消す。データベースの関数 delete_my_account を呼ぶ。 */
async function deleteAccount() {
  if (!confirm("アカウント（メールアドレスなどの登録情報）と、クラウドに保存した解答の記録を、すべて削除します。元に戻せません。よろしいですか？")) return;
  authMsg("アカウントを削除しています…");
  const { error } = await authClient.rpc("delete_my_account");
  if (error) {
    const contact = cfg.contact ? `<a href="${esc(cfg.contact)}" target="_blank" rel="noopener">お問い合わせフォーム</a>` : "お問い合わせフォーム";
    authMsg(`アカウントを削除できませんでした。お手数ですが、${contact}から、削除をご依頼ください。`, true);
    return;
  }
  try { await authClient.auth.signOut({ scope: "local" }); } catch { /* 登録情報は消えているので、この端末のログイン状態だけ消せればよい */ }
  await applySession(null);
  authMsg("アカウントと、クラウドの解答の記録を削除しました。ご利用ありがとうございました。");
}

async function applySession(session) {
  const user = session?.user || null;
  if (user && authUser && user.id === authUser.id) { authUser = user; renderAuth(); return; }
  authUser = user;
  if (!user) {
    store.clearUser();
  } else {
    store.setUser(authClient, user.id);
    authMsg("記録をクラウドと照らし合わせています…");
    const r = await store.syncAfterLogin();
    if (r.error) authMsg(`クラウドに送れない記録があります（${esc(r.error.message || "通信エラー")}）。この端末に残してあります。あとで自動でやり直します。`, true);
    else authMsg(r.imported ? `この端末の ${r.imported} 件の記録を、クラウドに保存しました。` : "");
  }
  renderAuth();
  try { attempts = await tidy(await store.load()); }
  catch (e) { attempts = splitInvalidated(e.fallback || []).keep; authMsg("クラウドの記録を読み込めませんでした。この端末の分だけで続けます（つながったら、再読み込みしてください）。", true); }
  await updateRecord();
  if (state.tab === "stats") renderStats();
}

async function initAuth() {
  if (!SUPABASE.url || !SUPABASE.key) return;
  try {
    const { createClient } = await import("./vendor/supabase.js");
    authClient = createClient(SUPABASE.url, SUPABASE.key, { auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true, autoRefreshToken: true } });
  } catch {
    authMsg("ログイン機能を読み込めませんでした。ログインなしで、続けられます。", true);
    return;
  }
  const q = new URLSearchParams(location.search);
  if (q.get("error_description")) authMsg(`ログインできませんでした（${esc(q.get("error_description"))}）。もう一度お試しください。`, true);
  try {
    const { data } = await authClient.auth.getSession();   // 戻ってきたときの ?code= の処理も、ここで終わる
    if (q.has("code") || q.has("error")) history.replaceState(null, "", location.pathname + location.hash);
    await applySession(data.session);
  } catch (e) {
    authMsg("ログインの状態を確認できませんでした。ログインなしで、続けられます。", true);
  }
  // コールバックの中で、Supabase の関数を直接 await しない（待ち合わせの不具合を避けるため、次の周期に回す）
  authClient.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN" || event === "SIGNED_OUT") setTimeout(() => applySession(session), 0);
  });
  renderAuth();
}

// ---- キーボード：数字キーで選択、Enter で答え合わせ／次へ
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t.closest && t.closest("select, textarea, input[type=text]")) return;
  const stage = $("#p-stage");
  if (stage && stage.querySelector("#p-true")) {   // 一問一答：1＝正しい、2＝誤り、Enter＝次へ
    if (e.key === "1" && !checked) { $("#p-true").click(); e.preventDefault(); }
    else if (e.key === "2" && !checked) { $("#p-false").click(); e.preventDefault(); }
    else if (e.key === "Enter" && checked && t.tagName !== "BUTTON" && t.tagName !== "A" && $("#p-next")) { $("#p-next").click(); e.preventDefault(); }
    return;
  }
  if (!stage || !stage.querySelector("#p-check")) return;
  if (/^[1-9]$/.test(e.key) && !checked) {
    const q = queue[pos]; const el = document.getElementById(`c-${e.key}`);
    if (!el || !q) return;
    el.checked = isMulti(q) ? !el.checked : true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    e.preventDefault();
  } else if (e.key === "Enter" && t.tagName !== "BUTTON" && t.tagName !== "A") {
    const b = $("#p-check"); if (b && !b.disabled) { e.preventDefault(); b.click(); }
  }
});

// ---- 起動
(async function init() {
  try {
    meta = await getJson("/data/meta.json");
  } catch (e) {
    $("#p-stage").innerHTML = `<div class="empty">${esc(e.message)}。ページを再読み込みしてください。</div>`;
    return;
  }
  buildFilters();
  restoreUi();
  readHash();
  attempts = await tidy(await store.load());
  await updateRecord();
  if (state.tab === "stats") renderStats();
  document.querySelectorAll('input[name="subject"], input[name="rank"]').forEach((i) => i.addEventListener("change", () => {
    const set = i.name === "subject" ? state.subjects : state.ranks;
    i.checked ? set.add(i.value) : set.delete(i.value);
    if (i.name === "subject") fillChapters();
    writeHash();
  }));
  $("#f-exam").addEventListener("change", (e) => { state.exam = e.target.value; writeHash(); });
  $("#f-chapter").addEventListener("change", (e) => { state.chapter = e.target.value; writeHash(); });
  $("#f-scope").addEventListener("change", (e) => { state.scope = e.target.value; writeHash(); });
  $("#f-order").addEventListener("change", (e) => { state.order = e.target.value; writeHash(); });
  $("#f-size").addEventListener("change", saveUi);
  $("#f-incC").addEventListener("change", saveUi);
  $("#f-incD").addEventListener("change", saveUi);
  $("#p-cond").addEventListener("click", toggleFilters);
  $("#p-start").addEventListener("click", begin);
  document.querySelectorAll(".ptabs [role=tab]").forEach((b, i, all) => {
    b.addEventListener("click", () => setTab(b.dataset.tab));
    b.addEventListener("keydown", (e) => {   // 矢印キーでタブを移る
      const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!k) return;
      const t = all[(i + k + all.length) % all.length]; t.focus(); setTab(t.dataset.tab); e.preventDefault();
    });
  });
  $("#p-wipe").addEventListener("click", async () => {
    const where = store.signedIn ? "クラウドに保存した" : "この端末に保存した";
    if (!confirm(`${where}解答の記録を、すべて消します。元に戻せません。よろしいですか？`)) return;
    try { await store.removeAll(); attempts = []; mem.del(RUN_KEY); $("#p-resume")?.remove(); await updateRecord(); if (state.tab === "stats") renderStats(); say("解答の記録を消しました。"); }
    catch { say(`<span class="warn">記録を消せませんでした。通信を確かめて、もう一度お試しください。</span>`); }
  });
  $("#reset").addEventListener("click", () => { history.replaceState(null, "", location.pathname); readHash(); saveUi(); say(""); });
  window.addEventListener("hashchange", readHash);
  initAuth();   // ログインの準備は、演習の表示をじゃましないよう、あとから行う
})();
