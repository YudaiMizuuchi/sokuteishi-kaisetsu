// 演習の計算（画面と切り離した純関数。node でも試せる）
// 定数は、ここ1か所にまとめる（一問一答の定数は段階4で足す）。
export const MODES = ["exam", "review", "drill"];
export const RANK_ORDER = ["S", "A", "B", "C", "D"];

// ---- 復習の自動選択の定数（設計書 §5）
export const INTERVAL_DAYS = [1, 3, 7, 14, 30];       // 連続正解が 1〜5回以上のとき、次に出すまでの間隔（日）
export const RANK_WEIGHT = { S: 5, A: 4, B: 3, C: 2, D: 1 };
export const SESSION_SIZE = 10;                       // 1回の復習の問題数（画面で 5／10／20 を選べる）
export const MIN_NEW_IN_SESSION = 2;                  // 間違えた問題・日がたった問題が多いときも、まだ解いていない問題を最低これだけ混ぜる
export const NEW_SHARE_MIN = 0.3;                     // 〃（1回の問題数に対する割合。5問→2、10問→3、20問→6。上の数と、大きいほうを使う）
export const WRONG_COOLDOWN_MIN = 10;                 // 間違えた直後（この分数以内）の問題は、ほかに出せる問題があれば、後に回す（答えを覚えているうちに、出し直さない）
export const INCLUDE_RANK_C = true;                   // 未解答の問題に、「余裕があれば」（区分 C）を含めるか（既定）
export const INCLUDE_RANK_D = false;                  // 未解答の問題に、「落としてよい」（区分 D）を含めるか（既定）
export const KEEP_PER_KEY = 10;                       // 同じ問題（一問一答は、同じ選択肢）の記録を、最新の何件まで残すか
export const MIN_SOLVED_FOR_WEAK = 5;                 // 「弱い章」に数える、解いた問題数の下限
export const MIN_SOLVED_FOR_WEAK_DRILL = 10;          // 〃（一問一答。選択肢の数で数える。1問が5肢なので、2問分）
export const WEAK_CHAPTERS_SHOWN = 10;
export const DRILL_RECENT_BONUS = 2;                  // 一問一答：直近の回に出た論点への加点（1回あたり）
export const DRILL_RECENT_CAP = 3;                    // 〃（数える回数の上限）
export const DRILL_POINT_SEEN_PENALTY = 30;           // 一問一答：まだ解いていない選択肢でも、同じ論点の別の選択肢を解いていれば、1肢につきこれだけ下げる（まだ見ていない論点を先に）
export const DRILL_POINT_SEEN_CAP = 3;                // 〃（数える肢の数の上限）
export const DRILL_POINT_WRONG_BONUS = 15;            // 一問一答：同じ論点の別の選択肢を、直近で間違えているときの加点（別の言い回しで、確かめ直す）
export const DRILL_TABLE_BONUS = 40;                  // 一問一答：表の「組合せ」の問の行への加点（論点の出題回数がないので、その代わり。組合せの問は、五肢択一でよく間違えられている）
export const DRILL_FALSE_SHARE = 0.4;                 // 一問一答：まだ解いていない選択肢のうち、「誤り」が答えのものを、最低この割合にする（もとの問題は、正しい記述が約8割）
const DAY = 86400000;

/** 選んだ番号（配列）が正答か。正答が ["all"] なら、どれを選んでも正解。正答が未掲載なら null（採点しない）。 */
export function gradeAnswer(q, selected) {
  const ans = q.answer || [];
  if (!ans.length) return null;
  if (ans[0] === "all") return true;
  const a = ans.map(String).sort().join(",");
  const s = [...new Set(selected.map(String))].sort().join(",");
  return a === s;
}

/** 記録（attempt）を作る。id は端末で作り、再送・取り込みで重複しないようにする。 */
export function makeAttempt(q, selected, isCorrect, now = new Date(), uuid = () => crypto.randomUUID(), mode = "exam") {
  return {
    id: uuid(),
    question_id: q.id,
    choice_n: null,
    mode,
    selected: [...selected].map(Number).sort((x, y) => x - y).join(","),
    is_correct: !!isCorrect,
    answered_at: now.toISOString(),
  };
}

function fold(list, keyOf) {
  const map = new Map();
  for (const a of [...list].sort((x, y) => x.answered_at.localeCompare(y.answered_at))) {
    const k = keyOf(a);
    const s = map.get(k) || { n: 0, correct: 0, lastAt: null, lastOk: null, streak: 0 };
    s.n += 1;
    if (a.is_correct) { s.correct += 1; s.streak += 1; } else { s.streak = 0; }
    s.lastAt = a.answered_at;
    s.lastOk = a.is_correct;
    map.set(k, s);
  }
  return map;
}

/** 通常の問題の記録（choice_n が null）から、問題ごとの成績を求める。 */
export function statsByQuestion(attempts) {
  return fold(attempts.filter((a) => a.choice_n == null && a.mode !== "drill"), (a) => a.question_id);
}

/** 「得点の目安」の絞り込み。目安1つが、計算の中の区分（S〜D）をいくつか含む（必ず取る＝S と A）。
 * URL や前回の条件に、前の書き方（rank=S だけ）が残っていても、その区分を含む目安をまるごと選ぶ。 */
export function expandRanks(codes, goals) {
  const on = new Set(codes);
  return new Set(goals.filter((g) => g.codes.some((c) => on.has(c))).flatMap((g) => g.codes));
}
/** 区分別の集計（aggregate の byRank）を、「得点の目安」ごとにまとめる */
export function byGoal(byRank, goals) {
  const sum = (key, label, gs) => withRates(gs.reduce((t, g) => ({ ...t, total: t.total + g.total, solved: t.solved + g.solved, n: t.n + g.n, correct: t.correct + g.correct, lastCorrect: t.lastCorrect + g.lastCorrect }), { key, label, total: 0, solved: 0, n: 0, correct: 0, lastCorrect: 0 }));
  return [...goals, { key: "-", codes: ["-"], label: "目安なし" }].map((g) => [g, byRank.filter((r) => g.codes.includes(r.key))]).filter(([, gs]) => gs.length).map(([g, gs]) => sum(g.key, g.label, gs));
}

/** 絞り込み。state: { exam, chapter, ranks:Set, scope:"all"|"unsolved"|"wrong" } */
export function matches(q, state, stats) {
  if (state.exam && q.exam !== state.exam) return false;
  if (state.chapter && !(q.chapters || []).includes(state.chapter)) return false;
  if (state.ranks && state.ranks.size && !state.ranks.has(q.rank)) return false;
  const s = stats && stats.get(q.id);
  if (state.scope === "unsolved" && s) return false;
  if (state.scope === "wrong" && !(s && s.lastOk === false)) return false;
  return true;
}

/** 並べ替え。order: "new"（新しい回から）| "old" | "random" */
export function orderQuestions(list, order, subjectOrder = [], rng = Math.random) {
  const out = [...list];
  const sIdx = (q) => { const i = subjectOrder.indexOf(q.subject); return i < 0 ? 99 : i; };
  if (order === "random") {
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  const sign = order === "old" ? -1 : 1;
  return out.sort((a, b) => sign * b.exam.localeCompare(a.exam) || sIdx(a) - sIdx(b) || a.num - b.num);
}

/** この回のまとめ（解いた数・正解数） */
export function summarize(results) {
  const graded = results.filter((r) => r.ok !== null);
  return { answered: results.length, graded: graded.length, correct: graded.filter((r) => r.ok).length };
}


// =====================================================================
// 復習の自動選択（設計書 §5）
// =====================================================================
const rw = (q) => RANK_WEIGHT[q.rank] ?? 0;

/** 問題の分類と優先度。bucket: 1＝直近で間違えた／2＝正解したが間隔が空いた／3＝まだ解いていない／0＝いまは出さない */
export function classify(q, s, now = new Date(), opts = {}) {
  const includeC = opts.includeC ?? INCLUDE_RANK_C, includeD = opts.includeD ?? INCLUDE_RANK_D;
  if (!s) {
    if (q.rank === "D" && !includeD) return { bucket: 0, score: 0 };
    if (q.rank === "C" && !includeC) return { bucket: 0, score: 0 };
    return { bucket: 3, score: rw(q) * 10 };
  }
  return classifySeen(q, s, now);
}

/** 解いたことがある問題（選択肢）の分類：1＝直近で間違えた／2＝正解したが間隔が空いた／0＝いまは出さない */
function classifySeen(q, s, now) {
  if (s.lastOk === false) return { bucket: 1, score: 1000 + rw(q) * 10 + (1 - s.correct / s.n) * 20 };
  const iv = INTERVAL_DAYS[Math.min(Math.max(s.streak, 1), INTERVAL_DAYS.length) - 1];
  const elapsed = (now.getTime() - Date.parse(s.lastAt)) / DAY;
  if (elapsed < iv) return { bucket: 0, score: 0 };
  return { bucket: 2, score: 500 + Math.min(elapsed / iv, 5) * 20 + rw(q) };
}

/** 1回の出題に混ぜる、まだ解いていない問題の数の下限 */
export const minNew = (size) => Math.min(size, Math.max(MIN_NEW_IN_SESSION, Math.ceil(size * NEW_SHARE_MIN)));

/** 間違えた直後か（後に回す対象） */
const isCooling = (s, now) => !!s && s.lastOk === false && now.getTime() - Date.parse(s.lastAt) < WRONG_COOLDOWN_MIN * 60000;

/**
 * 1回分を組む。b：{1:間違えた, 2:日がたった, 3:まだ解いていない, 4:間違えた直後}（それぞれ、優先度の順）。
 * ①②で (size − 未解答の下限) まで → ③を下限まで → 余りを ①②③ の順 → それでも足りなければ ④。
 * takeNew(n)：③から n 件まで取る関数（一問一答は、正誤の割合をそろえるので、別に渡す）。
 */
function fillSession(b, size, take, takeNew = (n) => take(b[3], n)) {
  const newN = Math.min(minNew(size), b[3].length);
  const head = size - newN;
  const n1 = take(b[1], head);
  take(b[2], head - n1);
  takeNew(newN);
  take(b[1], size); take(b[2], size); takeNew(size); take(b[4], size);
}

/**
 * 復習する問題を選ぶ。items は絞り込み済みの問題。
 * 戻り値：{ picked, counts:{wrong, due, unsolved}（選べる問題の総数）}
 */
export function selectReview(items, stats, { now = new Date(), size = SESSION_SIZE, includeC, includeD } = {}) {
  const b = { 1: [], 2: [], 3: [], 4: [] };
  for (const q of items) {
    const s = stats.get(q.id);
    const c = classify(q, s, now, { includeC, includeD });
    if (c.bucket) b[c.bucket === 1 && isCooling(s, now) ? 4 : c.bucket].push({ q, score: c.score, lastAt: s ? s.lastAt : "" });
  }
  const bySc = (x, y) => y.score - x.score || x.lastAt.localeCompare(y.lastAt) || y.q.exam.localeCompare(x.q.exam) || x.q.num - y.q.num;
  for (const k of [1, 2, 3, 4]) b[k].sort(bySc);
  const out = [], used = new Set();
  const take = (list, n) => {
    let k = 0;
    for (const x of list) {
      if (k >= n || out.length >= size) break;
      if (used.has(x)) continue;
      used.add(x); out.push(x); k += 1;
    }
    return k;
  };
  fillSession(b, size, take);
  return { picked: out.map((x) => x.q), counts: { wrong: b[1].length + b[4].length, due: b[2].length, unsolved: b[3].length } };
}

// =====================================================================
// 成績（設計書 §7）
// =====================================================================
/** 問題IDから科目IDを取り出す（2024-02-hourei-01 → hourei） */
export const subjectOfId = (id) => String(id).split("-")[2] || "";

function addTo(map, key, q, s) {
  const g = map.get(key) || { key, total: 0, solved: 0, n: 0, correct: 0, lastCorrect: 0 };
  g.total += 1;
  if (s) { g.solved += 1; g.n += s.n; g.correct += s.correct; if (s.lastOk) g.lastCorrect += 1; }
  map.set(key, g);
}
const withRates = (g) => ({ ...g, acc: g.n ? g.correct / g.n : null, latestAcc: g.solved ? g.lastCorrect / g.solved : null });

/** 科目別・区分別・章別（章は、先頭の章だけに数える）の、解いた数と正答率 */
export function aggregate(items, stats) {
  const bySubject = new Map(), byRank = new Map(), byChapter = new Map();
  for (const q of items) {
    const s = stats.get(q.id);
    addTo(bySubject, q.subject, q, s);
    addTo(byRank, q.rank || "-", q, s);
    if ((q.chapters || []).length) addTo(byChapter, q.chapters[0], q, s);
  }
  const out = (m) => [...m.values()].map(withRates);
  return { bySubject: out(bySubject), byRank: out(byRank), byChapter: out(byChapter) };
}

/** 弱い章：解いた問題が一定数以上の章を、通算の正答率の低い順に */
export function weakChapters(rows, { min = MIN_SOLVED_FOR_WEAK, limit = WEAK_CHAPTERS_SHOWN } = {}) {
  return rows.filter((r) => r.solved >= min && r.acc !== null)
    .sort((a, b) => a.acc - b.acc || b.n - a.n || a.key.localeCompare(b.key)).slice(0, limit);
}


// =====================================================================
// 一問一答（設計書 §6）。選択肢1つ＝1問。記録のキーは「問題ID＋選択肢番号」。
// =====================================================================
export const drillKey = (qid, n) => `${qid}#${n}`;

/** 一問一答の記録（mode が drill で、choice_n がある）から、選択肢ごとの成績を求める。 */
export function drillStats(attempts) {
  return fold(attempts.filter((a) => a.mode === "drill" && a.choice_n != null), (a) => drillKey(a.question_id, a.choice_n));
}

/**
 * 表の「組合せ」の問（Ⓐ｜Ⓑ の表から、誤っている・不適当な組合せを1つ選ぶ問）を、一問一答で出せる形にする。
 * サイトのデータでは、表の問は drill が null。正答でない行は「正しい組合せ」、正答の行は「誤った組合せ」と決まるので、画面側で作る。
 * 「正しい組合せはどれか」の問は、対象にしない（正答でない行の、どこが誤りかが、データから分からないため）。
 * 論点は、問ごとに1つ（同じ問の行は、1回に1つまで）。出題回数（count）は、ない。
 */
const NEG_STEM = /(誤っている|不適当な|適切でない|正しくない)(もの|組合せ)/, POS_STEM = /正しい(もの|組合せ)/;
export function tableDrill(q) {
  if (!q || q.drill || !Array.isArray(q.columns) || !Array.isArray(q.choiceCells) || !q.choiceCells.length) return null;
  const ans = q.answer || [];
  if (ans.length !== 1 || ans[0] === "all") return null;
  const stem = String(q.stemHtml || "").replace(/<[^>]+>/g, "");
  if (!NEG_STEM.test(stem) || POS_STEM.test(stem)) return null;
  const a = Number(ans[0]);
  if (!(a >= 1 && a <= q.choiceCells.length)) return null;
  return {
    denom: null, phrase: false, table: true,
    items: q.choiceCells.map((_, i) => ({ n: i + 1, truth: i + 1 !== a, isAnswer: i + 1 === a, point: `tbl:${q.id}`, pointName: null, count: null, recent: null, principle: null, principleName: null })),
  };
}
/** 読み込んだ問題に、表の問の一問一答を足す（もとの配列は変えない） */
export const withTableDrill = (items) => items.map((q) => { const d = tableDrill(q); return d ? { ...q, drill: d } : q; });
export const isTableDrill = (q) => !!(q.drill && q.drill.table === true);

/** 選択肢が語句・式だけの問か（サイト側のデータ drill.phrase）。この問では、問題文を出し、「この問の正答か」を聞く。 */
export const isPhraseDrill = (q) => !!(q.drill && q.drill.phrase === true);

/**
 * 一問一答で、「はい」（1番目のボタン）が正解になるか。
 * ふつうの問：その記述が正しいか（item.truth）。語句だけの問：その選択肢が、その問の正答か（item.isAnswer）。
 * isAnswer がないデータ（古い版）では、問題の正答（q.answer）から求める。
 */
export function drillExpected(q, item) {
  if (!isPhraseDrill(q)) return item.truth;
  if (typeof item.isAnswer === "boolean") return item.isAnswer;
  const ans = q.answer || [];
  return ans[0] === "all" ? true : ans.map(String).includes(String(item.n));
}

/** 一問一答の記録を作る。judged は、利用者の判断（true＝「正しい」／「正答」、false＝「誤り」／「正答ではない」）。 */
export function makeDrillAttempt(q, item, judged, now = new Date(), uuid = () => crypto.randomUUID()) {
  return {
    id: uuid(), question_id: q.id, choice_n: item.n, mode: "drill",
    selected: judged ? "true" : "false", is_correct: judged === drillExpected(q, item), answered_at: now.toISOString(),
  };
}

/**
 * 選択肢の分類と優先度。まだ解いていないものは、よく出る論点（count/denom）・区分・直近の出題を優先する。
 * opts.pointSeen：同じ論点の、解いたことのある選択肢の状況 { n, lastOk }（あれば、まだ見ていない論点を先にする）。
 */
export function classifyDrill(q, item, s, now = new Date(), opts = {}) {
  if (s) return classifySeen(q, s, now);
  const includeC = opts.includeC ?? INCLUDE_RANK_C, includeD = opts.includeD ?? INCLUDE_RANK_D;
  if (q.rank === "D" && !includeD) return { bucket: 0, score: 0 };
  if (q.rank === "C" && !includeC) return { bucket: 0, score: 0 };
  const freq = (item.count ?? 0) / ((q.drill && q.drill.denom) || 1);
  let score = 100 * freq + rw(q) * 5 + Math.min(item.recent ?? 0, DRILL_RECENT_CAP) * DRILL_RECENT_BONUS + (isTableDrill(q) ? DRILL_TABLE_BONUS : 0);
  const ps = opts.pointSeen;
  if (ps && ps.n) score += ps.lastOk === false ? DRILL_POINT_WRONG_BONUS : -DRILL_POINT_SEEN_PENALTY * Math.min(ps.n, DRILL_POINT_SEEN_CAP);
  return { bucket: 3, score };
}

/** 論点ごとの、解いたことのある選択肢の数と、いちばん新しい解答の正誤 */
export function drillPointStats(questions, stats) {
  const m = new Map();
  for (const q of questions) {
    if (!q.drill) continue;
    for (const item of q.drill.items) {
      const s = item.point && stats.get(drillKey(q.id, item.n));
      if (!s) continue;
      const p = m.get(item.point) || { n: 0, lastAt: "", lastOk: null };
      p.n += 1;
      if (s.lastAt > p.lastAt) { p.lastAt = s.lastAt; p.lastOk = s.lastOk; }
      m.set(item.point, p);
    }
  }
  return m;
}

/**
 * 一問一答で出す選択肢を選ぶ。questions は絞り込み済みの問題。
 * 同じ論点（item.point）は、1回に1問まで。まだ解いていない選択肢は、「誤り」が答えのものを、一定の割合まで先に取る。
 * 戻り値：{ picked:[{q,item}], counts }
 */
export function selectDrill(questions, stats, { now = new Date(), size = SESSION_SIZE, includeC, includeD } = {}) {
  const b = { 1: [], 2: [], 3: [], 4: [] };
  const pstats = drillPointStats(questions, stats);
  for (const q of questions) {
    if (!q.drill) continue;
    for (const item of q.drill.items) {
      const s = stats.get(drillKey(q.id, item.n));
      const c = classifyDrill(q, item, s, now, { includeC, includeD, pointSeen: item.point ? pstats.get(item.point) : null });
      if (c.bucket) b[c.bucket === 1 && isCooling(s, now) ? 4 : c.bucket].push({ q, item, score: c.score, lastAt: s ? s.lastAt : "" });
    }
  }
  const cmp = (x, y) => y.score - x.score || x.lastAt.localeCompare(y.lastAt) || y.q.exam.localeCompare(x.q.exam) || x.q.num - y.q.num || x.item.n - y.item.n;
  for (const k of [1, 2, 3, 4]) b[k].sort(cmp);
  const out = [], used = new Set(), points = new Set();
  const ok = (x) => !used.has(x) && !(x.item.point && points.has(x.item.point));
  const push = (x) => { used.add(x); if (x.item.point) points.add(x.item.point); out.push(x); };
  const take = (list, n) => {
    let k = 0;
    for (const x of list) {
      if (k >= n || out.length >= size) break;
      if (!ok(x)) continue;
      push(x); k += 1;
    }
    return k;
  };
  // まだ解いていない選択肢：優先度の順に取るが、「誤り」が答えのものが DRILL_FALSE_SHARE に足りない間は、それを先に取る
  const falses = b[3].filter((x) => drillExpected(x.q, x.item) === false);
  let iAll = 0, iFalse = 0, newN = 0, newFalse = 0;
  const nextOf = (list, i) => { while (i < list.length && !ok(list[i])) i += 1; return i; };
  const takeNew = (n) => {
    let k = 0;
    while (k < n && out.length < size) {
      iAll = nextOf(b[3], iAll); iFalse = nextOf(falses, iFalse);
      const x = (newFalse < Math.round((newN + 1) * DRILL_FALSE_SHARE) && falses[iFalse]) || b[3][iAll];
      if (!x) break;
      push(x); k += 1; newN += 1; if (drillExpected(x.q, x.item) === false) newFalse += 1;
    }
    return k;
  };
  fillSession(b, size, take, takeNew);
  return { picked: out.map((x) => ({ q: x.q, item: x.item })), counts: { wrong: b[1].length + b[4].length, due: b[2].length, unsolved: b[3].length } };
}

/** 一問一答の成績（解いた選択肢の数・延べ回数・正解数） */
export function drillSummary(attempts) {
  const st = drillStats(attempts);
  let n = 0, correct = 0;
  for (const s of st.values()) { n += s.n; correct += s.correct; }
  return { solved: st.size, n, correct, acc: n ? correct / n : null };
}


// =====================================================================
// 記録の間引き（容量対策）：同じ問題（一問一答は、同じ選択肢）の記録は、最新 KEEP_PER_KEY 件まで
// =====================================================================
const attemptKey = (a) => (a.mode === "drill" && a.choice_n != null ? drillKey(a.question_id, a.choice_n) : a.question_id);

/** いま追加した記録 added と同じキーの記録のうち、古くて消してよいものの id を返す。 */
export function pruneIds(attempts, added, keep = KEEP_PER_KEY) {
  const key = attemptKey(added), drill = added.mode === "drill" && added.choice_n != null;
  const same = attempts.filter((a) => (a.mode === "drill" && a.choice_n != null) === drill && attemptKey(a) === key)
    .sort((x, y) => y.answered_at.localeCompare(x.answered_at));
  return same.slice(keep).map((a) => a.id);
}

/**
 * 記録の全体から、キーごとに keep 件を超えた古い分の id を返す（読み込んだときの間引き）。
 * 解答のたびの間引き（pruneIds）で消しそこねた分や、ログイン時に端末の記録とクラウドの記録が合わさって増えた分を、ここで片づける。
 */
export function overflowIds(attempts, keep = KEEP_PER_KEY) {
  const groups = new Map();
  for (const a of attempts) {
    const k = (a.mode === "drill" && a.choice_n != null ? "d:" : "q:") + attemptKey(a);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  const out = [];
  for (const g of groups.values()) {
    if (g.length <= keep) continue;
    g.sort((x, y) => y.answered_at.localeCompare(x.answered_at));
    out.push(...g.slice(keep).map((a) => a.id));
  }
  return out;
}


/** 一問一答の成績：科目別・区分別・章別（章は、先頭の章だけ）。数える単位は、選択肢。 */
export function aggregateDrill(items, dstats) {
  const bySubject = new Map(), byRank = new Map(), byChapter = new Map();
  for (const q of items) {
    if (!q.drill) continue;
    for (const item of q.drill.items) {
      const s = dstats.get(drillKey(q.id, item.n));
      addTo(bySubject, q.subject, q, s);
      addTo(byRank, q.rank || "-", q, s);
      if ((q.chapters || []).length) addTo(byChapter, q.chapters[0], q, s);
    }
  }
  const out = (m) => [...m.values()].map(withRates);
  return { bySubject: out(bySubject), byRank: out(byRank), byChapter: out(byChapter) };
}


// =====================================================================
// 無効にする記録：サイト側で、問題の中身が差し替わった回（問題IDは同じまま、問題文・選択肢・正答が変わった）。
// 差し替えより前の記録は、別の問題に対する記録なので、集計・復習から外し、保存先からも消す。
// 追加するときは、ここに1行足す（before は、差し替えを公開した時刻より後にする。日本時間の日付の終わりが無難）。
// =====================================================================
export const INVALIDATED = [
  // 令和4年度第2回（2023-02）の共通4科目・80問。2026年11月11日に差し替え。11月11日（日本時間）の終わりまでの記録を外す。
  { exam: "2023-02", subjects: ["ippan", "hourei", "design", "bunseki"], before: "2026-11-12T00:00:00+09:00", label: "令和4年度第2回（共通4科目）" },
];

/** その記録が、差し替え前の問題に対するものか */
export function isInvalidated(a, rules = INVALIDATED) {
  const t = Date.parse(a.answered_at);
  return rules.some((r) => r.subjects.some((s) => String(a.question_id).startsWith(`${r.exam}-${s}-`)) && !(t >= Date.parse(r.before)));
}

/** 記録を、残すもの（keep）と、外すもの（drop）に分ける */
export function splitInvalidated(attempts, rules = INVALIDATED) {
  const keep = [], drop = [];
  for (const a of attempts) (isInvalidated(a, rules) ? drop : keep).push(a);
  return { keep, drop };
}
