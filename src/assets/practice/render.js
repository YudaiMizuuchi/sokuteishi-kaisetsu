// 問題の描画（文字列を返す。DOM に触れないので、node で全問題を走査して試せる）
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const withBase = (base, p) => base.replace(/\/$/, "") + p;

/** サイト内の "/…" のリンクに公開フォルダを付け、新しいタブで開くようにする（演習の画面を残すため） */
export function fixLinks(html, base) {
  return String(html || "")
    .replace(/href="\//g, `href="${base.replace(/\/$/, "")}/`)
    .replace(/<a /g, '<a target="_blank" rel="noopener" ');
}

/** 参考問題（法改正で、いまの規定では正答が1つに決まらない問題）の表示。公表された問題文と区別できるように、灰色の補足を別の見た目で出す */
const SANKOU_LEAD = "法改正で、いまの規定では正答が1つに決まらない問題です。灰色の補足を手がかりに、出題当時の正答を選んでください。";
export const sankouLead = (q) => (q.sankou ? `<p class="sankou-lead"><b>参考問題</b>${SANKOU_LEAD}</p>` : "");
export const sankouStem = (q) => (q.sankou && q.sankou.stemHtml ? `<p class="sankou">${q.sankou.stemHtml}</p>` : "");
export const sankouChoice = (q, n) => (q.sankou && q.sankou.choices[n] ? `<span class="sankou">${q.sankou.choices[n]}</span>` : "");

export const isMulti = (q) => (q.answer || []).length > 1;

/** 問題文＋選択肢（答える前の状態）。選択肢は、1つなら選択ボタン、正答が複数ならチェックボックス。 */
export function renderQuestion(q, { base, index, total }) {
  const multi = isMulti(q);
  const type = multi ? "checkbox" : "radio";
  const input = (n) => `<input type="${type}" name="choice" value="${n}" id="c-${n}">`;
  const figs = (q.figures || []).map((f) => `<figure class="fig"><img src="${withBase(base, f.src)}" alt="${esc(f.alt)}" loading="lazy"></figure>`).join("");
  let choices;
  if (q.columns) {
    choices = `<div class="choice-table-wrap"><table class="choices choice-table pchoices-table"><thead><tr><th></th>${q.columns.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${
      q.choiceCells.map((row, i) => `<tr data-n="${i + 1}"><th scope="row" class="n"><label for="c-${i + 1}">${input(i + 1)} (${i + 1})</label></th>${row.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  } else {
    choices = `<ol class="pchoices">${(q.choices || []).map((c, i) => `<li data-n="${i + 1}"><label for="c-${i + 1}">${input(i + 1)}<span class="n">(${i + 1})</span><span class="ctext">${c}${sankouChoice(q, i + 1)}</span></label></li>`).join("")}</ol>`;
  }
  const body = q.stemHtml
    ? `${sankouLead(q)}<div class="qtext">${q.stemHtml}</div>${sankouStem(q)}${figs}<fieldset class="pfield"><legend class="sr-only">選択肢${multi ? "（正答は複数あります。すべて選んでください）" : ""}</legend>${multi ? `<p class="hint">正答は複数あります。すべて選んでください。</p>` : ""}${choices}</fieldset>`
    : `<p class="source">問題文と選択肢は<a href="${esc(q.sourcePdf)}" target="_blank" rel="noopener">公式の公表試験問題（PDF）</a>でご確認ください。</p>`;
  return `<article class="q pq" data-id="${esc(q.id)}">
    <div class="qmeta"><span class="pprog">${index} / ${total}</span><span>${esc(q.examLabel)}（${esc(q.held)}）</span><span class="subj">${esc(q.subjectName)}</span>${q.rank ? `<span class="rank goal-${q.goal}" title="過去の出題のようすから見た、この問題の得点の目安">${esc(q.rankLabel || "")}</span>${q.method ? `<span class="method">${esc(q.method)}</span>` : ""}` : ""}</div>
    <h2 class="qtitle">問${q.num}</h2>
    ${body}
    <div class="pactions"><button type="button" class="reveal-like" id="p-check" disabled>答え合わせ</button><span class="hint" id="p-hint">選択肢を選んでください（数字キーでも選べます）</span></div>
    <div id="p-result" aria-live="polite"></div>
    ${q.stemHtml ? `<p class="credit">出典：${esc(q.source)}</p>` : ""}
  </article>`;
}

const ansText = (q) => (q.answer[0] === "all" ? "全員正解" : q.answer.map((a) => `(${a})`).join("・"));

/** 答え合わせの後に出す部分（正誤・正答・解説・注記・リンク） */
export function renderResult(q, { base, ok }) {
  const label = q.sankou ? "出題当時の正答" : "正答";
  const verdict = ok === null
    ? `<p class="pverdict pv-none">この問題は、正答が公表されていないため、採点しません。</p>`
    : q.answer[0] === "all"
      ? `<p class="pverdict pv-ok">✓ 全員正解の問題です。</p>`
      : ok ? `<p class="pverdict pv-ok">✓ 正解です。${label} <b>${ansText(q)}</b></p>`
           : `<p class="pverdict pv-ng">✗ 不正解です。${label} <b>${ansText(q)}</b></p>`;
  const notes = (q.choiceNotes || []).length
    ? `<ol class="notes">${q.choiceNotes.map((n, i) => `<li${n.isAnswer ? ' class="is-answer"' : ""}><span class="n">(${i + 1})</span><span>${fixLinks(n.html, base)}</span></li>`).join("")}</ol>` : "";
  const tags = (q.chapters || []).length
    ? `<div class="tags"><span class="tags-l">参考書の章：</span>${q.chapterLabels.slice(0, 3).map((l, i) => `<a class="tag" href="${withBase(base, `/chapter/${q.chapters[i]}/`)}" target="_blank" rel="noopener">${esc(l)}</a>`).join("")}</div>` : "";
  const books = (q.books || []).length
    ? `<div class="review">${q.books.map((b) => `<a class="book-link" href="${withBase(base, b.url)}" target="_blank" rel="noopener">参考書「${esc(b.label)}」で復習する<span class="ext" aria-label="（新しいタブで開きます）">↗</span></a>`).join("")}</div>` : "";
  const pageLink = `<p class="plink"><a href="${withBase(base, q.url)}" target="_blank" rel="noopener">この問題の解説ページを開く<span class="ext" aria-label="（新しいタブで開きます）">↗</span></a></p>`;
  return `${verdict}<div class="answer">
    ${q.textNote ? `<p class="lawnote">原文について：${esc(q.textNote)}</p>` : ""}${q.examNote ? `<p class="lawnote">協会の注記：${esc(q.examNote)}</p>` : ""}${q.lawNote ? `<p class="lawnote">法改正に関する注意：${esc(q.lawNote)}</p>` : ""}
    ${q.hasExplanation ? q.explanationHtml : `<p class="hint">この問題には、まだ解説がありません。</p>`}${q.noteHtml || ""}
    ${q.reviewNote ? `<p class="review-note"><b>現在、管理者にて確認中</b>${esc(q.reviewNote)}</p>` : ""}${q.minorNote ? `<p class="minor-note"><b>細かい論点なので、深追いは禁物です。</b>${esc(q.minorNote)}</p>` : ""}
    ${notes}${q.freqHtml ? fixLinks(q.freqHtml, base) : ""}${tags}${books}${pageLink}
  </div>`;
}

// =====================================================================
// 一問一答：選択肢を1つだけ出し、「正しい」か「誤り」かを答える。
// 選択肢が語句・式だけの問（q.drill.phrase）では、問題文を出して、「この問の正答か」を答える。
// =====================================================================
const isPhrase = (q) => !!(q.drill && q.drill.phrase === true);
const isTable = (q) => !!(q.drill && q.drill.table === true);
/** 表の「組合せ」の問の1行を、見出しつきで出す（Ⓐ：…／Ⓑ：…） */
const pairHtml = (q, n) => `<dl class="ppair">${q.columns.map((h, i) => `<div><dt>${esc(h)}</dt><dd>${(q.choiceCells[n - 1] || [])[i] ?? ""}</dd></div>`).join("")}</dl>`;

/** 答える前の表示。論点の名前は出さない（正誤が読めてしまうため）。 */
export function renderDrill(q, item, { base, index, total }) {
  const figs = (q.figures || []).map((f) => `<figure class="fig"><img src="${withBase(base, f.src)}" alt="${esc(f.alt)}" loading="lazy"></figure>`).join("");
  const phrase = isPhrase(q);
  const meta = `<div class="qmeta"><span class="pprog">${index} / ${total}</span><span class="subj">${esc(q.subjectName)}</span>${q.rank ? `<span class="rank goal-${q.goal}" title="過去の出題のようすから見た、この問題の得点の目安">${esc(q.rankLabel || "")}</span>` : ""}</div>`;
  const body = isTable(q)
    // 表の「組合せ」の問：問題文（何と何の組合せか）を上に出し、1行だけを出す
    ? `<h2 class="qtitle">次の組合せは、正しいでしょうか？</h2>
    <div class="qtext pstem-open">${q.stemHtml || ""}</div>${figs}
    <p class="pstatement-label">組合せ</p>
    <div class="pstatement">${pairHtml(q, item.n)}</div>
    <div class="pjudge" role="group" aria-label="この組合せは、正しいか、誤りか">
      <button type="button" id="p-true" data-judge="true">正しい（1）</button>
      <button type="button" id="p-false" data-judge="false">誤り（2）</button>
    </div>`
    : phrase
    // 語句だけの選択肢：問題文がないと答えられないので、問題文を上に出す
    ? `<h2 class="qtitle">次の問題で、下の選択肢は、正答でしょうか？</h2>
    <div class="qtext pstem-open">${q.stemHtml || ""}</div>${figs}
    <p class="pstatement-label">選択肢</p>
    <div class="pstatement">${q.choices[item.n - 1]}</div>
    <div class="pjudge" role="group" aria-label="この選択肢は、この問題の正答か">
      <button type="button" id="p-true" data-judge="true">正答（これが答え）（1）</button>
      <button type="button" id="p-false" data-judge="false">正答ではない（2）</button>
    </div>`
    : `<h2 class="qtitle">次の記述は、正しいでしょうか？</h2>
    <div class="pstatement">${q.choices[item.n - 1]}</div>
    ${q.stemHtml ? `<details class="pstem"><summary>もとの問題文を見る（図や表が必要なとき）</summary><div class="qtext">${q.stemHtml}</div>${figs}</details>` : ""}
    <div class="pjudge" role="group" aria-label="この記述は、正しいか、誤りか">
      <button type="button" id="p-true" data-judge="true">正しい（1）</button>
      <button type="button" id="p-false" data-judge="false">誤り（2）</button>
    </div>`;
  return `<article class="q pq pdrill${phrase || isTable(q) ? " pdrill-phrase" : ""}" data-id="${esc(q.id)}" data-n="${item.n}">
    ${meta}
    ${body}
    <div id="p-result" aria-live="polite"></div>
  </article>`;
}

/** 答えたあとの表示：正誤、論点の名前、出題回数、もとの問題、参考書の章。expected は、「はい」（1番目のボタン）が正解かどうか。 */
export function renderDrillResult(q, item, { base, ok, judged, expected = item.truth }) {
  const phrase = isPhrase(q);
  const table = isTable(q);
  const truthText = phrase ? (expected ? "この問題の正答" : "この問題の正答ではない選択肢") : table ? (expected ? "正しい組合せ" : "誤った組合せ") : (expected ? "正しい記述" : "誤った記述");
  const subject = phrase ? "この選択肢は" : table ? "この組合せは" : "この記述は";
  const yours = phrase ? (judged ? "正答" : "正答ではない") : (judged ? "正しい" : "誤り");
  const verdict = ok
    ? `<p class="pverdict pv-ok">✓ 正解です。${subject}<b>${truthText}</b>です。</p>`
    : `<p class="pverdict pv-ng">✗ 不正解です（あなたの答え：${yours}）。${subject}<b>${truthText}</b>です。</p>`;
  const note = (q.choiceNotes || [])[item.n - 1];
  const freq = item.count != null && q.drill && q.drill.denom
    ? `<p class="ppoint">この論点は、過去 ${q.drill.denom} 回のうち <b>${item.count} 回</b>出題されています${item.recent ? `（うち、直近の回では ${item.recent} 回）` : ""}。</p>` : "";
  const books = (q.books || []).length
    ? `<div class="review">${q.books.map((b) => `<a class="book-link" href="${withBase(base, b.url)}" target="_blank" rel="noopener">参考書「${esc(b.label)}」で復習する<span class="ext" aria-label="（新しいタブで開きます）">↗</span></a>`).join("")}</div>` : "";
  return `${verdict}<div class="answer">
    ${item.pointName ? `<p class="ppoint"><b>論点：</b>${esc(item.pointName)}</p>` : ""}
    ${item.principleName ? `<p class="ppoint"><b>原理：</b>${esc(item.principleName)}</p>` : ""}
    ${freq}
    ${note && note.html ? `<p class="ppoint"><b>この選択肢の解説：</b>${fixLinks(note.html, base)}</p>` : ""}
    ${table && !(note && note.html) && q.hasExplanation ? `<div class="ppoint"><b>もとの問題（誤っている組合せは (${q.answer[0]})）の解説：</b>${fixLinks(q.explanationHtml, base)}</div>` : ""}
    ${q.noteHtml || ""}
    <p class="plink"><a href="${withBase(base, q.url)}" target="_blank" rel="noopener">もとの問題（${esc(q.examLabel)} 問${q.num}）を開く<span class="ext" aria-label="（新しいタブで開きます）">↗</span></a></p>
    ${books}
  </div>`;
}
