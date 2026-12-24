// ステップ学習の画面（地図 /step/ と、テーマのページ /step/<id>/）。
// 答え合わせと解答の記録は、演習と同じ部品（../practice/）を使う。進み具合は、この端末（localStorage）に持つ。
import { createLocalStore, createStore } from "../practice/store.js";
import { SUPABASE } from "../practice/config.js";
import { gradeAnswer, makeAttempt, pruneIds } from "../practice/logic.js";
import { esc, withBase, renderQuestion, renderResult } from "../practice/render.js";
import { KEY, emptyProgress, themeProgress, challengeStatus, themeState, STATE_LABEL, recordFirst, recordRetry, rematchDue, pickRematch, startRematch, recordRematch, summary } from "./logic.js";

const cfg = window.STEP_CONFIG, course = cfg.course, rules = course.rules;
const $ = (s) => document.querySelector(s);
const theme = cfg.theme ? course.themes.find((t) => t.id === cfg.theme) : null;

// ---- 進み具合（この端末）。保存できない端末では、ページを開いている間だけ覚える。
let persistent = true;
function loadProgress() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.v === 1 && v.themes ? v : emptyProgress(); }
  catch { persistent = false; return emptyProgress(); }
}
function saveProgress() {
  try { localStorage.setItem(KEY, JSON.stringify(progress)); } catch { persistent = false; }
}
let progress = loadProgress();

const md = (d) => `${d.getMonth() + 1}月${d.getDate()}日`;
function paintState(el, state) {
  if (!el) return;
  el.textContent = STATE_LABEL[state];
  el.dataset.state = state;
}

// =====================================================================
// 地図
// =====================================================================
function renderMap() {
  const now = new Date();
  const s = summary(progress, course.themes, rules, now);
  $("#s-sum").innerHTML = `クリア <b>${s.cleared}</b> / ${s.total}　定着 <b>${s.mastered}</b> / ${s.total}`;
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
    else if (state === "new" && !nextShown) note = "次はここ";
    if ((state === "new" || state === "doing") && !nextShown) { nextShown = true; li.classList.add("s-next"); } else li.classList.remove("s-next");
    li.querySelector("[data-note]").textContent = note;
  }
  $("#s-today").innerHTML = s.due.length
    ? `<section class="s-today" aria-labelledby="s-today-t"><h2 id="s-today-t">今日の再挑戦</h2><p>クリアから日がたったテーマです。別の回の問題を${rules.rematch_size}問解いて、全部正解すると「定着」に変わります。</p><ul>${
      s.due.map((t) => `<li><a href="${withBase(cfg.base, t.url)}#s5">${esc(t.title)}</a></li>`).join("")}</ul></section>`
    : "";
  if (!persistent) $("#s-wipe-msg").textContent = "この端末では、進み具合を保存できません（ページを閉じると消えます）。";
}
function wireMap() {
  let armed = false;
  $("#s-wipe").addEventListener("click", () => {
    const msg = $("#s-wipe-msg");
    if (!armed) { armed = true; msg.textContent = "もう一度押すと、この端末の進み具合を消します（解答の記録は、演習のページで消せます）。"; return; }
    armed = false;
    progress = emptyProgress(); saveProgress(); renderMap();
    msg.textContent = "進み具合を消しました。";
  });
}

// =====================================================================
// テーマのページ
// =====================================================================
const store = createStore(createLocalStore());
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

/** 演習でログインしていれば、解答の記録をクラウドへ書く（ログインの操作は、演習のページで行う） */
async function initStore() {
  let has = false;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (/^sb-.*-auth-token$/.test(k)) has = true; } } catch { /* 使えなければ、この端末だけ */ }
  if (has && SUPABASE.url && SUPABASE.key) {
    try {
      const { createClient } = await import("../practice/vendor/supabase.js");
      const client = createClient(SUPABASE.url, SUPABASE.key, { auth: { flowType: "pkce", detectSessionInUrl: false, persistSession: true, autoRefreshToken: true } });
      const { data } = await client.auth.getSession();
      if (data.session?.user) { store.setUser(client, data.session.user.id); await store.syncAfterLogin(); }
    } catch { /* つながらなければ、この端末に記録する */ }
  }
  const rec = $("#s-record");
  if (rec) rec.innerHTML = store.signedIn
    ? "解答の記録は、演習と同じく、クラウドに保存しています（ログイン中）。進み具合は、この端末に残ります。"
    : `解答の記録と進み具合は、この端末のブラウザに残ります。<a href="${withBase(cfg.base, "/practice/")}">演習のページ</a>でログインすると、解答の記録はクラウドに保存されます。`;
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
  const stage = kind === "rematch" ? $("#s-rstage") : $("#s-stage");
  stage.innerHTML = `<p class="hint">読み込み中…</p>`;
  try { await loadItems(); }
  catch { stage.innerHTML = `<p class="warn">問題を読み込めませんでした。通信の状態を確かめて、もう一度お試しください。</p>`; return; }
  let ids, done = 0, total;
  if (kind === "first") { const c = challengeStatus(tp, theme, rules); ids = theme.challenge.filter((id) => !(id in tp.first)); done = c.answered; total = c.total; }
  else if (kind === "retry") { ids = [...challengeStatus(tp, theme, rules).pending]; total = ids.length; }
  else {
    if (!tp.rematch?.run) { startRematch(tp, pickRematch(tp, theme, rules)); saveProgress(); }
    const r = tp.rematch.run;
    ids = r.ids.filter((id) => !(id in r.res)); done = r.ids.length - ids.length; total = r.ids.length;
  }
  ids = ids.filter((id) => items.has(id));
  if (!ids.length) { stage.innerHTML = ""; return; }
  run = { kind, ids, pos: 0, stage, done, total, checked: false };
  (kind === "rematch" ? $("#s-clear") : $("#s-challenge")).innerHTML = "";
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
  if (run.kind === "first") recordFirst(tp, theme, rules, q.id, ok);
  else if (run.kind === "retry") { recordRetry(tp, theme, rules, q.id, ok); if (!ok) run.ids.push(q.id); }   // 間違えたら、最後にもう一度出す
  else run.result = recordRematch(tp, theme, q.id, ok);
  saveProgress(); refreshState();

  const last = run.pos + 1 >= run.ids.length;
  const label = last ? "結果を見る" : "次の問題へ";
  run.stage.querySelector("#p-result").innerHTML = renderResult(q, { base: cfg.base, ok: graded })
    + `<div class="pactions"><button type="button" class="reveal-like" id="p-next2">${label}</button></div>`;
  run.stage.querySelector("#p-next2").addEventListener("click", next);
  chk_label(label);
  const v = run.stage.querySelector(".pverdict"); v?.setAttribute("tabindex", "-1"); v?.focus({ preventScroll: false });
  if (graded !== null) await record(makeAttempt(q, sel, graded, new Date(), undefined, run.kind === "first" ? "exam" : "review"));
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
  renderChallenge(); renderClear();
  (kind === "rematch" ? $("#s5") : $("#s3")).scrollIntoView({ block: "start", behavior: "smooth" });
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
    ? `<p>再挑戦できます。同じ論点の、別の回の問題を${rules.rematch_size}問解きます。全部正解すると、印が「定着」に変わります。</p><p><button type="button" class="reveal-like s-go" id="s-rematch">${running ? "再挑戦の続きを解く" : `再挑戦する（${rules.rematch_size}問）`}</button></p>`
    : `<p>再挑戦は、<b>${md(due.from)}</b>からできます。同じ論点の、別の回の問題を${rules.rematch_size}問解きます。全部正解すると、印が「定着」に変わります。</p>`);
  $("#s-rematch")?.addEventListener("click", () => begin("rematch"));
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
  refreshState(); renderChallenge(); renderClear(); wireKeys();
  initStore().then(() => { if (!persistent) $("#s-record").textContent = "この端末では、進み具合を保存できません（ページを閉じると消えます）。"; });
} else {
  renderMap(); wireMap();
  // ほかのタブでテーマを進めて戻ってきたときに、地図を新しくする
  window.addEventListener("pageshow", () => { progress = loadProgress(); renderMap(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { progress = loadProgress(); renderMap(); } });
}
