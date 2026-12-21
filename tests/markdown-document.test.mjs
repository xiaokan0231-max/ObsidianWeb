import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const { default: MarkdownDocument } = await loadAppModule("app/markdown-document.tsx");
const render = (content, reading = true) => renderToStaticMarkup(createElement(MarkdownDocument, {
  content, reading, onWikiLink() {},
}));
const tableRows = (html, reading) => reading
  ? [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) => [...row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((cell) => cell[1]))
  : [...html.matchAll(/<div class="md-table-row[^\"]*">([\s\S]*?)<\/div>/g)].map((row) => [...row[1].matchAll(/<span>([\s\S]*?)<\/span>/g)].map((cell) => cell[1]));

for (const reading of [true, false]) {
  const mode = reading ? "阅读表格" : "普通表格";
  test(`${mode}保留 wiki 别名和空单元格，链接不制造额外列`, () => {
    const html = render([
      "| 项目 | 出处 | 备注 |",
      "| --- | :---: | ---: |",
      "| 例子 | [[资料/示例#说明|原文]] | |",
      "| | | 补充 |",
    ].join("\n"), reading);
    const rows = tableRows(html, reading);
    assert.deepEqual(rows.map((row) => row.length), [3, 3, 3]);
    assert.match(rows[1][1], /<button class="wiki-link">原文 ↗<\/button>/);
    assert.equal(rows[1][2], "");
    assert.deepEqual(rows[2], ["", "", "补充"]);
    if (reading) assert.match(html, /min-width:24em/);
  });

  test(`${mode}只有完整分隔行被隐藏，负数和横线开头正文保留`, () => {
    const rows = tableRows(render([
      "| 变化 | 说明 |",
      "|---|---|",
      "| --- | --- |",
      "| -5 | 数值下降 |",
      "| ---待核对 | 仍是正文 |",
      "| --- | 另一列不是分隔符 |",
    ].join("\n"), reading), reading);
    assert.deepEqual(rows, [["变化", "说明"], ["---", "---"], ["-5", "数值下降"], ["---待核对", "仍是正文"], ["---", "另一列不是分隔符"]]);
  });

  test(`${mode}转义竖线和行内代码保留在原单元格`, () => {
    const rows = tableRows(render([
      "| 内容 | 说明 |",
      "| --- | --- |",
      String.raw`| 左\|右 | 文字 |`,
      "| `a|b` | 代码 |",
      String.raw`| 末尾 | \|`,
    ].join("\n"), reading), reading);
    assert.deepEqual(rows, [["内容", "说明"], ["左|右", "文字"], ["<code>a|b</code>", "代码"], ["末尾", "|"]]);
  });

  test(`${mode}行内代码保留连续反斜杠，不改写代码原文`, () => {
    const code = String.raw`a\\b`;
    const rows = tableRows(render([
      "| 代码 | 说明 |",
      "| --- | --- |",
      `| \`${code}\` | 原文 |`,
    ].join("\n"), reading), reading);
    assert.deepEqual(rows, [["代码", "说明"], [`<code>${code}</code>`, "原文"]]);
    assert.ok(render(`\`${code}\``).includes(rows[1][0]), "段落和表格里的相同代码保持一致");
  });
}

test("标准的四组两列对照没有分隔行或多余列", () => {
  const rows = tableRows(render([
    "| 表达 | 关系 |",
    "|---|---|",
    "| A／B | 第一组 |",
    "| C／D | 第二组 |",
    "| E／F | 第三组 |",
    "| G／H | 第四组 |",
  ].join("\n")), true);
  assert.equal(rows.length, 5);
  assert.ok(rows.every((row) => row.length === 2));
});

test("未提供教材导航处理器时，原有 Markdown 外链行为不变", () => {
  const html = render("[章节](http://localhost:3000/training/topics?chapter=sample) [外部](https://example.org/grammar)");
  assert.equal((html.match(/target="_blank"/g) ?? []).length, 2);
  assert.match(html, /href="http:\/\/localhost:3000\/training\/topics\?chapter=sample"/);
});

test("内部章节普通点击交给导航，修饰键点击保留浏览器默认行为", () => {
  let navigated = 0;
  let prevented = 0;
  const tree = MarkdownDocument.type({ content: "[下一章](/training/topics?chapter=sample)", onWikiLink() {},
    resolveInternalLink: () => ({href:"/training/topics?chapter=sample",onNavigate: () => { navigated++; }}),
  });
  const walk = value => !value || typeof value !== "object" ? [] : Array.isArray(value) ? value.flatMap(walk) : [value, ...walk(value.props?.children)];
  const anchor = walk(tree).find(node => node.type === "a");
  assert.equal(anchor.props.target, undefined);
  anchor.props.onClick({button:0,ctrlKey:true,preventDefault(){prevented++;}});
  assert.equal(navigated, 0);
  assert.equal(prevented, 0);
  anchor.props.onClick({button:0,preventDefault(){prevented++;}});
  assert.equal(navigated, 1);
  assert.equal(prevented, 1);
});

// —— 入职分页阅读用的可选参数。不传时与以前逐字节一致，下面的用例只检查传了之后的行为。——

const renderWith = (content, props = {}, Component = MarkdownDocument) => renderToStaticMarkup(createElement(Component, {
  content, reading: true, onWikiLink() {}, ...props,
}));
const headingIds = (html) => [...html.matchAll(/<h[234][^>]* id="(doc-h-\d+)"/g)].map((match) => match[1]);
const footnoteItems = (html) => [...html.matchAll(/<li data-footnote="([^"]+)" value="(\d+)"/g)].map((match) => [match[1], Number(match[2])]);
const walk = (value) => !value || typeof value !== "object" ? [] : Array.isArray(value) ? value.flatMap(walk) : [value, ...walk(value.props?.children)];

// 行号：0 题名，3 第一节，6 第二节，9 H1，12 第三节；脚注按引用顺序 a=1、b=2、c=3。
const PAGED = [
  "# 株式会社テスト 入职分册",
  "开头段落[^a]",
  "",
  "## 第一节",
  "第一节正文[^b]",
  "",
  "## 第二节",
  "第二节正文[^c]，再引用[^a]。",
  "",
  "# 正文里的另一个 H1",
  "接在 H1 下面",
  "",
  "## 第三节",
  "第三节正文",
  "",
  "[^a]: 出处甲",
  "[^b]: 出处乙",
  "[^c]: 出处丙",
].join("\n");

test("range 只输出区间内的块，标题 id 与全文相同", () => {
  const full = renderWith(PAGED);
  const page = renderWith(PAGED, { range: { start: 6, end: 9 } });
  assert.match(page, /<h2 data-md-heading="第二节" id="doc-h-6">第二节<\/h2>/);
  assert.match(page, /第二节正文/);
  for (const outside of ["开头段落", "第一节正文", "接在 H1 下面", "第三节正文"]) assert.doesNotMatch(page, new RegExp(outside));
  assert.ok(headingIds(full).includes("doc-h-6"));
  assert.deepEqual(headingIds(page), ["doc-h-6"]);
  assert.match(page, /data-reading-anchor="md-7"/, "段落锚点仍用全文行号");
});

test("range 起点不在第一行时，区间里的 H1 照常输出为 h2", () => {
  const page = renderWith(PAGED, { range: { start: 9, end: 12 } });
  assert.match(page, /<h2 data-md-heading="正文里的另一个 H1" id="doc-h-9">/);
  assert.match(page, /接在 H1 下面/);
  assert.doesNotMatch(renderWith(PAGED, { range: { start: 0, end: 3 } }), /<h2[^>]*>株式会社テスト/, "从第一行开始时题名仍被丢掉");
});

test("range 的脚注号与全文相同，文末只列本页引用到的", () => {
  const full = renderWith(PAGED);
  assert.deepEqual(footnoteItems(full), [["a", 1], ["b", 2], ["c", 3]]);
  const page = renderWith(PAGED, { range: { start: 6, end: 9 } });
  assert.match(page, /aria-label="脚注 3">3<\/a>/);
  assert.match(page, /aria-label="脚注 1">1<\/a>/);
  assert.deepEqual(footnoteItems(page), [["a", 1], ["c", 3]]);
  assert.equal((page.match(/class="md-footnote-back"/g) ?? []).length, 2);
  // 本页第一次引用才是回跳落点：a 在第 1 行已引用过，但那一行不在本页。
  assert.match(page, /data-footnote-ref="a"/);
  assert.doesNotMatch(renderWith(PAGED, { range: { start: 12, end: 15 } }), /md-footnotes/, "本页没引用脚注时不出空列表");
});

test("range 覆盖整篇且脚注都被引用时，与不传 range 完全相同", () => {
  const lineCount = PAGED.split("\n").length;
  assert.equal(renderWith(PAGED, { range: { start: 0, end: lineCount + 5 } }), renderWith(PAGED));
});

test("显式传默认值与不传相同", () => {
  assert.equal(renderWith(PAGED, { footnotes: "list", tableRuby: "inline", ruby: true }), renderWith(PAGED, { ruby: true }));
});

test("footnotes=collapsed 把出处收进默认收起的 details，条数按本页算", () => {
  const page = renderWith(PAGED, { range: { start: 6, end: 9 }, footnotes: "collapsed" });
  assert.match(page, /<details class="md-footnotes-fold"><summary>本节出处 2 条（编号沿用整册）<\/summary><section class="md-footnotes"/);
  assert.doesNotMatch(page, /<details class="md-footnotes-fold" open/);
  assert.doesNotMatch(renderWith(PAGED), /md-footnotes-fold/);
});

test("footnotes=collapsed 的摘要有日文", async () => {
  const { default: Japanese } = await loadAppModule("app/markdown-document.tsx", {
    stubs: { "./ui-locale": { useUiLocale: () => ({ locale: "ja", setLocale() {} }) } },
  });
  const page = renderWith(PAGED, { range: { start: 6, end: 9 }, footnotes: "collapsed" }, Japanese);
  assert.match(page, /<summary>この節の出典 2 件<\/summary>/);
});

// 标记行在阅读行里是空行，表头在第 4 行（frontmatter 去掉后计行）。
const MARKED = [
  "---",
  "chapter_group: 词库",
  "---",
  "## 先记这些词",
  "",
  "<!-- viz:words -->",
  "| 語句 | 意思 |",
  "| --- | --- |",
  "| 降版 | 版面确定[^w] |",
  "| 校閲 | 查错字 |",
  "",
  "后文也引用[^w]，另有[^v]。",
  "",
  "| 普通表 | 列 |",
  "| --- | --- |",
  "| 甲 | 乙 |",
  "",
  "[^w]: テスト新聞 用语集",
  "[^v]: 另一处出处",
].join("\n");

test("renderTable 拿到表头行号和原始单元格，返回节点时替换原表", () => {
  const calls = [];
  const html = renderWith(MARKED, {
    renderTable(table) {
      calls.push(table);
      return table.line === 3 ? createElement("figure", { className: "ob-viz" }, "图") : null;
    },
  });
  assert.deepEqual(calls.map((call) => call.line), [3, 10]);
  assert.deepEqual(calls[0].rows, [[" 語句 ", " 意思 "], [" 降版 ", " 版面确定[^w] "], [" 校閲 ", " 查错字 "]]);
  // 表里有本页新出现的脚注，外层要能接回跳的焦点。
  assert.match(html, /<div class="md-table-slot" data-reading-anchor="md-3" tabindex="-1"><figure class="ob-viz">图<\/figure><\/div>/);
  assert.doesNotMatch(html, /降版/, "被接管的表不再原样输出");
  assert.match(html, /<div class="md-table" data-reading-anchor="md-10" role="region"/, "返回 null 的表照原样输出");
  assert.match(html, /普通表/);
  const plainSlot = renderWith(MARKED, { renderTable: ({ line }) => line === 10 ? createElement("figure", null, "图") : null });
  assert.match(plainSlot, /<div class="md-table-slot" data-reading-anchor="md-10"><figure>/, "没有新脚注的表外层不加 tabindex");
});

test("renderTable 全部返回 null 时与不传相同", () => {
  assert.equal(renderWith(MARKED, { renderTable: () => null }), renderWith(MARKED));
  assert.equal(renderWith(MARKED, { renderTable: () => null, reading: false }), renderWith(MARKED, { reading: false }));
});

test("renderDefault 返回原表节点，每次是同一个", () => {
  let first;
  let second;
  const html = renderWith(MARKED, {
    renderTable({ line, renderDefault }) {
      if (line !== 3) return null;
      first = renderDefault();
      second = renderDefault();
      return createElement("figure", { className: "ob-viz" }, renderDefault());
    },
  });
  assert.equal(first, second);
  const table = renderWith(MARKED).match(/<div class="md-table" data-reading-anchor="md-3"[\s\S]*?<\/table><\/div>/)[0];
  assert.ok(html.includes(`<figure class="ob-viz">${table}</figure>`), "切回原表时与不接管时的输出相同");
});

test("被接管的表里的脚注仍列进出处，后文的可见引用接过回跳落点", () => {
  const replaced = renderWith(MARKED, {
    range: { start: 3, end: 15 },
    renderTable: ({ line }) => line === 3 ? createElement("figure", null, "图") : null,
  });
  assert.deepEqual(footnoteItems(replaced), [["w", 1], ["v", 2]]);
  // 不接管时落点在表里；接管后表不在页面上，落点要落在后文那一处。
  assert.equal((replaced.match(/data-footnote-ref="w"/g) ?? []).length, 1);
  assert.match(replaced, /后文也引用<sup class="md-footnote-ref" data-footnote-ref="w" tabindex="-1">/);
});

test("只在被接管的表里引用的脚注：列进本页出处，回跳退到那张图", () => {
  const content = [
    "## 节",
    "",
    "| 語句 | 意思 |",
    "| --- | --- |",
    "| 降版 | 版面确定[^only] |",
    "",
    "[^only]: 只在表里",
  ].join("\n");
  const props = { content, reading: true, onWikiLink() {}, range: { start: 0, end: 6 }, renderTable: () => createElement("figure", null, "图") };
  const html = renderToStaticMarkup(createElement(MarkdownDocument, props));
  assert.deepEqual(footnoteItems(html), [["only", 1]]);
  assert.match(html, /class="md-footnote-back"/);
  const backs = (value) => walk(MarkdownDocument.type(value)).filter((node) => node.type?.name === "FootnoteBack");
  assert.deepEqual(backs(props).map((node) => node.props), [{ id: "only", host: 2 }]);
  // 正常引用的回跳不带 host，行为与以前相同。
  assert.deepEqual(backs({ ...props, renderTable: undefined }).map((node) => node.props), [{ id: "only" }]);
});

const RUBY = [
  "正文里的 **降版**（こうはん） 和 校閲（こうえつ）。",
  "",
  "| 語句 | 意思 |",
  "| --- | --- |",
  "| **降版**（こうはん） | 校閲（こうえつ）之后 |",
].join("\n");
const tablePart = (html) => html.slice(html.indexOf('class="md-table'));
const bodyPart = (html) => html.slice(0, html.indexOf('class="md-table'));

for (const reading of [true, false]) {
  test(`tableRuby=below 时${reading ? "阅读" : "普通"}表格里没有 ruby，正文仍有`, () => {
    const html = renderWith(RUBY, { ruby: true, tableRuby: "below", reading });
    assert.doesNotMatch(tablePart(html), /<ruby/);
    assert.match(tablePart(html), /<span class="md-term" lang="ja"><b>降版<\/b><small>こうはん<\/small><\/span>/);
    assert.match(tablePart(html), /<span class="md-term" lang="ja"><span>校閲<\/span><small>こうえつ<\/small><\/span>之后/);
    assert.match(bodyPart(html), /<strong><ruby lang="ja">降版<rt>こうはん<\/rt><\/ruby><\/strong>/);
    assert.match(bodyPart(html), /<ruby lang="ja">校閲<rt>こうえつ<\/rt><\/ruby>/);
    assert.doesNotMatch(bodyPart(html), /md-term/);
  });
}

// 读音盒子比列宽长时会撑满整格：紧跟读音的「社」要和底字在同一行，不能落到读音下面。
const TAILS = [
  "正文 **株式会社テスト**（かぶしきがいしゃてすと）社 不动。",
  "",
  "| 社名 | 说明 |",
  "| --- | --- |",
  "| **テスト新聞**（てすとしんぶん）社 | **テスト日報**（てすとにっぽう）社、**テスト**（てすと）株式会社 |",
  "| **検収**（けんしゅう）是交付之后的验收 | **テスト**（てすと）新聞株式会社 |",
  "| **日刊紙**（にっかんし）17 社 | 見本新聞（みほんしんぶん）社 |",
].join("\n");
const term = (base, tail, reading) => `<span class="md-term"><b style="white-space:nowrap"><span lang="ja">${base}</span>${tail}</b><small lang="ja">${reading}</small></span>`;
const plainTerm = (base, reading) => `<span class="md-term" lang="ja"><b>${base}</b><small>${reading}</small></span>`;

for (const reading of [true, false]) {
  test(`tableRuby=below 时${reading ? "阅读" : "普通"}表格把读音后的短词尾并进底字那一行`, () => {
    const html = tablePart(renderWith(TAILS, { ruby: true, tableRuby: "below", reading }));
    // 普通表格的单元格本身也是 span，按整格的开闭标签加上后面的下一格或行尾比对。
    // 阅读表格里整格只有一个注音词时 td 带 data-term（读音要算进列宽），其余格照旧是光秃秃的 td。
    const cell = (inner, lone = false) => assert.ok(reading ? html.includes(`<td${lone ? ' data-term=""' : ""}>${inner}</td>`)
      : [`<span>${inner}</span><span>`, `<span>${inner}</span></div>`].some((whole) => html.includes(whole)), inner);
    // 整格结尾、标点前的 1～4 字词尾并进去；b 仍是盒子的第一个直接子元素，粗细与不带词尾的格相同。
    cell(term("テスト新聞", "社", "てすとしんぶん"), true);
    cell(`${term("テスト日報", "社", "てすとにっぽう")}、${term("テスト", "株式会社", "てすと")}`);
    // 读音后直接接中文长说明、超过 4 字的、数字开头的：照旧放在盒子后面，读音不被挤到整句下面。
    cell(`${plainTerm("検収", "けんしゅう")}是交付之后的验收`);
    cell(`${plainTerm("テスト", "てすと")}新聞株式会社`);
    cell(`${plainTerm("日刊紙", "にっかんし")}17 社`);
    // 不加粗的写法没有粗细标出词的边界，不并。
    cell('<span class="md-term" lang="ja"><span>見本新聞</span><small>みほんしんぶん</small></span>社');
  });
}

test("词尾合并只在表格读音在下时发生：正文和默认表格照旧是 ruby 加后文", () => {
  const below = renderWith(TAILS, { ruby: true, tableRuby: "below" });
  assert.match(bodyPart(below), /<strong><ruby lang="ja">株式会社テスト<rt>かぶしきがいしゃてすと<\/rt><\/ruby><\/strong>社 不动/);
  const inline = renderWith(TAILS, { ruby: true });
  assert.match(tablePart(inline), /<strong><ruby lang="ja">テスト新聞<rt>てすとしんぶん<\/rt><\/ruby><\/strong>社<\/td>/);
  assert.doesNotMatch(inline, /white-space:nowrap|md-term/);
});

test("tableRuby=below 也作用于 renderDefault 的原表；不开 ruby 时没有效果", () => {
  const html = renderWith(RUBY, { ruby: true, tableRuby: "below", renderTable: ({ renderDefault }) => createElement("figure", null, renderDefault()) });
  assert.match(html, /<figure><div[^>]*class="md-table"[\s\S]*md-term/);
  assert.equal(renderWith(RUBY, { tableRuby: "below" }), renderWith(RUBY));
});

// 整格只有一个注音词时读音要算进列宽（社名、人名列），夹在句子里的词读音只在词下面伸出去。样式按 td 的 data-term 区分。
const LONE = [
  "| 社名 | 说明 |",
  "| --- | --- |",
  "| **テスト新聞**（てすとしんぶん） | 看进度，**承認**（しょうにん），再送出 |",
  "| **テスト日報**（てすとにっぽう）社[^a] | 叫**刷版**（さっぱん）[^a] |",
  "| 見本新聞（みほんしんぶん） | 見本新聞（みほんしんぶん）社 |",
  "",
  "[^a]: テスト新聞・会社概要",
].join("\n");
const cellAttrs = (html) => [...html.matchAll(/<td([^>]*)>/g)].map((match) => match[1].trim());

test("tableRuby=below 的阅读表格：整格只有一个注音词（可带词尾、脚注）的格标 data-term，句子里的词不标", () => {
  assert.deepEqual(cellAttrs(renderWith(LONE, { ruby: true, tableRuby: "below" })), ['data-term=""', "", 'data-term=""', "", 'data-term=""', ""]);
  // 读音照常在行内时没有 md-term，也就不标。
  assert.deepEqual(cellAttrs(renderWith(LONE, { ruby: true })), ["", "", "", "", "", ""]);
  assert.deepEqual(cellAttrs(renderWith(LONE, { tableRuby: "below" })), ["", "", "", "", "", ""]);
});

const SHORT = [
  "| 职务 | 姓名 | 出处 | 说明 |",
  "| --- | --- | --- | --- |",
  "| 代表取締役社長 | **テスト太郎**（てすと・たろう） | 2018 年的专栏[^a] | 照片、简历、现任职务和过去三十年的经历 |",
  "| 取締役 | **見本花子**（みほん・はなこ） | 公司概要 | 只有名字 |",
  "| 監査役 | **試験一郎**（しけん・いちろうさぶろうへい） | 公司概要 | 只有名字 |",
  "",
  "[^a]: テスト新聞・会社概要",
].join("\n");

test("tableNowrapWidth：每格都不超过这么多个汉字宽的列，单元格加 data-nowrap；读音按表格里的字号折算进宽度", () => {
  const html = renderWith(SHORT, { ruby: true, tableRuby: "below", tableNowrapWidth: 10 });
  const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1).map((row) => [...row[1].matchAll(/<td([^>]*)>/g)].map((cell) => cell[1].includes("data-nowrap")));
  // 职务最长 7 字；出处「2018 年的专栏」加脚注不到 10；姓名列最后一行的读音 14 个假名折成 12 个汉字宽，超了；说明列更长。
  assert.deepEqual(rows, [[true, false, true, false], [true, false, true, false], [true, false, true, false]]);
  assert.doesNotMatch(html, /<th[^>]*data-nowrap/, "表头本来就不折行");
  // 把姓名列最长的读音缩短后，整列都放得下。
  const fits = renderWith(SHORT.replace("しけん・いちろうさぶろうへい", "しけん・いちろう"), { ruby: true, tableRuby: "below", tableNowrapWidth: 10 });
  assert.equal((fits.match(/<td data-nowrap=""/g) ?? []).length, 9);
});

test("tableNowrapWidth：短列加起来超过 4 个上限宽时，从最窄的列起放，放不下的照常折行", () => {
  const wide = [
    "| 一 | 二 | 三 | 四 | 五 |",
    "| --- | --- | --- | --- | --- |",
    "| 一二三四五六七八九 | 一二三四五六七八九 | 一二三四五六七八九 | 一二三四五六七八 | 一二 |",
  ].join("\n");
  const html = renderWith(wide, { tableNowrapWidth: 10 });
  // 五列合计 2 + 8 + 9 + 9 + 9 = 37，不到 4 × 10，都不折；上限压到 8 时只有 8 字和 2 字的两列算短列。
  assert.equal((html.match(/<td data-nowrap=""/g) ?? []).length, 5);
  const tight = renderWith(wide, { tableNowrapWidth: 8 });
  assert.deepEqual(cellAttrs(tight), ["", "", "", 'data-nowrap=""', 'data-nowrap=""']);
  const budget = renderWith(wide.replace("一二 |", "一二三四五六七八九 |"), { tableNowrapWidth: 9 });
  // 五列都是 8～9 字：9×4 = 36 的总宽里只放得下四列，最宽的那一列照常折行。
  assert.equal((budget.match(/<td data-nowrap=""/g) ?? []).length, 4);
});

test("不传 tableNowrapWidth 时表格输出与以前相同；普通（非阅读）表格不受影响", () => {
  assert.doesNotMatch(renderWith(SHORT, { ruby: true }), /data-nowrap/);
  assert.equal(renderWith(SHORT, { reading: false, tableNowrapWidth: 10 }), renderWith(SHORT, { reading: false }));
});

const INFER = [
  "**推断：**多半在第二开发部。",
  "",
  "推断（未核实）也算。",
  "",
  "普通段落提到推断：不在开头。",
  "",
  "- 推断：列表项",
  "- 普通列表项",
].join("\n");
const inferKind = (text) => /^推断[：（]/.test(text) ? "infer" : undefined;

test("paragraphKind 在阅读模式下给段落和列表项加 data-kind", () => {
  const html = renderWith(INFER, { paragraphKind: inferKind });
  assert.match(html, /<p data-reading-anchor="md-0" data-kind="infer"><strong>推断：<\/strong>/);
  assert.match(html, /<p data-reading-anchor="md-2" data-kind="infer">推断（未核实）/);
  assert.match(html, /<p data-reading-anchor="md-4">普通段落/);
  assert.match(html, /<div class="md-list-item" data-reading-anchor="md-6" data-kind="infer">/);
  assert.match(html, /<div class="md-list-item" data-reading-anchor="md-7">/);
  assert.doesNotMatch(renderWith(INFER, { paragraphKind: inferKind, reading: false }), /data-kind/, "非阅读模式不加");
});

test("memo 按值比较 range，其余属性仍是浅比较", () => {
  const onWikiLink = () => {};
  const base = { content: PAGED, onWikiLink, range: { start: 3, end: 6 } };
  assert.equal(MarkdownDocument.compare(base, { ...base, range: { start: 3, end: 6 } }), true);
  assert.equal(MarkdownDocument.compare(base, { ...base, range: { start: 3, end: 9 } }), false);
  assert.equal(MarkdownDocument.compare(base, { ...base, onWikiLink: () => {} }), false);
  assert.equal(MarkdownDocument.compare({ content: PAGED, onWikiLink }, { content: PAGED, onWikiLink, range: undefined }), false);
  assert.equal(MarkdownDocument.compare({ content: PAGED, onWikiLink, reading: true }, { content: PAGED, onWikiLink, ruby: true }), false);
});
