// ステップ学習の画面（地図 /step/ と、テーマのページ /step/<id>/）。
// 答え合わせと解答の記録は、演習と同じ部品（../practice/）を使う。進み具合は、この端末（localStorage）に持つ。
import { createLocalStore, createStore } from "../practice/store.js";
import { SUPABASE } from "../practice/config.js";
import { gradeAnswer, makeAttempt, pruneIds } from "../practice/logic.js";
import { esc, withBase, renderQuestion, renderResult } from "../practice/render.js";
import { KEY, emptyProgress, themeProgress, challengeStatus, themeState, STATE_LABEL, recordFirst, recordRetry, rematchDue, pickRematch, startRematch, recordRematch, summary, mergeProgress, rankOf, round2Status, startRound2, recordRound2 } from "./logic.js";
import { fetchProgress, saveThemes, deleteProgress } from "./cloud.js";

const cfg = window.STEP_CONFIG, course = cfg.course, rules = course.rules;
const $ = (s) => document.querySelector(s);
const theme = cfg.theme ? course.themes.find((t) => t.id === cfg.theme) : null;

// ---- 「そもそも」の動画へのリンク。公開の日時が来たものだけを見せる（予約投稿なので、それまでは再生できない）
{
  const box = $("#s-basics"), links = box ? [...box.querySelectorAll("[data-from]")] : [];
  for (const a of links) if (Date.parse(a.dataset.from) <= Date.now()) { a.hidden = false; box.hidden = false; }
}

// ---- 進み具合（この端末）。保存できない端末では、ページを開いている間だけ覚える。
let persistent = true;
function loadProgress() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.v === 1 && v.themes ? v : emptyProgress(); }
  catch { persistent = false; return emptyProgress(); }
}
function saveLocal() {
  try { localStorage.setItem(KEY, JSON.stringify(progress)); } catch { persistent = false; }
}
/** 進み具合を保存する。ログイン中は、そのテーマをクラウドにも書く（書けなくても、次に開いたときに合わせ直す）。 */
function saveProgress(themeId) {
  saveLocal();
  if (cloud && themeId && progress.themes[themeId]) saveThemes(cloud.client, cloud.userId, { [themeId]: progress.themes[themeId] }).catch(() => {});
}
let progress = loadProgress();

// ---- クラウド（演習でログインしているときだけ）。ログインの操作は、演習のページで行う。
const store = createStore(createLocalStore());
let cloud = null;         // { client, userId }
let cloudNote = "";       // 画面に出すひとこと
let rerender = () => {};

function hasLoginToken() {
  try { for (let i = 0; i < localStorage.length; i++) if (/^sb-.*-auth-token$/.test(localStorage.key(i))) return true; } catch { /* 使えなければ、この端末だけ */ }
  return false;
}
async function initCloud() {
  if (!hasLoginToken() || !SUPABASE.url || !SUPABASE.key) {
    // ログアウトしたあとの端末には、前の人の進み具合を残さない（クラウドに保存してある）
    if (progress.uid && !hasLoginToken()) { progress = emptyProgress(); saveLocal(); rerender(); }
    return;
  }
  try {
    const { createClient } = await import("../practice/vendor/supabase.js");
    const client = createClient(SUPABASE.url, SUPABASE.key, { auth: { flowType: "pkce", detectSessionInUrl: false, persistSession: true, autoRefreshToken: true } });
    const { data } = await client.auth.getSession();
    const user = data.session?.user;
    if (!user) return;
    cloud = { client, userId: user.id };
    store.setUser(client, user.id);
    if (theme) await store.syncAfterLogin();
  } catch { cloud = null; return; }
  try {
    const remote = await fetchProgress(cloud.client);
    // ほかの人がこの端末に残した進み具合は、混ぜない
    const mine = progress.uid && progress.uid !== cloud.userId ? {} : progress.themes;
    const m = mergeProgress(mine, remote);
    progress = { v: 1, uid: cloud.userId, themes: m.themes };
    saveLocal();
    if (m.push.length) await saveThemes(cloud.client, cloud.userId, Object.fromEntries(m.push.map((id) => [id, m.themes[id]])));
    cloudNote = "ok";
  } catch { cloudNote = "ng"; }
  rerender();
}

const md = (d) => `${d.getMonth() + 1}月${d.getDate()}日`;
function paintState(el, state) {
  if (!el) return;
  el.textContent = STATE_LABEL[state];
  el.dataset.state = state;
}

// =====================================================================
// 地図
// =====================================================================
// 第1種の選択科目は、受ける科目だけ開く。開け閉めは、この端末が覚える（進み具合がある科目は、はじめから開く）
const OPEN_KEY = "sokuteishi.step.open.v1";
function loadOpen() { try { const v = JSON.parse(localStorage.getItem(OPEN_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } }
function chosenSubjects() {
  const saved = loadOpen();
  return new Set((course.subjects || []).filter((sj) => sj.elective && (saved[sj.id] ?? sj.themes.some((id) => progress.themes[id]))).map((sj) => sj.id));
}
function renderMap() {
  const now = new Date();
  const chosen = chosenSubjects();
  const closed = new Set((course.subjects || []).filter((sj) => sj.elective && !chosen.has(sj.id)).flatMap((sj) => sj.themes));
  document.querySelectorAll("details.s-elective").forEach((d) => { d.open = chosen.has(d.dataset.subject); });
  // 称号と数は、共通の科目だけで数える（第1種の選択科目は、別に数える）
  const s = summary(progress, course.themes.filter((t) => !t.elective), rules, now);
  const el = summary(progress, course.themes.filter((t) => t.elective && !closed.has(t.id)), rules, now);
  const r = rankOf(course.ranks, s.mastered, s.total);
  $("#s-sum").innerHTML = `<span class="s-rank"><span class="s-rank-l">称号</span><b>${esc(r.name)}</b>${r.next ? `<span class="s-rank-n">あと ${r.next.more} テーマの定着で「${esc(r.next.name)}」</span>` : `<span class="s-rank-n">すべてのテーマが定着しました</span>`}</span>`
    + `<span class="s-counts">クリア <b>${s.cleared}</b> / ${s.total}　定着 <b>${s.mastered}</b> / ${s.total}${s.r2Total ? `<br>2周目　クリア <b>${s.r2Cleared}</b> / ${s.r2Total}` : ""}${el.total ? `<br>選択科目　クリア <b>${el.cleared}</b> / ${el.total}　定着 <b>${el.mastered}</b> / ${el.total}` : ""}</span>`;
  const where = $("#s-where");
  if (where) where.innerHTML = cloud && cloudNote === "ok" ? "進み具合は、クラウドに保存しています（ログイン中）。別の端末でも、続きから進められます。"
    : cloud ? "クラウドの進み具合を読み込めませんでした。この端末の分で続けます（つながったら、再読み込みしてください）。"
    : `進み具合は、この端末のブラウザに残ります。<a href="${withBase(cfg.base, "/practice/")}">演習のページ</a>でログインすると、クラウドに保存され、別の端末でも続きから進められます。`;
  let nextShown = false;
  for (const t of course.themes) {
    const li = document.querySelector(`[data-theme="${t.id}"]`);
    if (!li) continue;
    const tp = progress.themes[t.id];
    const state = themeState(tp, t, rules);
    li.dataset.state = state;
    paintState(li.querySelector("[data-state]"), state);
    const due = rematchDue(tp, rules, now);
    let note = "";
    if (due.due) note = "再挑戦できます";
    else if (state === "cleared" && due.from) note = `再挑戦は ${md(due.from)} から`;
    else if (state === "doing") { const c = challengeStatus(tp, t, rules); note = c.done ? `間違えた問題の解き直しが ${c.pending.length} 問` : `${c.answered} / ${c.total} 問まで`; }
    else if (state === "new" && !nextShown && !closed.has(t.id)) note = "次はここ";
    const r2 = round2Status(tp, t, rules, now);
    if (r2.has && r2.cleared) li.dataset.r2 = "cleared"; else delete li.dataset.r2;
    if (r2.has && !note) note = r2.cleared ? "2周目もクリア" : r2.due ? "2周目に挑めます" : r2.open && r2.from ? `2周目は ${md(r2.from)} から` : "";
    if ((state === "new" || state === "doing") && !nextShown && !closed.has(t.id)) { nextShown = true; li.classList.add("s-next"); } else li.classList.remove("s-next");
    li.querySelector("[data-note]").textContent = note;
  }
  const dueAll = [...s.due, ...el.due];
  $("#s-today").innerHTML = dueAll.length
    ? `<section class="s-today" aria-labelledby="s-today-t"><h2 id="s-today-t">今日の再挑戦</h2><p>クリアから日がたったテーマです。問題を${rules.rematch_size}問解いて、全部正解すると「定着」に変わります。</p><ul>${
      dueAll.map((t) => `<li><a href="${withBase(cfg.base, t.url)}#s5">${esc(t.title)}</a></li>`).join("")}</ul></section>`
    : "";
  // 科目のテーマを全部クリアした人に、演習への案内を出す
  const after = $("#s-after");
  if (after) after.innerHTML = (course.subjects || [])
    .filter((sj) => sj.themes.every((id) => ["cleared", "mastered"].includes(document.querySelector(`[data-theme="${id}"]`)?.dataset.state)))
    .map((sj) => `<section class="s-today s-after"><h2>${esc(sj.name)}のテーマを、全部クリアしました</h2><p>${esc(sj.after)}</p><p><a class="more" href="${withBase(cfg.base, sj.url)}">${esc(sj.name)}の過去問を演習で解く</a></p></section>`).join("");
  if (!persistent) $("#s-wipe-msg").textContent = "この端末では、進み具合を保存できません（ページを閉じると消えます）。";
}
function wireMap() {
  document.querySelectorAll("details.s-elective").forEach((d) => d.addEventListener("toggle", () => {
    const saved = loadOpen();
    if (chosenSubjects().has(d.dataset.subject) === d.open) return;   // 画面を描いたときの開け閉めは、覚えない
    saved[d.dataset.subject] = d.open;
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(saved)); } catch { /* 覚えられなくても、開け閉めはできる */ }
    renderMap();
  }));
  let armed = false;
  $("#s-wipe").addEventListener("click", () => {
    const msg = $("#s-wipe-msg");
    if (!armed) { armed = true; msg.textContent = cloud ? "もう一度押すと、クラウドとこの端末の進み具合を消します。元に戻せません（解答の記録は、演習のページで消せます）。" : "もう一度押すと、この端末の進み具合を消します（解答の記録は、演習のページで消せます）。"; return; }
    armed = false;
    const done = () => { progress = { ...emptyProgress(), ...(cloud ? { uid: cloud.userId } : {}) }; saveLocal(); renderMap(); msg.textContent = "進み具合を消しました。"; };
    if (!cloud) return done();
    deleteProgress(cloud.client).then(done).catch(() => { msg.textContent = "クラウドの進み具合を消せませんでした。通信の状態を確かめて、もう一度お試しください。"; });
  });
}

// =====================================================================
// テーマのページ
// =====================================================================
let attempts = null;      // 解答の記録（古い記録の間引きに使う。最初の記録のときに読む）
let items = null;         // 問題ID → 問題
let run = null;           // いま解いている並び { kind: "first"|"retry"|"rematch", ids, pos, stage, done }

async function loadItems() {
  if (items) return items;
  const r = await fetch(withBase(cfg.base, `/data/step/${theme.id}.json`));
  if (!r.ok) throw new Error("load");
  items = new Map((await r.json()).map((q) => [q.id, q]));
  return items;
}

function renderRecordNote() {
  const rec = $("#s-record");
  if (!rec) return;
  rec.innerHTML = !persistent ? "この端末では、進み具合を保存できません（ページを閉じると消えます）。"
    : cloud && cloudNote === "ok" ? "解答の記録と進み具合は、クラウドに保存しています（ログイン中）。"
    : cloud ? "クラウドの進み具合を読み込めませんでした。この端末の分で続けます（つながったら、再読み込みしてください）。"
    : `解答の記録と進み具合は、この端末のブラウザに残ります。<a href="${withBase(cfg.base, "/practice/")}">演習のページ</a>でログインすると、クラウドに保存され、別の端末でも続きから進められます。`;
}

async function record(a) {
  try {
    const where = await store.add(a);
    if (where === "full") return;
    if (!attempts) { try { attempts = await store.load(); } catch (e) { attempts = e.fallback || []; } if (!attempts.some((x) => x.id === a.id)) attempts.push(a); }
    else attempts.push(a);
    const drop = pruneIds(attempts, a);
    if (drop.length) {
      const gone = new Set(drop);
      attempts = attempts.filter((x) => !gone.has(x.id));
      try { await store.remove(drop); } catch { /* 消せなくても、続ける */ }
    }
  } catch { /* 記録できなくても、学習は続ける（進み具合は、別に保存している） */ }
}

function refreshState() {
  paintState($("#s-state"), themeState(progress.themes[theme.id], theme, rules));
}

// ---- 挑む（1回目と、間違えた問題の解き直し）
function renderChallenge() {
  const tp = progress.themes[theme.id];
  const c = challengeStatus(tp, theme, rules);
  const box = $("#s-challenge");
  const btn = (id, text) => `<button type="button" class="reveal-like s-go" id="${id}">${text}</button>`;
  let html;
  if (!c.answered) html = `<p>${btn("s-start", `${c.total}問に挑む`)}</p>`;
  else if (!c.done) html = `<p class="s-score">${c.answered} / ${c.total} 問まで解きました（正解 ${c.correct} 問）。</p><p>${btn("s-start", `続きから解く（${c.answered + 1}問目）`)}</p>`;
  else {
    const head = `<p class="s-score">${c.total}問中 <b>${c.correct}</b> 問の正解でした。</p>`;
    if (!c.cleared) html = `${head}<p>クリアまで、あと少しです。間違えた ${c.pending.length} 問を解き直して、正解しましょう。</p><p>${btn("s-retry", `間違えた問題を解き直す（${c.pending.length}問）`)}</p>`;
    else html = `${head}<p class="s-done">「挑む」は終わりです。次は「<a href="#s4">4. 固める</a>」で、要点を確かめます。</p>${c.pending.length ? `<p>${btn("s-retry", `間違えた問題を解き直す（${c.pending.length}問）`)}</p>` : ""}`;
  }
  box.innerHTML = html;
  $("#s-start")?.addEventListener("click", () => begin("first"));
  $("#s-retry")?.addEventListener("click", () => begin("retry"));
}

async function begin(kind) {
  const tp = themeProgress(progress, theme.id);
  const stage = kind === "rematch" ? $("#s-rstage") : kind === "round2" ? $("#s-r2stage") : $("#s-stage");
  stage.innerHTML = `<p class="hint">読み込み中…</p>`;
  try { await loadItems(); }
  catch { stage.innerHTML = `<p class="warn">問題を読み込めませんでした。通信の状態を確かめて、もう一度お試しください。</p>`; return; }
  let ids, done = 0, total;
  if (kind === "first") { const c = challengeStatus(tp, theme, rules); ids = theme.challenge.filter((id) => !(id in tp.first)); done = c.answered; total = c.total; }
  else if (kind === "retry") { ids = [...challengeStatus(tp, theme, rules).pending]; total = ids.length; }
  else if (kind === "round2") {
    if (!tp.r2?.run) { startRound2(tp, theme); saveProgress(theme.id); }
    const r = tp.r2.run;
    ids = r.ids.filter((id) => !(id in r.res)); done = r.ids.length - ids.length; total = r.ids.length;
  }
  else {
    if (!tp.rematch?.run) { startRematch(tp, pickRematch(tp, theme, rules)); saveProgress(theme.id); }
    const r = tp.rematch.run;
    ids = r.ids.filter((id) => !(id in r.res)); done = r.ids.length - ids.length; total = r.ids.length;
  }
  ids = ids.filter((id) => items.has(id));
  if (!ids.length) { stage.innerHTML = ""; return; }
  run = { kind, ids, pos: 0, stage, done, total, checked: false };
  (kind === "rematch" ? $("#s-clear") : kind === "round2" ? $("#s-r2") : $("#s-challenge")).innerHTML = "";
  show();
}

function show() {
  const q = items.get(run.ids[run.pos]);
  run.checked = false;
  const total = run.kind === "retry" ? run.ids.length : run.total;
  run.stage.innerHTML = renderQuestion(q, { base: cfg.base, index: run.done + run.pos + 1, total });
  const chk = run.stage.querySelector("#p-check"), hint = run.stage.querySelector("#p-hint");
  const onChange = () => {
    const any = run.stage.querySelector('input[name="choice"]:checked');
    chk.disabled = !any;
    hint.textContent = any ? "" : "選択肢を選んでください（数字キーでも選べます）";
  };
  run.stage.querySelectorAll('input[name="choice"]').forEach((i) => i.addEventListener("change", onChange));
  chk.addEventListener("click", check);
  run.stage.scrollIntoView({ block: "start", behavior: "smooth" });
}

async function check() {
  if (run.checked) return next();
  const q = items.get(run.ids[run.pos]);
  const sel = [...run.stage.querySelectorAll('input[name="choice"]:checked')].map((i) => i.value);
  if (!sel.length) return;
  run.checked = true;
  const graded = gradeAnswer(q, sel);
  const ok = graded !== false;   // 正答が公表されていない問は、正解として進める（試作の問題には、ない）
  run.stage.querySelectorAll('input[name="choice"]').forEach((i) => (i.disabled = true));
  const ans = q.answer[0] === "all" ? [] : q.answer.map(String);
  run.stage.querySelectorAll("[data-n]").forEach((el) => {
    const n = el.dataset.n, picked = sel.includes(n), right = ans.includes(n);
    if (right) { el.classList.add("p-correct"); el.querySelector("label")?.insertAdjacentHTML("beforeend", `<span class="p-mark">✓ 正答</span>`); }
    else if (picked) { el.classList.add("p-wrong"); el.querySelector("label")?.insertAdjacentHTML("beforeend", `<span class="p-mark">✗ あなたの選択</span>`); }
  });

  // 進み具合を先に保存する（解答の記録が送れなくても、進み具合は残す）
  const tp = themeProgress(progress, theme.id);
  if (run.kind === "first") recordFirst(tp, theme, rules, q.id, ok, new Date(), sel.join(","));
  else if (run.kind === "retry") { recordRetry(tp, theme, rules, q.id, ok); if (!ok) run.ids.push(q.id); }   // 間違えたら、最後にもう一度出す
  else if (run.kind === "round2") run.result = recordRound2(tp, theme, rules, q.id, ok);
  else run.result = recordRematch(tp, theme, q.id, ok);
  saveProgress(theme.id); refreshState();

  const last = run.pos + 1 >= run.ids.length;
  const label = last ? "結果を見る" : "次の問題へ";
  run.stage.querySelector("#p-result").innerHTML = renderResult(q, { base: cfg.base, ok: graded })
    + `<div class="pactions"><button type="button" class="reveal-like" id="p-next2">${label}</button></div>`;
  run.stage.querySelector("#p-next2").addEventListener("click", next);
  chk_label(label);
  const v = run.stage.querySelector(".pverdict"); v?.setAttribute("tabindex", "-1"); v?.focus({ preventScroll: false });
  if (q.own) run.stage.querySelector(".plink")?.remove();   // オリジナル問題には、解説ページがない
  if (graded !== null && !q.own) await record(makeAttempt(q, sel, graded, new Date(), undefined, run.kind === "first" ? "exam" : "review"));
}
function chk_label(text) {
  const chk = run.stage.querySelector("#p-check"), hint = run.stage.querySelector("#p-hint");
  if (chk) chk.textContent = text;
  if (hint) hint.textContent = "";
}

function next() {
  run.pos += 1;
  if (run.pos < run.ids.length) return show();
  const kind = run.kind;
  run.stage.innerHTML = "";
  run = null;
  renderChallenge(); renderClear(); renderRound2();
  (kind === "rematch" ? $("#s5") : kind === "round2" ? $("#s6") : $("#s3")).scrollIntoView({ block: "start", behavior: "smooth" });
}

// ---- クリアと再挑戦
function renderClear() {
  const tp = progress.themes[theme.id];
  const box = $("#s-clear");
  const state = themeState(tp, theme, rules);
  if (state === "new" || state === "doing") {
    box.innerHTML = `<p class="hint">「挑む」の${theme.challenge.length}問が終わると、ここに結果が出ます。</p>`;
    return;
  }
  const c = challengeStatus(tp, theme, rules);
  const cleared = `<p class="s-badge" data-state="${state}"><b>${STATE_LABEL[state]}</b><span>${md(new Date(tp.clearedAt))}にクリア（${c.total}問中 ${c.correct} 問の正解${c.passed ? "" : "。間違えた問題は、解き直して正解"}）</span></p>`;
  if (state === "mastered") {
    box.innerHTML = `${cleared}<p class="s-done">${md(new Date(tp.masteredAt))}の再挑戦で、${rules.rematch_size}問とも正解しました。このテーマは「定着」です。</p>`;
    return;
  }
  const due = rematchDue(tp, rules);
  const missed = tp.rematch?.lastAt ? `<p>${md(new Date(tp.rematch.lastAt))}の再挑戦は、全部の正解に届きませんでした。「<a href="#s4">4. 固める</a>」の要点を見直してから、もう一度どうぞ。</p>` : "";
  const running = !!tp.rematch?.run;
  box.innerHTML = cleared + missed + (due.due || running
    ? `<p>再挑戦できます。${theme.few ? "このテーマは過去問が少ないので、同じ問題から" : "同じ論点の、別の回の問題を"}${rules.rematch_size}問解きます。全部正解すると、印が「定着」に変わります。</p><p><button type="button" class="reveal-like s-go" id="s-rematch">${running ? "再挑戦の続きを解く" : `再挑戦する（${rules.rematch_size}問）`}</button></p>`
    : `<p>再挑戦は、<b>${md(due.from)}</b>からできます。${theme.few ? "このテーマは過去問が少ないので、同じ問題から" : "同じ論点の、別の回の問題を"}${rules.rematch_size}問解きます。全部正解すると、印が「定着」に変わります。</p>`);
  $("#s-rematch")?.addEventListener("click", () => begin("rematch"));
}

// ---- 2周目
function renderRound2() {
  const box = $("#s-r2");
  if (!box) return;
  const tp = progress.themes[theme.id];
  const r = round2Status(tp, theme, rules);
  const last = r.last ? `${r.last.n}問中 ${r.last.ok} 問の正解` : "";
  if (!r.open) { box.innerHTML = `<p class="hint">1周目の「挑む」をクリアすると、挑めるようになります。</p>`; return; }
  if (r.cleared) {
    box.innerHTML = `<p class="s-badge" data-state="mastered"><b>2周目クリア</b><span>${md(new Date(r.clearedAt))}にクリア（${last}）</span></p>`;
    return;
  }
  const missed = r.last ? `<p>${md(new Date(r.last.at))}の2周目は、${last}でした。間違えた問題の説明と「<a href="#s4">4. 固める</a>」の要点を見直してから、もう一度どうぞ。</p>` : "";
  box.innerHTML = missed + (r.due
    ? `<p><button type="button" class="reveal-like s-go" id="s-r2go">${r.running ? "2周目の続きを解く" : `2周目の${r.total}問に挑む`}</button></p>`
    : `<p>次は、<b>${md(r.from)}</b>から挑めます。</p>`);
  $("#s-r2go")?.addEventListener("click", () => begin("round2"));
}

// ---- キーボード：数字キーで選択、Enter で答え合わせ／次へ（演習と同じ）
function wireKeys() {
  document.addEventListener("keydown", (e) => {
    if (!run || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest && e.target.closest("select, textarea, input[type=text], summary, a")) return;
    if (/^[1-9]$/.test(e.key) && !run.checked) {
      const i = run.stage.querySelector(`input[name="choice"][value="${e.key}"]`);
      if (i && !i.disabled) { if (i.type === "radio") i.checked = true; else i.checked = !i.checked; i.dispatchEvent(new Event("change", { bubbles: true })); e.preventDefault(); }
    } else if (e.key === "Enter" && !(e.target.closest && e.target.closest("button"))) {
      const chk = run.stage.querySelector("#p-check");
      if (chk && !chk.disabled) { chk.click(); e.preventDefault(); }
    }
  });
}

if (theme) {
  // クラウドと合わせたあとに描き直す。解いている途中の問題は、そのままにする
  rerender = () => { refreshState(); if (!run) { renderChallenge(); renderClear(); renderRound2(); } renderRecordNote(); };
  refreshState(); renderChallenge(); renderClear(); renderRound2(); wireKeys(); renderRecordNote();
  initCloud();
} else {
  rerender = renderMap;
  renderMap(); wireMap();
  initCloud();
  // ほかのタブでテーマを進めて戻ってきたときに、地図を新しくする
  const reload = () => { progress = loadProgress(); renderMap(); };
  window.addEventListener("pageshow", (e) => { if (e.persisted) reload(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) reload(); });
}
