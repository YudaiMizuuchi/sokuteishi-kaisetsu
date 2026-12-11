// 演習ページの画面の動作確認（jsdom）。Supabase・Google には、つながない（偽のクライアントを差し込む）。
//
// 使い方（jsdom は、サイトの依存に入れていない。作業用のフォルダに入れて、場所を NODE_PATH で渡す）：
//   mkdir -p /tmp/jt && cd /tmp/jt && npm init -y && npm i jsdom
//   cd <リポジトリ> && npm run build
//   NODE_PATH=/tmp/jt/node_modules node tools/practice_smoke.cjs
//
// 仕組み：ビルド結果（_site/practice/index.html と _site/data/*.json）を読み、src/assets/practice/ の ES モジュールを、
// import／export を外して1本につなげ、jsdom の中で実行する。dynamic import（supabase-js）は、偽の createClient に置き換える。
// 新しい確認を足すときは、下の scenarios に、関数を1つ足す。boot() の引数で、URL のハッシュ・端末の記録・クラウドの記録・
// ログインの有無・データの書き換え（patchData）を指定できる。
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const root = path.join(__dirname, "..");
const KEY = "sokuteishi.practice.v1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (d) => new Date(Date.now() - d * 86400000).toISOString();
const loadJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, "_site", rel), "utf8"));

async function boot({ hash = "", local = [], cloud = null, signedIn = false, patchData = null, rpcFails = false, storage = {} } = {}) {
  const html = fs.readFileSync(path.join(root, "_site/practice/index.html"), "utf8").replace(/<script type="module"[^>]*><\/script>/, "");
  const strip = (f) => fs.readFileSync(path.join(root, "src/assets/practice", f), "utf8").replace(/^import [^;]*;\s*$/gm, "").replace(/^export /gm, "");
  const code = ["logic.js", "config.js", "cloud.js", "store.js", "render.js", "practice.js"].map(strip).join("\n")
    .replace('await import("./vendor/supabase.js")', "({createClient:window.__fakeCreate})");
  const dom = new JSDOM(html, { url: "https://aoi-s-office.jp/sokuteishi/practice/" + hash, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = async (u) => {
    const p = String(u).replace(/^.*\/sokuteishi/, "").split("?")[0];
    try {
      const d = JSON.parse(fs.readFileSync(path.join(root, "_site", p), "utf8"));
      if (patchData) patchData(p, d);
      return { ok: true, status: 200, json: async () => d };
    } catch { return { ok: false, status: 404 }; }
  };
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.confirm = () => true;
  if (!w.crypto.randomUUID) w.crypto.randomUUID = () => require("crypto").randomUUID();
  const rows = cloud || [];
  const log = { rpc: [], signOut: null, oauth: null };
  let listener = null, on = signedIn;
  const session = () => (on ? { user: { id: "u1", email: "x@example.com", user_metadata: { name: "テスト太郎" } } } : null);
  w.__fakeCreate = () => ({
    rpc: async (name) => { log.rpc.push(name); if (rpcFails) return { error: { message: "function not found" } }; rows.length = 0; return { error: null }; },
    auth: {
      getSession: async () => ({ data: { session: session() } }),
      onAuthStateChange: (cb) => { listener = cb; return { data: { subscription: {} } }; },
      signOut: async (o) => { log.signOut = o || {}; on = false; listener && listener("SIGNED_OUT", null); },
      signInWithOAuth: async (a) => { log.oauth = a; return { error: null }; },
    },
    from: () => ({
      select: () => ({ order() { return this; }, range: (a, b) => Promise.resolve({ data: rows.slice(a, b + 1), error: null }) }),
      upsert: (l) => { for (const r of l) if (!rows.some((x) => x.id === r.id)) rows.push(r); return Promise.resolve({ error: null }); },
      delete: () => ({
        not: () => { rows.length = 0; return Promise.resolve({ error: null }); },
        in: (c, ids) => { for (const id of ids) { const i = rows.findIndex((r) => r.id === id); if (i >= 0) rows.splice(i, 1); } return Promise.resolve({ error: null }); },
      }),
    }),
  });
  w.PRACTICE_CONFIG = { base: "/sokuteishi/", contact: "https://forms.example/x" };
  w.localStorage.setItem(KEY, JSON.stringify(local));
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  w.eval(code);
  await sleep(600);
  const $ = (s) => w.document.querySelector(s);
  const $$ = (s) => [...w.document.querySelectorAll(s)];
  const text = (s) => { const e = $(s); return e ? e.textContent.replace(/\s+/g, " ").trim() : ""; };
  const change = (el) => el.dispatchEvent(new w.Event("change", { bubbles: true }));
  const key = (k) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true }));
  const stored = () => JSON.parse(w.localStorage.getItem(KEY) || "[]");
  const item = (k) => JSON.parse(w.localStorage.getItem(k) || "null");
  return { w, $, $$, text, change, key, rows, log, stored, item };
}

let fail = 0;
const ok = (cond, msg) => { console.log((cond ? "  ✓ " : "  ✗ ") + msg); if (!cond) fail++; };
const A = (qid, okv, d, x = {}) => ({ id: `${qid}-${d}-${x.choice_n || 0}`, question_id: qid, choice_n: null, mode: "exam", selected: "1", is_correct: okv, answered_at: day(d), ...x });

const scenarios = {
  async "五肢択一：絞り込み→解答→記録"() {
    const exam = loadJson("data/meta.json").exams[0].key;
    const p = await boot({ hash: `#subject=hourei&exam=${exam}` });
    p.$("#p-start").click(); await sleep(500);
    ok(/問から始めます/.test(p.text("#p-status")), "始められる：" + p.text("#p-status"));
    const first = p.$('#p-stage input[name=choice]'); first.checked = true; p.change(first);
    p.$("#p-check").click(); await sleep(100);
    ok(!!p.$(".pverdict") && p.stored().length === 1 && p.stored()[0].mode === "exam", "答え合わせ→端末に1件（mode=exam）");
    ok(p.$$("#p-result a").every((a) => a.target === "_blank"), "結果のリンクは、すべて新しいタブ");
  },
  async "復習：間違えた→日がたった→未解答の順"() {
    const qs = loadJson("data/hourei.json"); const exam = qs[0].exam; const ids = qs.filter((q) => q.exam === exam).map((q) => q.id);
    const p = await boot({ hash: `#tab=review&subject=hourei&exam=${exam}`, local: [A(ids[0], false, 2), A(ids[1], true, 40), A(ids[2], true, 0.01)] });
    p.$("#f-size").value = "5"; p.$("#p-start").click(); await sleep(500);
    ok(/1 問（直近で間違えた）・1 問（日がたった）/.test(p.text("#p-status")), p.text("#p-status"));
    ok(p.$(".pq").dataset.id === ids[0], "最初に、間違えた問題が出る");
  },
  async "一問一答：ふつうの問と、語句だけの問（drill.phrase）"() {
    const qs = loadJson("data/hourei.json").filter((q) => q.drill && q.answer.length === 1);
    const normal = qs.find((q) => !q.drill.phrase), phrase = qs.find((q) => q.drill.phrase) || qs.find((q) => q.id !== normal.id && q.exam === normal.exam);
    const exam = normal.exam, target = qs.find((q) => q.exam === exam && q.id !== normal.id) || phrase;
    // target を、語句だけの問として扱わせる（データに phrase がない版でも、確かめられるように）
    const patch = (pth, d) => { if (pth.endsWith("hourei.json")) { const q = d.find((x) => x.id === target.id); q.drill.phrase = true; q.drill.items.forEach((it) => { it.isAnswer = q.answer.map(String).includes(String(it.n)); }); } };
    const ansN = Number(target.answer[0]);
    const p = await boot({ hash: `#tab=drill&subject=hourei&exam=${exam}`, patchData: patch,
      local: [A(target.id, false, 3, { choice_n: ansN, mode: "drill", selected: "false" }), A(normal.id, false, 2, { choice_n: normal.drill.items[0].n, mode: "drill", selected: "true" })] });
    p.$("#f-size").value = "5"; p.$("#p-start").click(); await sleep(500);
    for (let i = 0; i < 2; i++) {
      const art = p.$(".pdrill"), isPhrase = art.classList.contains("pdrill-phrase");
      ok(!/論点：/.test(p.text("#p-stage")), `${art.dataset.id}#${art.dataset.n}：答える前に、論点を出さない`);
      if (isPhrase) {
        ok(!!p.$(".pstem-open") && !p.$("details.pstem") && /正答（これが答え）/.test(p.text(".pjudge")), "語句の問：問題文が開いていて、ボタンは「正答／正答ではない」");
        p.key("1"); await sleep(80);
        ok(/✓ 正解です/.test(p.text(".pverdict")), "語句の問：正答の選択肢に「正答」→正解（isAnswer で判定）");
      } else {
        ok(!!p.$("details.pstem") && /正しい（1）/.test(p.text(".pjudge")), "ふつうの問：問題文は折りたたみ、ボタンは「正しい／誤り」");
        p.key("1"); await sleep(80);
        ok(!!p.$(".pverdict"), "ふつうの問：答えられる");
      }
      ok(/論点：/.test(p.text("#p-result")), "答えたあとに、論点が出る");
      p.$("#p-next").click(); await sleep(80);
    }
    ok(p.stored().slice(2).every((r) => r.mode === "drill" && Number.isInteger(r.choice_n)), "記録は mode=drill・選択肢番号つき");
  },
  async "成績：五肢択一／一問一答の切り替え"() {
    const qs = loadJson("data/hourei.json"); const dq = qs.filter((q) => q.drill).slice(0, 4);
    const local = [A(qs[0].id, true, 1), A(qs[1].id, false, 1), ...dq.flatMap((q) => q.drill.items.map((it) => A(q.id, true, 1, { choice_n: it.n, mode: "drill", selected: "true" })))];
    const p = await boot({ hash: "#tab=stats", local });
    await sleep(300);
    ok(/解いた問題 2 \//.test(p.text(".pstats")), "五肢択一：解いた問題 2");
    p.$$(".pview button").find((b) => b.dataset.view === "drill").click(); await sleep(500);
    ok(/解いた選択肢/.test(p.text(".pstats")) && /view=drill/.test(p.w.location.hash), "一問一答に切り替わる（ハッシュに残る）");
  },
  async "ログイン：取り込み・間引き・差し替え前の記録の除外・アカウント削除"() {
    const qs = loadJson("data/hourei.json"); const q0 = qs.find((q) => !q.id.startsWith("2023-02-"));
    const cloud = Array.from({ length: 10 }, (_, i) => ({ ...A(q0.id, false, 30 - i), id: "old" + i }));
    cloud.push({ ...A("2023-02-hourei-01", true, 0), id: "inv", answered_at: "2026-11-10T03:00:00+00:00" });
    const p = await boot({ hash: `#subject=hourei&exam=${q0.exam}`, signedIn: true, cloud, local: [A(qs[5].id, true, 1)] });
    ok(/でログイン中/.test(p.text("#p-auth-box")) && p.stored().length === 0, "ログイン中の表示。端末の記録は、クラウドへ取り込まれて空に");
    ok(!p.rows.some((r) => r.id === "inv") && /成績と復習から外しました/.test(p.text("#p-record")), "差し替え前（2023-02 共通科目）の記録を外して、案内を出す");
    p.$("#p-start").click(); await sleep(500);
    let guard = 0; while (p.$(".pq") && p.$(".pq").dataset.id !== q0.id && guard++ < 25) { const f = p.$('#p-stage input[name=choice]'); f.checked = true; p.change(f); p.$("#p-check").click(); await sleep(40); p.$("#p-check").click(); await sleep(40); }
    const f = p.$('#p-stage input[name=choice]'); f.checked = true; p.change(f); p.$("#p-check").click(); await sleep(150);
    ok(p.rows.filter((r) => r.question_id === q0.id).length === 10 && !p.rows.some((r) => r.id === "old0"), "同じ問題の11件目で、いちばん古い記録が消える（10件のまま）");
    p.$("#p-delacc").click(); await sleep(200);
    ok(p.log.rpc.includes("delete_my_account") && /Google でログイン/.test(p.text("#p-auth-box")), "アカウント削除：関数を呼び、ログイン前の表示に戻る");
  },
  async "間引き：読み込んだときに、10件を超えた古い記録を消す（端末／ログイン時の取り込み）"() {
    const qs = loadJson("data/hourei.json"); const q0 = qs.find((q) => !q.id.startsWith("2023-02-")); const dq = qs.find((q) => q.drill && !q.id.startsWith("2023-02-"));
    // 端末だけ：同じ問題が13件、同じ選択肢が12件、別の選択肢が2件 → 10件・10件・2件に
    const local = [...Array.from({ length: 13 }, (_, i) => ({ ...A(q0.id, false, 40 - i), id: "L" + i })),
      ...Array.from({ length: 12 }, (_, i) => ({ ...A(dq.id, true, 40 - i, { choice_n: 1, mode: "drill", selected: "true" }), id: "D" + i })),
      ...Array.from({ length: 2 }, (_, i) => ({ ...A(dq.id, true, 40 - i, { choice_n: 2, mode: "drill", selected: "true" }), id: "E" + i }))];
    const p = await boot({ local });
    const st = p.stored();
    ok(st.length === 22 && !st.some((r) => ["L0", "L1", "L2", "D0", "D1"].includes(r.id)) && st.some((r) => r.id === "L3") && st.filter((r) => r.id.startsWith("E")).length === 2, "端末：開いたときに、古い順に消えて、10件・10件・2件になる");
    ok(/22 件/.test(p.text("#p-record")), "端末：記録の件数の表示も、間引いたあとの数");
    // ログイン：クラウドに8件、端末に6件（同じ問題）→ 取り込みで14件 → 新しい10件だけ残る
    const cloud = Array.from({ length: 8 }, (_, i) => ({ ...A(q0.id, false, 30 - i), id: "C" + i }));
    const mine = Array.from({ length: 6 }, (_, i) => ({ ...A(q0.id, true, 10 - i), id: "M" + i }));
    const p2 = await boot({ signedIn: true, cloud, local: mine });
    const left = p2.rows.filter((r) => r.question_id === q0.id).map((r) => r.id).sort();
    ok(left.length === 10 && !left.some((id) => ["C0", "C1", "C2", "C3"].includes(id)) && left.filter((id) => id.startsWith("M")).length === 6, "ログイン：端末の6件を取り込んだあと、クラウドの古い4件が消えて、10件になる");
  },
  async "一問一答：表の「組合せ」の問の行が出る。復習のタブに、間違えたままの問題の数"() {
    const qs = loadJson("data/ippan.json");
    const tq = qs.find((q) => q.columns && !q.drill && q.answer.length === 1 && /誤っているもの/.test(q.stemHtml) && q.chapters.length);
    // その問のある回・章だけに絞り、ほかの選択肢は解いたことにして、表の行が出るようにする
    const p = await boot({ hash: `#tab=drill&subject=ippan&exam=${tq.exam}&chapter=${tq.chapters[0]}`, local: [A(qs[0].id, false, 1), A(qs[1].id, false, 2), A(qs[2].id, true, 2)] });
    ok(/復習\s*2/.test(p.text("#tab-review")) && !!p.$("#tab-review .pbadge"), "復習のタブに 2：" + p.text("#tab-review"));
    p.$("#f-size").value = "20"; p.$("#p-start").click(); await sleep(600);
    let seen = null;
    for (let i = 0; i < 20 && !seen; i++) {
      if (p.$(".pdrill").dataset.id === tq.id) { seen = p.$(".pdrill"); break; }
      p.$("#p-true").click(); await sleep(60); if (!p.$("#p-next")) break; p.$("#p-next").click(); await sleep(40); if (!p.$(".pdrill")) break;
    }
    ok(!!seen && !!p.$(".ppair") && p.$$(".ppair dt").length === tq.columns.length && /次の組合せは、正しいでしょうか/.test(p.text(".qtitle")), "表の問の1行が、見出しつきで出る");
    if (seen) {
      const n = Number(seen.dataset.n), isAns = tq.answer.includes(n);
      p.$("#p-true").click(); await sleep(100);
      const rec = p.stored().find((a) => a.question_id === tq.id && a.mode === "drill");
      ok(rec && rec.choice_n === n && rec.is_correct === !isAns && /組合せ<\/b>です|組合せです/.test(p.$(".pverdict").innerHTML.replace(/<\/?b>/g, "")), "「正しい」と答えた記録（正答の行なら不正解）と、結果の文");
    }
  },
  async "使い勝手：科目を選ばずに始めると、ボタンのすぐ下にも知らせが出る"() {
    const p = await boot();
    p.$("#p-start").click(); await sleep(100);
    ok(/科目を1つ以上/.test(p.text("#p-start-msg")) && /科目を1つ以上/.test(p.text("#p-status")), "ボタンの下と、問題の欄の両方に出る");
    const c = p.$('input[name=subject][value=hourei]'); c.checked = true; p.change(c);
    p.$("#p-start").click(); await sleep(500);
    ok(p.text("#p-start-msg") === "" && p.$("#p-layout").classList.contains("prun") && !p.$("#p-cond").hidden, "始めると、知らせが消え、条件の欄をたたむ印（prun）と「条件を変える」が付く");
    p.$("#p-cond").click();
    ok(p.$("#p-layout").classList.contains("pshowf") && p.$("#p-cond").getAttribute("aria-expanded") === "true", "「条件を変える」で、条件の欄が開く");
  },
  async "使い勝手：途中で終える→間違えた問題の一覧→解き直し"() {
    const qs = loadJson("data/hourei.json"); const exam = qs[0].exam;
    const p = await boot({ hash: `#subject=hourei&exam=${exam}` });
    p.$("#p-start").click(); await sleep(500);
    const q0 = qs.find((q) => q.id === p.$(".pq").dataset.id);
    const wrong = [1, 2, 3, 4, 5].find((n) => !q0.answer.includes(n));
    const el = p.$(`#c-${wrong}`); el.checked = true; p.change(el);
    p.$("#p-check").click(); await sleep(100);
    ok(!!p.$("#p-next2") && /ここまで 1 問のうち、0 問正解/.test(p.text("#p-status")), "解説の下にも「次の問題へ」。ここまでの正解数が出る：" + p.text("#p-status"));
    p.$("#p-next2").click(); await sleep(50);
    ok(/^2 \//.test(p.text(".pprog")) && !!p.$("#p-quit"), "下のボタンで2問目へ。「ここで終える」がある");
    p.$("#p-quit").click(); await sleep(50);
    ok(/1 問を解きました/.test(p.text("#p-stage")) && /残りの \d+ 問は、解いていません/.test(p.text("#p-stage")), "途中で終えて、結果が出る");
    const links = p.$$(".pmiss a");
    ok(links.length === 1 && links[0].getAttribute("href") === "/sokuteishi" + q0.url && links[0].target === "_blank", "間違えた問題の一覧（解説ページへ、新しいタブ）");
    ok(p.item("sokuteishi.practice.run.v1") === null, "終えたら、解きかけは消える");
    p.$("#p-retry").click(); await sleep(50);
    ok(p.$(".pq").dataset.id === q0.id && /^1 \/ 1/.test(p.text(".pprog")) && !p.$("#p-quit"), "「もう一度解く」で、間違えた1問だけが出る（最後の問題には「ここで終える」を出さない）");
  },
  async "使い勝手：解きかけを覚えて、続きから解ける（五肢択一・一問一答）"() {
    const qs = loadJson("data/hourei.json"); const exam = qs[0].exam;
    const p = await boot({ hash: `#subject=hourei&exam=${exam}` });
    p.$("#p-start").click(); await sleep(500);
    const first = p.$(".pq").dataset.id;
    const el = p.$("#c-1"); el.checked = true; p.change(el); p.$("#p-check").click(); await sleep(100);
    const run = p.item("sokuteishi.practice.run.v1");
    ok(run && run.mode === "exam" && run.pos === 1 && run.keys[0] === first && run.results.length === 1, "答え合わせのあと、位置は次の問題（pos=1）");
    // 開き直す（端末の保存の中身を、引き継ぐ）
    const p2 = await boot({ local: p.stored(), storage: { "sokuteishi.practice.run.v1": run, "sokuteishi.practice.ui.v1": p.item("sokuteishi.practice.ui.v1") } });
    ok(p2.w.location.hash.includes("subject=hourei") && p2.$('input[name=subject][value=hourei]').checked, "前回の条件が戻る：" + p2.w.location.hash);
    ok(/前回の続きがあります/.test(p2.text("#p-resume")) && /1 問まで済んでいます/.test(p2.text("#p-resume")), p2.text("#p-resume"));
    p2.$("#p-resume-go").click(); await sleep(500);
    ok(p2.$(".pq").dataset.id === run.keys[1] && /^2 \//.test(p2.text(".pprog")), "続きの2問目から出る");
    // 一問一答の解きかけ（別のタブを開いていても、続きの解き方に切り替わる）
    const dq = qs.filter((q) => q.drill && !q.drill.phrase).slice(0, 3);
    const keys = dq.map((q) => `${q.id}#${q.drill.items[0].n}`).concat(["2000-08-hourei-99#1"]);
    const p3 = await boot({ storage: { "sokuteishi.practice.run.v1": { mode: "drill", keys, pos: 2, results: [{ id: keys[0], ok: true }, { id: keys[1], ok: false }], at: Date.now() } } });
    p3.$("#p-resume-go").click(); await sleep(500);
    ok(p3.$(".pdrill").dataset.id === dq[2].id && /^3 \/ 3/.test(p3.text(".pprog")) && p3.$("#tab-drill").getAttribute("aria-selected") === "true", "一問一答の3肢目から（なくなった問題は飛ばす）");
    p3.$("#p-true").click(); await sleep(100); p3.$("#p-next").click(); await sleep(50);
    ok(/3 問を解きました/.test(p3.text("#p-stage")) && p3.$$(".pmiss li").length >= 1 && /選択肢\(/.test(p3.text(".pmiss")), "おわりの画面に、前回の分も合わせた結果と、間違えた選択肢");
    // 古い解きかけ（15日前）は、出さない
    const p4 = await boot({ storage: { "sokuteishi.practice.run.v1": { mode: "exam", keys: [qs[0].id, qs[1].id], pos: 1, results: [], at: Date.now() - 15 * 86400000 } } });
    ok(!p4.$("#p-resume") && p4.item("sokuteishi.practice.run.v1") === null, "14日を過ぎた解きかけは、出さずに消す");
    const p5 = await boot({ storage: { "sokuteishi.practice.run.v1": { mode: "exam", keys: [qs[0].id, qs[1].id], pos: 1, results: [], at: Date.now() } } });
    p5.$("#p-resume-drop").click();
    ok(!p5.$("#p-resume") && p5.item("sokuteishi.practice.run.v1") === null, "「続きを消す」で消える");
  },
};

(async () => {
  if (!fs.existsSync(path.join(root, "_site/practice/index.html"))) { console.log("先に npm run build を実行する"); process.exit(1); }
  const only = process.argv[2];
  for (const [name, fn] of Object.entries(scenarios)) {
    if (only && !name.includes(only)) continue;
    console.log("■ " + name);
    try { await fn(); } catch (e) { console.log("  ✗ 例外：" + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" / ") : e)); fail++; }
  }
  console.log(fail ? `✗ ${fail} 件の失敗` : "✓ すべて成功");
  process.exit(fail ? 1 : 0);
})();
