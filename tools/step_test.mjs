// ステップ学習の決まりのテスト（node tools/step_test.mjs）。ビルド後（_site/data/step があるとき）は、問題のデータも確かめる。
import fs from "node:fs";
import { emptyProgress, themeProgress, challengeStatus, themeState, recordFirst, recordRetry, rematchDue, pickRematch, startRematch, recordRematch, summary, daysBetween, mergeTheme, mergeProgress, canon, rankOf, round2Status, startRound2, recordRound2, round3Status, startRound3, finishRound3, HIST_KEEP } from "../src/assets/step/logic.js";
import { fetchProgress, saveThemes, deleteProgress } from "../src/assets/step/cloud.js";
import { renderQuestion, renderResult } from "../src/assets/practice/render.js";

let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log("✗", msg); } };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}：${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

const rules = { pass: 4, rematch_days: 3, rematch_size: 2 };
const theme = { id: "t", challenge: ["a", "b", "c", "d", "e"], rematch: ["r1", "r2", "r3"] };
const at = (s) => new Date(s);   // 端末の時刻で書く（暦の日付で数えるため）

// --- 5問中4問の正解で、そのままクリア
{
  const p = emptyProgress(), tp = themeProgress(p, "t");
  eq(themeState(undefined, theme, rules), "new", "記録なしは、まだ");
  eq(recordFirst(tp, theme, rules, "a", true, at("2026-12-25T10:00")), false, "1問目ではクリアしない");
  eq(themeState(tp, theme, rules), "doing", "途中");
  recordFirst(tp, theme, rules, "b", true); recordFirst(tp, theme, rules, "c", false); recordFirst(tp, theme, rules, "d", true);
  eq(challengeStatus(tp, theme, rules).next, "e", "次に解く問題");
  eq(recordFirst(tp, theme, rules, "e", true, at("2026-12-25T10:10")), true, "4問正解でクリア");
  const c = challengeStatus(tp, theme, rules);
  eq([c.correct, c.passed, c.cleared, c.pending], [4, true, true, ["c"]], "4問正解の状況（間違えた1問は、解き直しに残る）");
  eq(themeState(tp, theme, rules), "cleared", "クリア");
  recordFirst(tp, theme, rules, "c", true);
  eq(tp.first.c, false, "1回目の正誤は、上書きしない");
  // 再挑戦は3日後から
  eq(rematchDue(tp, rules, at("2026-12-27T23:59")).due, false, "2日後は、まだ");
  eq(rematchDue(tp, rules, at("2026-12-28T00:01")).due, true, "3日後の0時から");
  // 外したら翌日から
  startRematch(tp, pickRematch(tp, theme, rules, () => 0));
  const [x, y] = tp.rematch.run.ids;
  eq(recordRematch(tp, theme, x, true, at("2026-12-28T09:00")), null, "1問目では決まらない");
  eq(recordRematch(tp, theme, y, false, at("2026-12-28T09:05")), "missed", "1問外すと、定着しない");
  eq(themeState(tp, theme, rules), "cleared", "外しても、クリアのまま");
  eq(rematchDue(tp, rules, at("2026-12-28T20:00")).due, false, "外した当日は、できない");
  eq(rematchDue(tp, rules, at("2026-12-29T06:00")).due, true, "翌日から、できる");
  const second = pickRematch(tp, theme, rules, () => 0);
  ok(second.some((id) => ![x, y].includes(id)), "2回目は、まだ出していない問題を先に使う");
  startRematch(tp, second);
  recordRematch(tp, theme, second[0], true, at("2026-12-29T07:00"));
  eq(recordRematch(tp, theme, second[1], true, at("2026-12-29T07:01")), "mastered", "全部正解で定着");
  eq(themeState(tp, theme, rules), "mastered", "定着");
  eq(rematchDue(tp, rules, at("2027-01-10T00:00")).due, false, "定着のあとは、再挑戦を出さない");
}
// --- 3問正解：解き直して全部正解すると、クリア
{
  const p = emptyProgress(), tp = themeProgress(p, "t");
  for (const [id, v] of [["a", true], ["b", false], ["c", false], ["d", true], ["e", true]]) recordFirst(tp, theme, rules, id, v);
  let c = challengeStatus(tp, theme, rules);
  eq([c.done, c.passed, c.cleared, c.pending], [true, false, false, ["b", "c"]], "3問正解は、解き直しが要る");
  eq(recordRetry(tp, theme, rules, "b", false), false, "解き直しで間違えても、残る");
  eq(recordRetry(tp, theme, rules, "b", true), false, "1問残っていれば、まだ");
  eq(recordRetry(tp, theme, rules, "c", true, at("2026-12-25T11:00")), true, "全部解き直すと、クリア");
  c = challengeStatus(tp, theme, rules);
  eq([c.correct, c.passed, c.cleared, c.pending], [3, false, true, []], "1回目の正解数は、3のまま");
  recordRetry(tp, theme, rules, "a", true);
  eq(tp.fixed, ["b", "c"], "1回目に正解した問題は、解き直しに数えない");
  const s = summary(p, [theme, { id: "u", challenge: ["z"], rematch: ["y"] }], rules, at("2026-12-28T12:00"));
  eq([s.total, s.cleared, s.mastered, s.due.map((t) => t.id)], [2, 1, 0, ["t"]], "地図のまとめ");
}
// --- 問題の入れ替えがあっても、いまの問題だけで数える
{
  const tp = { first: { a: true, old: false }, fixed: [] };
  const c = challengeStatus(tp, theme, rules);
  eq([c.answered, c.pending], [1, []], "外した問題の記録は、数えない");
}
eq(daysBetween(at("2026-12-25T23:50"), at("2026-12-26T00:10")), 1, "日付で数える");

// --- 端末どうしの合わせ方
{
  const A = { first: { a: true, b: false }, fixed: [], clearedAt: undefined };
  const B = { first: { a: true, b: false, c: true, d: true, e: true }, fixed: ["b"], clearedAt: "2026-12-25T01:00:00.000Z" };
  eq(mergeTheme(A, undefined), A, "片方だけなら、そのまま");
  const m = mergeTheme(A, B);
  eq([Object.keys(m.first).length, m.fixed, m.clearedAt], [5, ["b"], "2026-12-25T01:00:00.000Z"], "進んでいるほうが残る");
  eq(canon(mergeTheme(B, A)), canon(m), "順を入れ替えても、同じ結果");
  // クリアの日時は早いほう、定着は片方にあれば残る。定着のあとは、解いている途中の再挑戦を残さない
  const C = { first: { a: false }, fixed: ["a"], clearedAt: "2026-12-20T00:00:00.000Z", rematch: { used: ["r1"], run: { ids: ["r2", "r3"], res: {} } } };
  const D = { first: { a: true }, fixed: [], clearedAt: "2026-12-22T00:00:00.000Z", masteredAt: "2026-12-26T00:00:00.000Z", rematch: { used: ["r2", "r3"] } };
  const m2 = mergeTheme(C, D);
  eq([m2.clearedAt, m2.masteredAt, m2.first.a, m2.rematch.run, [...m2.rematch.used].sort()], ["2026-12-20T00:00:00.000Z", "2026-12-26T00:00:00.000Z", false, undefined, ["r1", "r2", "r3"]], "クリアは早いほう、定着は残る");
  eq(canon(mergeTheme(D, C)), canon(m2), "順を入れ替えても、同じ結果（定着）");
  // 外した再挑戦は、あとのほうを残す
  const E1 = { first: {}, fixed: [], clearedAt: "x", rematch: { lastAt: "2026-12-28T00:00:00.000Z", used: ["r1", "r2"] } };
  const E2 = { first: {}, fixed: [], clearedAt: "x", rematch: { lastAt: "2026-12-29T00:00:00.000Z", used: ["r3"] } };
  eq(mergeTheme(E1, E2).rematch.lastAt, "2026-12-29T00:00:00.000Z", "外した日は、あとのほう");
  const r = mergeProgress({ t: B, u: A }, { t: A, v: D });
  eq([Object.keys(r.themes).sort(), [...r.push].sort()], [["t", "u", "v"], ["t", "u"]], "クラウドとちがうテーマだけを書く");
  eq(mergeProgress({ t: B }, { t: JSON.parse(JSON.stringify(B)) }).push, [], "同じなら、書かない");
  eq(canon({ b: 1, a: undefined, c: [{ y: 1, x: 2 }] }), '{"b":1,"c":[{"x":2,"y":1}]}', "キーの順をそろえる");
}
// --- 履歴（1回目に選んだ選択肢、解き直しの回数、再挑戦の1回ごとの結果）は、進み具合と同じ所に残り、合わせても欠けない
{
  const p = emptyProgress(), tp = themeProgress(p, "t");
  recordFirst(tp, theme, rules, "a", false, at("2026-12-25T10:00"), "3");
  recordFirst(tp, theme, rules, "a", true, at("2026-12-26T10:00"), "1");
  eq([tp.sel.a, tp.startedAt, tp.first.a], ["3", at("2026-12-25T10:00").toISOString(), false], "1回目に選んだ選択肢と、始めた日時は、書きかえない");
  recordRetry(tp, theme, rules, "a", false); recordRetry(tp, theme, rules, "a", true); recordRetry(tp, theme, rules, "a", true);
  eq(tp.retries.a, 2, "解き直しの回数は、正解するまでを数える");
  for (const [id, v] of [["b", true], ["c", true], ["d", true], ["e", true]]) recordFirst(tp, theme, rules, id, v, at("2026-12-25T10:05"), "2");
  for (let i = 0; i < HIST_KEEP + 3; i++) {
    delete tp.masteredAt;
    const ids = pickRematch(tp, theme, rules, () => 0); startRematch(tp, ids);
    ids.forEach((id, k) => recordRematch(tp, theme, id, k === 0, new Date(at("2027-01-01T09:00").getTime() + i * 86400000)));
  }
  eq([tp.hist.length, tp.hist.at(-1).ok, tp.hist.at(-1).n], [HIST_KEEP, 1, 2], "再挑戦の履歴は、新しいほうから決まった回数だけ残す");
  ok(new TextEncoder().encode(JSON.stringify(tp)).length < 3000, "履歴がいっぱいでも、1行の上限（4 KB）に収まる");
  const other = { first: { a: false }, fixed: [], sel: { a: "4", z: "5" }, retries: { a: 5 }, startedAt: "2026-12-24T00:00:00.000Z", hist: [{ at: "2026-12-30T00:00:00.000Z", ok: 0, n: 2 }, tp.hist[3]] };
  const m = mergeTheme(tp, other);
  eq([m.sel.a, m.sel.z, m.retries.a, m.startedAt, m.hist.length, m.hist.at(-1).at], ["3", "5", 5, "2026-12-24T00:00:00.000Z", HIST_KEEP, tp.hist.at(-1).at], "合わせても、履歴は欠けない");
  eq(canon(mergeTheme(other, tp)), canon(m), "順を入れ替えても、同じ結果（履歴）");
}
// --- 称号
{
  const ranks = [{ share: 0, name: "一" }, { share: 0.25, name: "二" }, { share: 0.6, name: "三" }, { share: 1, name: "四" }];
  eq([0, 1, 2, 3, 4].map((n) => rankOf(ranks, n, 4).name), ["一", "二", "二", "三", "四"], "4テーマの称号");
  eq(rankOf(ranks, 0, 4).next, { name: "二", more: 1 }, "次の称号まで");
  eq(rankOf(ranks, 4, 4).next, null, "最後の称号");
  eq([0, 17, 18, 41, 42, 69, 70].map((n) => rankOf(ranks, n, 70).level), [1, 1, 2, 2, 3, 3, 4], "70テーマの称号");
}
// --- クラウドの読み書き（偽物の client で、呼び方を確かめる）
{
  const calls = [];
  const rows = [{ theme_id: "t", data: { first: {} } }];
  const client = { from: (t) => ({
    select: (c) => { calls.push(["select", t, c]); return Promise.resolve({ data: rows, error: null }); },
    upsert: (r, o) => { calls.push(["upsert", t, r.map((x) => [x.user_id, x.theme_id, !!x.updated_at]), o]); return Promise.resolve({ error: null }); },
    delete: () => ({ not: (...a) => { calls.push(["delete", t, a]); return Promise.resolve({ error: null }); } }),
  }) };
  eq(await fetchProgress(client), { t: { first: {} } }, "読み込み");
  await saveThemes(client, "U", { t: { first: {} } }); await saveThemes(client, "U", {}); await deleteProgress(client);
  eq(calls, [["select", "course_progress", "theme_id,data"], ["upsert", "course_progress", [["U", "t", true]], { onConflict: "user_id,theme_id" }], ["delete", "course_progress", ["theme_id", "is", null]]], "クラウドの呼び方");
}

// --- 2周目：クリアのあとに挑める。4問正解でクリア。届かなければ、翌日から
{
  const t2 = { ...theme, round2: ["x1", "x2", "x3", "x4", "x5"] };
  const tp = { first: {}, fixed: [] };
  eq(round2Status(tp, theme, rules).has, false, "round2 のないテーマには、2周目がない");
  eq([round2Status(tp, t2, rules).open, round2Status(tp, t2, rules).due], [false, false], "クリアの前は、挑めない");
  tp.clearedAt = at("2026-12-25T10:00").toISOString();
  eq(round2Status(tp, t2, rules, at("2026-12-25T10:01")).due, true, "クリアしたら、すぐ挑める");
  startRound2(tp, t2);
  ["x1", "x2", "x3"].forEach((id) => eq(recordRound2(tp, t2, rules, id, true, at("2026-12-25T11:00")), null, "途中は null"));
  recordRound2(tp, t2, rules, "x4", false, at("2026-12-25T11:00"));
  eq(recordRound2(tp, t2, rules, "x5", false, at("2026-12-25T11:00")), "missed", "3問正解は、届かない");
  eq([round2Status(tp, t2, rules, at("2026-12-25T23:00")).due, round2Status(tp, t2, rules, at("2026-12-26T00:01")).due], [false, true], "届かなかった当日はできず、翌日からできる");
  const half = JSON.parse(JSON.stringify(tp));
  startRound2(tp, t2);
  ["x1", "x2", "x3", "x4"].forEach((id) => recordRound2(tp, t2, rules, id, true, at("2026-12-26T09:00")));
  eq(recordRound2(tp, t2, rules, "x5", false, at("2026-12-26T09:00")), "cleared", "4問正解で、2周目クリア");
  const st = round2Status(tp, t2, rules, at("2026-12-27T09:00"));
  eq([st.cleared, st.due, tp.r2.tries.map((h) => h.ok), tp.r2.run, tp.r2.lastAt], [true, false, [3, 4], undefined, undefined], "クリアのあとは出さず、挑んだ記録が残る");
  const m = mergeTheme(half, tp);
  eq([m.r2.clearedAt, m.r2.tries.length, m.r2.lastAt, m.r2.run], [tp.r2.clearedAt, 2, undefined, undefined], "端末どうしを合わせると、2周目のクリアと記録が残る");
  eq(canon(mergeTheme(tp, half)), canon(m), "合わせる順を入れ替えても、同じ");
  const s2 = summary({ themes: { t: tp } }, [t2, theme], rules, at("2026-12-27T09:00"));
  eq([s2.r2Total, s2.r2Cleared], [1, 1], "地図のまとめに、2周目の数");
}

// --- ビルド後のデータ：テーマの問題が全部そろい、正答が1つあり、描画できる
// ---- 3周目（本番の形）
{
  const at = (x) => new Date(x);
  const mock = { id: "r3-x-2026-02", n: 20, pass: 12, minutes: 60 };
  const all = (k) => Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, i < k]));
  const tp = { first: {}, fixed: [] };
  eq(round3Status(tp, mock).due, true, "3周目は、はじめから挑める");
  startRound3(tp, at("2026-12-29T10:00:00"));
  tp.r3.run.sel[1] = "3";
  ok(Math.abs(round3Status(tp, mock, at("2026-12-29T10:20:00")).left - 40 * 60000) < 1000, "残りの時間は、始めた時刻から数える");
  ok(round3Status(tp, mock, at("2026-12-29T11:00:01")).left < 0, "60分を過ぎると、残りが負になる");
  eq(finishRound3(tp, mock, all(11), at("2026-12-29T10:50:00")), "missed", "11問は、届かない");
  eq([tp.r3.tries.length, tp.r3.tries[0].ok, tp.r3.tries[0].sec, tp.r3.tries[0].sel[1], !!tp.r3.run, !!tp.r3.lastAt], [1, 11, 3000, "3", false, true], "解いた記録と、選んだ答えが残る");
  eq(round3Status(tp, mock, at("2026-12-29T23:00:00")).due, false, "届かなかった日は、もう挑めない");
  eq(round3Status(tp, mock, at("2026-12-30T00:01:00")).due, true, "翌日から挑める");
  startRound3(tp, at("2026-12-30T09:00:00"));
  eq(finishRound3(tp, mock, all(12), at("2026-12-30T11:00:00")), "cleared", "12問でクリア");
  eq([tp.r3.tries.length, tp.r3.tries[1].sec, "sel" in tp.r3.tries[0], !!tp.r3.clearedAt, tp.r3.lastAt], [2, 3600, false, true, undefined], "時間は上限まで。選んだ答えは、直近の1回だけ");
  eq(round3Status(tp, mock, at("2026-12-30T12:00:00")).best, 12, "最高の正解数");
  startRound3(tp, at("2026-12-31T09:00:00"));
  eq(finishRound3(tp, mock, all(5), at("2026-12-31T09:30:00")), "missed", "クリアのあとに届かなくても");
  eq([!!tp.r3.clearedAt, round3Status(tp, mock, at("2026-12-31T10:00:00")).due], [true, true], "クリアは消えず、すぐに挑める");
  // 端末どうし：途中の分は、採点が済んでいれば残さない
  const a = { first: {}, fixed: [], r3: { run: { at: "2026-12-29T10:00:00.000Z", sel: { 2: "1" } } } };
  const b = { first: {}, fixed: [], r3: { tries: [{ at: "2026-12-29T10:40:00.000Z", start: "2026-12-29T10:00:00.000Z", ok: 13, n: 20, sec: 2400, sel: {} }], clearedAt: "2026-12-29T10:40:00.000Z" } };
  const m = mergeTheme(a, b);
  eq([!!m.r3.run, m.r3.clearedAt, m.r3.tries.length], [false, "2026-12-29T10:40:00.000Z", 1], "別の端末で採点を終えたら、途中の分は残さない");
  const c = { first: {}, fixed: [], r3: { run: { at: "2026-12-30T10:00:00.000Z", sel: {} } } };
  eq(mergeTheme(c, b).r3.run?.at, "2026-12-30T10:00:00.000Z", "あとで始めた分は、残す");
  eq(canon(mergeTheme(a, b)), canon(mergeTheme(b, a)), "3周目の合わせ方は、順によらない");
}

const dir = new URL("../_site/data/step/", import.meta.url);
if (fs.existsSync(dir)) {
  const page = fs.readFileSync(new URL("../_site/step/index.html", import.meta.url), "utf8");
  const course = JSON.parse(page.match(/course: (\{.*\}) \};<\/script>/)[1]);
  const used1 = new Set(course.themes.flatMap((t) => [...t.challenge, ...t.rematch]));
  for (const t of course.themes) {
    const items = JSON.parse(fs.readFileSync(new URL(`${t.id}.json`, dir), "utf8"));
    const byId = new Map(items.map((q) => [q.id, q]));
    for (const id of [...t.challenge, ...t.rematch]) {
      const q = byId.get(id);
      ok(q, `${t.id}: ${id} がデータにない`);
      if (!q) continue;
      ok(q.stemHtml && q.answer.length === 1 && q.answer[0] !== "all", `${t.id}: ${id} は、問題文と1つの正答が要る`);
      ok(q.hasExplanation, `${t.id}: ${id} に解説がない`);
      // 過去問が足りないテーマに混ぜる、オリジナル問題（誤っているものを選ぶ形で、選択肢ごとの説明がそろっている）
      if (q.own) ok(!q.ext && q.choices.length === 5 && q.choiceNotes.length === 5 && q.choiceNotes.filter((n) => n.isAnswer).length === 1 && /誤っているもの/.test(q.stemHtml) && /^誤り/.test(q.choiceNotes[q.answer[0] - 1].html.replace(/<[^>]+>/g, "")) && q.choiceNotes.filter((n) => /^正しい/.test(n.html.replace(/<[^>]+>/g, ""))).length === 4, `${t.id}: ${id} は、誤っているものを選ぶ形にし、説明を「誤り。」1つと「正しい。」4つで始める`);
      else ok(q.exam >= (t.elective ? "2015-08" : "2019-02") && q.exam <= "2024-08", `${t.id}: ${id} は、${t.elective ? "2015年8月" : "2019年2月"}〜2024年8月の回から選ぶ`);
      ok(renderQuestion(q, { base: "/sokuteishi/", index: 1, total: 5 }).includes("p-check") && renderResult(q, { base: "/sokuteishi/", ok: true }).includes("pverdict"), `${t.id}: ${id} を描画できない`);
    }
    for (const id of t.round2 || []) {
      const q = byId.get(id);
      ok(q, `${t.id}: 2周目の ${id} がデータにない`);
      if (!q) continue;
      ok(q.stemHtml && q.answer.length === 1 && q.answer[0] !== "all" && q.hasExplanation, `${t.id}: 2周目の ${id} は、問題文と1つの正答と解説が要る`);
      ok(q.own || (q.exam >= (t.elective ? "2015-08" : "2019-02") && q.exam <= "2025-08"), `${t.id}: 2周目の ${id} は、2025年8月までの回から選ぶ（2026年の回は、模擬試験に取っておく）`);
      ok(!used1.has(id), `${t.id}: 2周目の ${id} は、1周目（どこかのテーマの挑む・再挑戦）に出ている`);
      if (q.ext) { const tx = (n) => n.html.replace(/<[^>]+>/g, ""), pos = /正しいもの/.test(q.stemHtml), key = pos ? /^正しい/ : /^誤り/, rest = pos ? /^誤り/ : /^正しい/; ok(q.choices.length === 5 && q.choiceNotes.length === 5 && q.choiceNotes.filter((n) => n.isAnswer).length === 1 && key.test(tx(q.choiceNotes[q.answer[0] - 1])) && q.choiceNotes.filter((n) => rest.test(tx(n))).length === 4 && /公表試験問題/.test(q.source), `${t.id}: ほかの試験の問題 ${id} は、正答が1つで、説明が5つあり、出典を書く`); }
      else if (q.own) ok(q.choices.length === 5 && q.choiceNotes.length === 5 && q.choiceNotes.filter((n) => n.isAnswer).length === 1 && /誤っているもの/.test(q.stemHtml) && /^誤り/.test(q.choiceNotes[q.answer[0] - 1].html.replace(/<[^>]+>/g, "")) && q.choiceNotes.filter((n) => /^正しい/.test(n.html.replace(/<[^>]+>/g, ""))).length === 4, `${t.id}: オリジナル問題 ${id} は、誤りの選択肢が1つで、説明がそれと合うこと`);
      ok(renderQuestion(q, { base: "/sokuteishi/", index: 1, total: 5 }).includes("p-check"), `${t.id}: 2周目の ${id} を描画できない`);
    }
    const exams = (ids) => ids.map((id) => byId.get(id)?.exam + byId.get(id)?.subject);
    if (!t.few) ok(!exams(t.rematch).some((e) => exams(t.challenge).includes(e)), `${t.id}: 再挑戦は、挑むと別の回の問題にする`);
  }
  // 3周目：1科目の20問。1周目・2周目に出ていない回の問題で、問題文・1つの正答・解説がある
  const usedAll = new Set(course.themes.flatMap((t) => [...t.challenge, ...t.rematch, ...(t.round2 || [])]));
  for (const m of course.mocks || []) {
    const items = JSON.parse(fs.readFileSync(new URL(`${m.id}.json`, dir), "utf8"));
    ok(items.length === m.n && m.n === 20 && m.pass === 12 && m.minutes === 60, `${m.id}: 20問・12問でクリア・60分にする`);
    eq(items.map((q) => q.num), Array.from({ length: items.length }, (_, i) => i + 1), `${m.id}: 問の番号の順`);
    for (const q of items) {
      ok(q.subject === m.subject && q.exam === m.exam && !usedAll.has(q.id), `${m.id}: ${q.id} は、その回・その科目の、1周目・2周目に出ていない問題にする`);
      ok(q.stemHtml && q.answer.length === 1 && q.answer[0] !== "all" && q.hasExplanation, `${m.id}: ${q.id} は、問題文と1つの正答と解説が要る`);
      ok(renderResult(q, { base: "/sokuteishi/", ok: false }).includes("pverdict"), `${m.id}: ${q.id} を描画できない`);
    }
  }
  ok((course.mocks || []).filter((m) => !m.elective).length === 8 && (course.mocks || []).filter((m) => m.elective).length === 4, "3周目は、共通4科目が2回分ずつ、選択科目が1回分ずつ");
  console.log(`データ：${course.themes.length} テーマ`);
  console.log(`3周目：${(course.mocks || []).length} 回分`);
}
console.log(fail ? `失敗 ${fail} 件` : "すべて成功");
process.exit(fail ? 1 : 0);
