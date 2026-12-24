// ステップ学習の決まりのテスト（node tools/step_test.mjs）。ビルド後（_site/data/step があるとき）は、問題のデータも確かめる。
import fs from "node:fs";
import { emptyProgress, themeProgress, challengeStatus, themeState, recordFirst, recordRetry, rematchDue, pickRematch, startRematch, recordRematch, summary, daysBetween } from "../src/assets/step/logic.js";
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

// --- ビルド後のデータ：テーマの問題が全部そろい、正答が1つあり、描画できる
const dir = new URL("../_site/data/step/", import.meta.url);
if (fs.existsSync(dir)) {
  const page = fs.readFileSync(new URL("../_site/step/index.html", import.meta.url), "utf8");
  const course = JSON.parse(page.match(/course: (\{.*\}) \};<\/script>/)[1]);
  for (const t of course.themes) {
    const items = JSON.parse(fs.readFileSync(new URL(`${t.id}.json`, dir), "utf8"));
    const byId = new Map(items.map((q) => [q.id, q]));
    for (const id of [...t.challenge, ...t.rematch]) {
      const q = byId.get(id);
      ok(q, `${t.id}: ${id} がデータにない`);
      if (!q) continue;
      ok(q.stemHtml && q.answer.length === 1 && q.answer[0] !== "all", `${t.id}: ${id} は、問題文と1つの正答が要る`);
      ok(q.hasExplanation, `${t.id}: ${id} に解説がない`);
      ok(q.exam >= "2019-02" && q.exam <= "2024-08", `${t.id}: ${id} は、2019年2月〜2024年8月の回から選ぶ`);
      ok(renderQuestion(q, { base: "/sokuteishi/", index: 1, total: 5 }).includes("p-check") && renderResult(q, { base: "/sokuteishi/", ok: true }).includes("pverdict"), `${t.id}: ${id} を描画できない`);
    }
    const exams = (ids) => ids.map((id) => byId.get(id)?.exam + byId.get(id)?.subject);
    ok(!exams(t.rematch).some((e) => exams(t.challenge).includes(e)), `${t.id}: 再挑戦は、挑むと別の回の問題にする`);
  }
  console.log(`データ：${course.themes.length} テーマ`);
}
console.log(fail ? `失敗 ${fail} 件` : "すべて成功");
process.exit(fail ? 1 : 0);
