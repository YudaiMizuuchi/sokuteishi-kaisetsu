// ステップ学習の決まり（DOM に触れないので、node で試せる：node tools/step_test.mjs）
// 進み具合は、テーマごとに { first, fixed, clearedAt, rematch, masteredAt } を持つ。
//   first     ：挑む問題の、1回目の正誤 { 問題ID: true/false }
//   fixed     ：1回目に間違えて、解き直しで正解した問題ID
//   clearedAt ：クリアした日時（ISO）
//   rematch   ：再挑戦 { run: { ids, res }, lastAt, used }。run は解いている途中の分、lastAt は直近に外した日時、used は出し終えた問題
//   masteredAt：定着した日時（ISO）
export const KEY = "sokuteishi.step.v1";
const DAY = 86400000;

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
export function recordFirst(tp, theme, rules, qid, ok, now = new Date()) {
  if (!(qid in tp.first)) tp.first[qid] = !!ok;
  return markCleared(tp, theme, rules, now);
}
/** 解き直しの答えを記録する（正解したら、間違えたままの一覧から外れる） */
export function recordRetry(tp, theme, rules, qid, ok, now = new Date()) {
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
  if (all) tp.masteredAt = now.toISOString();
  return all ? "mastered" : "missed";
}

/** 地図の上のまとめ */
export function summary(p, themes, rules, now = new Date()) {
  const out = { total: themes.length, cleared: 0, mastered: 0, due: [] };
  for (const t of themes) {
    const tp = p.themes[t.id];
    const s = themeState(tp, t, rules);
    if (s === "cleared" || s === "mastered") out.cleared++;
    if (s === "mastered") out.mastered++;
    if (rematchDue(tp, rules, now).due) out.due.push(t);
  }
  return out;
}
