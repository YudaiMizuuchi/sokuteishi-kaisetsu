// ステップ学習の決まり（DOM に触れないので、node で試せる：node tools/step_test.mjs）
// 進み具合は、テーマごとに { first, fixed, clearedAt, rematch, masteredAt } を持つ。
//   first     ：挑む問題の、1回目の正誤 { 問題ID: true/false }
//   fixed     ：1回目に間違えて、解き直しで正解した問題ID
//   clearedAt ：クリアした日時（ISO）
//   rematch   ：再挑戦 { run: { ids, res }, lastAt, used }。run は解いている途中の分、lastAt は直近に外した日時、used は出し終えた問題
//   masteredAt：定着した日時（ISO）
//   r2        ：2周目 { run: { ids, res }（解いている途中）, lastAt（届かなかった日時）, tries: [{ at, ok, n }], clearedAt（2周目をクリアした日時） }
// あとで苦手や伸びを見せるための履歴も、同じ所に持つ（解答の記録は古い分から間引かれるが、ここは間引かれない）。
//   startedAt ：最初の1問に答えた日時（ISO）
//   sel       ：挑む問題の、1回目に選んだ選択肢 { 問題ID: "3" }
//   retries   ：解き直しで答えた回数 { 問題ID: 回数 }
//   hist      ：再挑戦の1回ごとの結果 [{ at, ok（正解した数）, n（問題の数） }]。新しいほうから HIST_KEEP 回分
export const KEY = "sokuteishi.step.v1";
const DAY = 86400000;
export const HIST_KEEP = 20;   // 再挑戦の履歴を残す回数（1行 4 KB の上限に収めるため）

export const emptyProgress = () => ({ v: 1, themes: {} });
export const themeProgress = (p, id) => (p.themes[id] ||= { first: {}, fixed: [] });

/** その端末の暦の日付で数えた、a から b までの日数 */
const dayStart = (d) => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate()); };
export const daysBetween = (a, b) => Math.round((dayStart(b) - dayStart(a)) / DAY);
const addDays = (d, n) => { const x = dayStart(d); x.setDate(x.getDate() + n); return x; };

/** 挑むの状況。問題の入れ替えがあっても崩れないよう、いまの challenge にある問題だけを数える。 */
export function challengeStatus(tp, theme, rules) {
  const ids = theme.challenge;
  const first = tp?.first || {}, fixed = new Set(tp?.fixed || []);
  const answered = ids.filter((id) => id in first);
  const correct = answered.filter((id) => first[id]).length;
  const pending = answered.filter((id) => !first[id] && !fixed.has(id));   // 間違えたままの問題
  const done = answered.length === ids.length;
  return {
    total: ids.length, answered: answered.length, correct, pending, done,
    next: ids.find((id) => !(id in first)) || null,
    passed: done && correct >= Math.min(rules.pass, ids.length),
    cleared: done && (correct >= Math.min(rules.pass, ids.length) || pending.length === 0),
  };
}

/** 状態：new（まだ）／doing（途中）／cleared（クリア）／mastered（定着） */
export function themeState(tp, theme, rules) {
  if (!tp) return "new";
  if (tp.masteredAt) return "mastered";
  if (tp.clearedAt) return "cleared";
  return challengeStatus(tp, theme, rules).answered ? "doing" : "new";
}
export const STATE_LABEL = { new: "まだ", doing: "途中", cleared: "クリア", mastered: "定着" };

/** 挑む（1回目）の答えを記録する。クリアの条件を満たしたら、clearedAt を入れる。戻り値は、いまクリアになったか。 */
export function recordFirst(tp, theme, rules, qid, ok, now = new Date(), sel = null) {
  if (!(qid in tp.first)) {
    tp.first[qid] = !!ok;
    tp.startedAt ||= now.toISOString();
    if (sel != null) (tp.sel ||= {})[qid] = String(sel).slice(0, 20);
  }
  return markCleared(tp, theme, rules, now);
}
/** 解き直しの答えを記録する（正解したら、間違えたままの一覧から外れる） */
export function recordRetry(tp, theme, rules, qid, ok, now = new Date()) {
  if (tp.first[qid] === false && !tp.fixed.includes(qid)) (tp.retries ||= {})[qid] = Math.min((tp.retries[qid] || 0) + 1, 99);
  if (ok && tp.first[qid] === false && !tp.fixed.includes(qid)) tp.fixed.push(qid);
  return markCleared(tp, theme, rules, now);
}
function markCleared(tp, theme, rules, now) {
  if (tp.clearedAt || !challengeStatus(tp, theme, rules).cleared) return false;
  tp.clearedAt = now.toISOString();
  return true;
}

/** 再挑戦できるか。できる最初の日（from）も返す。クリアから rematch_days 日後。外したときは、その翌日から。 */
export function rematchDue(tp, rules, now = new Date()) {
  if (!tp?.clearedAt || tp.masteredAt) return { due: false, from: null };
  let from = addDays(tp.clearedAt, rules.rematch_days);
  const last = tp.rematch?.lastAt;
  if (last) { const d = addDays(last, 1); if (d > from) from = d; }
  return { due: dayStart(now) >= from, from };
}

/** 再挑戦の問題を選ぶ。まだ出していない問題を先に使い、足りなくなったら、ひと回りして選び直す。 */
export function pickRematch(tp, theme, rules, rng = Math.random) {
  const size = Math.min(rules.rematch_size, theme.rematch.length);
  const used = new Set(tp.rematch?.used || []);
  const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const fresh = shuffle(theme.rematch.filter((id) => !used.has(id)));
  const rest = shuffle(theme.rematch.filter((id) => used.has(id)));
  return [...fresh, ...rest].slice(0, size);
}
export function startRematch(tp, ids) {
  tp.rematch = { ...(tp.rematch || {}), run: { ids, res: {} } };
}
/** 再挑戦の1問の答えを記録する。全部答え終えたら、結果（"mastered"／"missed"）を返す。途中は null。 */
export function recordRematch(tp, theme, qid, ok, now = new Date()) {
  const run = tp.rematch?.run;
  if (!run || !run.ids.includes(qid)) return null;
  run.res[qid] = !!ok;
  if (run.ids.some((id) => !(id in run.res))) return null;
  const all = run.ids.every((id) => run.res[id]);
  const pool = new Set(theme.rematch);
  let used = [...new Set([...(tp.rematch.used || []), ...run.ids])].filter((id) => pool.has(id));
  if (used.length >= pool.size) used = [...run.ids];   // ひと回りしたら、直近の分だけを覚える
  tp.rematch = { used, lastAt: all ? undefined : now.toISOString(), last: { ids: run.ids, res: run.res } };
  tp.hist = [...(tp.hist || []), { at: now.toISOString(), ok: run.ids.filter((id) => run.res[id]).length, n: run.ids.length }].slice(-HIST_KEEP);
  if (all) tp.masteredAt = now.toISOString();
  return all ? "mastered" : "missed";
}

// =====================================================================
// 2周目：クリアしたテーマに、1周目に出していない問題で挑み直す。解き直しでのクリアはなく、届かなければ翌日からもう一度。
// =====================================================================
/** 2周目の状況。has：このテーマに2周目があるか／open：挑めるか（1周目をクリア済み）／due：いま始められるか */
export function round2Status(tp, theme, rules, now = new Date()) {
  const total = theme.round2?.length || 0;
  if (!total) return { has: false };
  const r = tp?.r2 || {};
  const open = !!tp?.clearedAt;
  const from = r.lastAt && !r.clearedAt ? addDays(r.lastAt, 1) : null;
  return {
    has: true, open, total, pass: Math.min(rules.pass, total), cleared: !!r.clearedAt, clearedAt: r.clearedAt || null, running: !!r.run, from,
    due: open && !r.clearedAt && (!!r.run || !from || dayStart(now) >= from), last: (r.tries || []).at(-1) || null,
  };
}
export function startRound2(tp, theme) {
  tp.r2 = { ...(tp.r2 || {}), run: { ids: [...theme.round2], res: {} } };
}
/** 2周目の1問の答えを記録する。全部答え終えたら、結果（"cleared"／"missed"）を返す。途中は null。 */
export function recordRound2(tp, theme, rules, qid, ok, now = new Date()) {
  const run = tp.r2?.run;
  if (!run || !run.ids.includes(qid)) return null;
  run.res[qid] = !!ok;
  if (run.ids.some((id) => !(id in run.res))) return null;
  const n = run.ids.length, good = run.ids.filter((id) => run.res[id]).length;
  const pass = good >= Math.min(rules.pass, n);
  const tries = [...(tp.r2.tries || []), { at: now.toISOString(), ok: good, n }].slice(-HIST_KEEP);
  tp.r2 = pass ? { tries, clearedAt: tp.r2.clearedAt || now.toISOString() } : { tries, lastAt: now.toISOString(), ...(tp.r2.clearedAt ? { clearedAt: tp.r2.clearedAt } : {}) };
  return pass ? "cleared" : "missed";
}

// =====================================================================
// 3周目：本番と同じ形で、1科目の問題を、時間をはかって通して解く。進み具合は、themes の「r3-<科目>-<回>」に、r3 として持つ。
//   r3：{ run: { at（始めた日時）, sel: { 問の番号: "3" } }, tries: [{ at, start, ok, n, sec, sel（直近の1回だけ） }], clearedAt, lastAt（届かなかった日時） }
// =====================================================================
/** 3周目の状況。due：いま始められるか（届かなかったときは、翌日から） */
export function round3Status(tp, mock, now = new Date()) {
  const r = tp?.r3 || {};
  const from = r.lastAt && !r.clearedAt ? addDays(r.lastAt, 1) : null;
  const left = r.run ? mock.minutes * 60000 - (now - new Date(r.run.at)) : null;
  return { cleared: !!r.clearedAt, clearedAt: r.clearedAt || null, running: !!r.run, left, from, due: !!r.run || !from || dayStart(now) >= from, last: (r.tries || []).at(-1) || null, best: Math.max(0, ...(r.tries || []).map((t) => t.ok)) };
}
export function startRound3(tp, now = new Date()) {
  tp.r3 = { ...(tp.r3 || {}), run: { at: now.toISOString(), sel: {} } };
}
/** 3周目を採点して、記録する。graded は { 問の番号: true/false }（答えていない問は false）。戻り値は "cleared"／"missed"。 */
export function finishRound3(tp, mock, graded, now = new Date()) {
  const run = tp.r3?.run;
  if (!run) return null;
  const good = Object.values(graded).filter(Boolean).length;
  const limit = mock.minutes * 60, sec = Math.max(0, Math.min(limit, Math.round((now - new Date(run.at)) / 1000)));
  const pass = good >= mock.pass;
  // 選んだ答え（sel）は、直近の1回分だけを残す（結果の見直しに使う）
  const tries = [...(tp.r3.tries || []).map(({ sel, ...t }) => t), { at: now.toISOString(), start: run.at, ok: good, n: mock.n, sec, sel: run.sel }].slice(-HIST_KEEP);
  const clearedAt = tp.r3.clearedAt || (pass ? now.toISOString() : undefined);
  tp.r3 = { tries, ...(clearedAt ? { clearedAt } : { lastAt: now.toISOString() }) };
  return pass ? "cleared" : "missed";
}

/** 地図の上のまとめ */
export function summary(p, themes, rules, now = new Date()) {
  const out = { total: themes.length, cleared: 0, mastered: 0, due: [], r2Total: 0, r2Cleared: 0 };
  for (const t of themes) {
    const tp = p.themes[t.id];
    const s = themeState(tp, t, rules);
    if (s === "cleared" || s === "mastered") out.cleared++;
    if (s === "mastered") out.mastered++;
    if (rematchDue(tp, rules, now).due) out.due.push(t);
    if (t.round2?.length) { out.r2Total++; if (tp?.r2?.clearedAt) out.r2Cleared++; }
  }
  return out;
}

// =====================================================================
// 端末どうしの合わせ方（ログイン中は、クラウドの進み具合と合わせる）と、称号
// =====================================================================
const minIso = (a, b) => (a && b ? (a < b ? a : b) : a || b || undefined);
const stamp = (r) => r?.lastAt || "";

/** 同じテーマの2つの進み具合を、1つにする。進んでいるほうを残す（クリア・定着は、早いほうの日時）。 */
export function mergeTheme(a, b) {
  if (!a) return b;
  if (!b) return a;
  // 1回目の正誤が食い違うときは、先にクリアしたほう（なければ a）を採る
  const aFirst = !b.clearedAt || (a.clearedAt && a.clearedAt <= b.clearedAt);
  const [p, o] = aFirst ? [a, b] : [b, a];
  const out = { first: { ...(o.first || {}), ...(p.first || {}) }, fixed: [...new Set([...(p.fixed || []), ...(o.fixed || [])])].sort() };
  const clearedAt = minIso(a.clearedAt, b.clearedAt), masteredAt = minIso(a.masteredAt, b.masteredAt);
  if (clearedAt) out.clearedAt = clearedAt;
  if (masteredAt) out.masteredAt = masteredAt;
  const startedAt = minIso(a.startedAt, b.startedAt);
  if (startedAt) out.startedAt = startedAt;
  if (a.sel || b.sel) out.sel = { ...(o.sel || {}), ...(p.sel || {}) };
  if (a.retries || b.retries) {
    out.retries = {};
    for (const id of new Set([...Object.keys(a.retries || {}), ...Object.keys(b.retries || {})])) out.retries[id] = Math.max(a.retries?.[id] || 0, b.retries?.[id] || 0);
  }
  if (a.hist || b.hist) {
    // 再挑戦の履歴は、日時で1つにまとめる（同じ日時は、同じ1回）
    const byAt = new Map();
    for (const h of [...(a.hist || []), ...(b.hist || [])]) { const x = byAt.get(h.at); if (!x || canon(h) > canon(x)) byAt.set(h.at, h); }
    out.hist = [...byAt.values()].sort((x, y) => (x.at < y.at ? -1 : 1)).slice(-HIST_KEEP);
  }
  if (a.r2 || b.r2) {
    // 2周目：クリアは早いほう。挑んだ記録は、日時で1つにまとめる。解いている途中の分（run）は、クリアのあとには残さない
    const qa = a.r2 || {}, qb = b.r2 || {};
    const c2 = minIso(qa.clearedAt, qb.clearedAt);
    const byAt = new Map();
    for (const h of [...(qa.tries || []), ...(qb.tries || [])]) byAt.set(h.at, h);
    const tries = [...byAt.values()].sort((x, y) => (x.at < y.at ? -1 : 1)).slice(-HIST_KEEP);
    const lastAt = [qa.lastAt, qb.lastAt].filter(Boolean).sort().at(-1);
    const run = c2 ? undefined : (stamp(qa) >= stamp(qb) ? qa.run || qb.run : qb.run || qa.run);
    out.r2 = { ...(tries.length ? { tries } : {}), ...(c2 ? { clearedAt: c2 } : lastAt ? { lastAt } : {}), ...(run ? { run } : {}) };
  }
  if (a.r3 || b.r3) {
    // 3周目：クリアは早いほう。解いた記録は、日時で1つにまとめる。解いている途中の分（run）は、あとで始めたほうを残し、採点が済んでいれば残さない
    const qa = a.r3 || {}, qb = b.r3 || {};
    const c3 = minIso(qa.clearedAt, qb.clearedAt);
    const byAt = new Map();
    for (const h of [...(qa.tries || []), ...(qb.tries || [])]) byAt.set(h.at, h);
    const tries = [...byAt.values()].sort((x, y) => (x.at < y.at ? -1 : 1)).slice(-HIST_KEEP).map((t, i, all) => { if (i === all.length - 1) return t; const { sel, ...rest } = t; return rest; });
    const lastAt = [qa.lastAt, qb.lastAt].filter(Boolean).sort().at(-1);
    let run = !qb.run ? qa.run : !qa.run ? qb.run : qa.run.at >= qb.run.at ? qa.run : qb.run;
    if (run && tries.some((t) => t.start >= run.at)) run = undefined;
    out.r3 = { ...(tries.length ? { tries } : {}), ...(c3 ? { clearedAt: c3 } : lastAt ? { lastAt } : {}), ...(run ? { run } : {}) };
  }
  const ra = a.rematch, rb = b.rematch;
  if (ra || rb) {
    // 再挑戦は、あとで外したほうの記録を残す。解いている途中の分（run）は、定着のあとには残さない
    const r = !rb ? ra : !ra ? rb : stamp(ra) !== stamp(rb) ? (stamp(ra) > stamp(rb) ? ra : rb) : (canon(ra) >= canon(rb) ? ra : rb);
    const used = [...new Set([...(ra?.used || []), ...(rb?.used || [])])].sort();
    const run = masteredAt ? undefined : r.run || ra?.run || rb?.run;
    out.rematch = { ...r, used, run };
    if (masteredAt) delete out.rematch.lastAt;
  }
  return out;
}

/** キーの順をそろえた JSON（同じ中身かどうかを比べるため。undefined の項目は落ちる） */
export function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

/**
 * この端末の進み具合（local.themes）と、クラウドの進み具合（remote：{ テーマID: data }）を合わせる。
 * 戻り値：themes（合わせた結果）と、push（クラウドへ書くテーマID。クラウドと中身がちがうものだけ）
 */
export function mergeProgress(localThemes, remote) {
  const themes = {}, push = [];
  for (const id of new Set([...Object.keys(localThemes || {}), ...Object.keys(remote || {})])) {
    const m = mergeTheme(localThemes?.[id], remote?.[id]);
    themes[id] = JSON.parse(canon(m));
    if (canon(m) !== canon(remote?.[id])) push.push(id);
  }
  return { themes, push };
}

/** 称号。定着したテーマの割合で決まる（ranks は、share の小さい順。data/master/course.yaml）。次の称号までの数も返す。 */
export function rankOf(ranks, mastered, total) {
  const need = (r) => Math.ceil(r.share * total - 1e-9);
  let i = 0;
  ranks.forEach((r, k) => { if (mastered >= need(r)) i = k; });
  const next = ranks[i + 1];
  return { name: ranks[i].name, level: i + 1, levels: ranks.length, next: next ? { name: next.name, more: need(next) - mastered } : null };
}
