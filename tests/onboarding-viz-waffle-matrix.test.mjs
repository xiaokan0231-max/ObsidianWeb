import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { scanVizSources } from "../lib/onboarding-viz-spec.ts";
import { build as buildWaffle, splitReading } from "../lib/onboarding-viz/waffle.ts";
import { build as buildMatrix, splitRowName } from "../lib/onboarding-viz/matrix.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

// 虚构的客户分册和技术分册。真实的报社、产品名只在 vault 里。
const CUSTOMERS = `# テスト客户：名单上的 6 家

## 五分钟速读

- 名单上有 6 家。

## 三档证据

<!-- viz:waffle-legend -->

| 档 | 依据 | 家数 | 能说到哪一步 |
|---|---|---|---|
| ① | 官网点名 | 1 | 可以说在用 |
| ② | 公开网站有痕迹 | 2 | 推断在用 |
| ③ | 只有名字 | 3 | 只能说在名单上 |

## 地方紙 2 家

<!-- viz:waffle cover hub scope=chapter title="テスト客户的三档证据" -->

| 报社 | 地区 | 刊行频率 | 确认到的产品 | 证据档 |
|---|---|---|---|---|
| **テスト新聞**（てすとしんぶん）社 | 北部 | 日刊[^a] | テスト组版 | ① |
| テスト日報 | 南部 | 周刊 | — | ③ |

## 専門紙 3 家

### 建设：2 家

| 报社 | 地区 | 刊行频率 | 确认到的产品 | 证据档 |
|---|---|---|---|---|
| テスト建設新聞社 | 东部 | 日刊 | テスト电子版 | ② |
| テスト工業新聞 | 西部 | 周刊 | — | ③ |

### 教育：1 家

| 报纸 | 证据档 | 地区 |
|---|---|---|
| テスト教育新聞 | ② | 中部 |

## 其他 1 家

| 报社 | 证据档 |
|---|---|
| テスト社内報 | ③ |

## 电话里怎么对上号

| 听到 | 可能是 |
|---|---|
| テスト | テスト新聞社 |

[^a]: 出处。
`;

const TECH = `# テスト技术：写明的和推断的

## 来源

<!-- viz:matrix-legend -->

| 来源 | 指什么 | 要小心的地方 |
|---|---|---|
| 标签 | 官网的标签 | 只代表那个案例 |
| 旧官网 | 旧站存档 | 可能过时 |
| 实测 | 打开页面看到的 | 登录后看不到 |
| 推断 | 推出来的 | 没人确认 |

## 对照表

**语言和数据库**

<!-- viz:matrix cover hub join=next -->

| 案例或产品 | 语言 | 数据库 |
|---|---|---|
| 案例：テスト新聞社（组版、电子版）[^c] | 标签 | 标签（只有一种）、实测 |
| 案例：テスト日報 | — | 实测 |
| [[入职分册_02_テスト组版\\|テスト组版]] | 推断 | — |
| 旧站的其他系统 | 旧官网 | 旧官网 |

| 案例或产品 | 云 | 前端（推断） |
|---|---|---|
| 案例：テスト新聞社（组版、电子版）[^c] | 标签（テスト云）、推断（云） | 实测 |
| 案例：テスト日報 | — | — |
| [[入职分册_02_テスト组版\\|テスト组版]] | — | 标签 |
| 旧站的其他系统 | — | — |

[^c]: 出处。
`;

const CTX = { chapterId: "入职分册_09_テスト客户", today: "2026-12-21", milestones: [] };
// 对照表里每一格都换成图例里没有的写法（图例本身不动）。
const TECH_UNREADABLE = (() => {
  const at = TECH.indexOf("## 对照表");
  return TECH.slice(0, at) + TECH.slice(at).replace(/\| (标签|实测|推断|旧官网)[^|\n]*(?=\|)/g, "| 口头 ");
})();
const waffleOf = (content) => scanVizSources(content).find((source) => source.marker.type === "waffle");
const matrixOf = (content) => scanVizSources(content).find((source) => source.marker.type === "matrix");

// ── waffle ────────────────────────────────────────────────────────────────

test("waffle：按 H3／H2 分组，家数由表格算，与标题、图例一致时没有提示", () => {
  const result = buildWaffle(waffleOf(CUSTOMERS), CTX);
  assert.equal(result.ok, true, result.reason);
  const { model, warnings } = result;
  assert.deepEqual(warnings, []);
  assert.equal(model.total, 6);
  assert.equal(model.legend, true);
  assert.deepEqual(model.tiers.map((tier) => [tier.name, tier.count, tier.stated, tier.reach]), [["①", 1, 1, "可以说在用"], ["②", 2, 2, "推断在用"], ["③", 3, 3, "只能说在名单上"]]);
  // 没分 H3 的 H2 就是分组本身；分了 H3 的 H2 是上一层，合计也由表格算。
  assert.deepEqual(model.sections.map((section) => [section.name, section.nested, section.count, section.groups.map((group) => [group.name, group.cells.length])]), [
    ["地方紙", false, 2, [["地方紙", 2]]],
    ["専門紙", true, 3, [["建设", 2], ["教育", 1]]],
    ["其他", false, 1, [["其他", 1]]],
  ]);
  // 「电话里怎么对上号」那张表列约定不合，不吸收。
  assert.ok(!model.sections.some((section) => section.name.includes("电话")));
  assert.match(result.summary, /共 6 家，分 4 组/);
  assert.match(result.summary, /① 1 家，② 2 家，③ 3 家/);
});

test("waffle：读音从名字里拆出来，悬停的列「确认到的产品」「刊行频率」在前", () => {
  const { model } = buildWaffle(waffleOf(CUSTOMERS), CTX);
  const [first] = model.sections[0].groups[0].cells;
  assert.equal(first.name, "テスト新聞社");
  assert.equal(first.reading, "てすとしんぶん");
  assert.equal(first.tier, 0);
  assert.deepEqual(first.fields.map((field) => field.label), ["确认到的产品", "刊行频率", "地区"]);
  // 脚注号不进文字，「—」原样留着（是「没查到」，不是空）。
  assert.equal(first.fields[1].text, "日刊");
  assert.equal(model.sections[0].groups[0].cells[1].fields[0].text, "—");
  assert.deepEqual(splitReading("テスト日報"), { name: "テスト日報", reading: "" });
});

test("waffle：改掉一格的档位，图例家数对不上就出提示，图照画", () => {
  const changed = CUSTOMERS.replace("| テスト日報 | 南部 | 周刊 | — | ③ |", "| テスト日報 | 南部 | 周刊 | — | ① |");
  const result = buildWaffle(waffleOf(changed), CTX);
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings, ["图例「①」写的是 1 家，表格里算出 2 家", "图例「③」写的是 3 家，表格里算出 2 家"]);
});

test("waffle：标题里手写的家数和行数不符，H3 和上一层的 H2 都比对", () => {
  const changed = CUSTOMERS.replace("## 地方紙 2 家", "## 地方紙 3 家").replace("## 専門紙 3 家", "## 専門紙 4 家").replace("### 教育：1 家", "### 教育：2 家");
  const result = buildWaffle(waffleOf(changed), CTX);
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings, [
    "标题「地方紙 3 家」写的是 3 家，表格里有 2 家",
    "标题「教育：2 家」写的是 2 家，表格里有 1 家",
    "标题「専門紙 4 家」写的是 4 家，表格里有 3 家",
  ]);
  assert.equal(result.model.sections[1].stated, 4);
  assert.equal(result.model.sections[1].count, 3);
});

test("waffle：证据档不在图例里的单独计数并提示；读得出的行不到一半就画不了", () => {
  const one = buildWaffle(waffleOf(CUSTOMERS.replace("| テスト社内報 | ③ |", "| テスト社内報 | ④ |")), CTX);
  assert.equal(one.ok, true);
  assert.equal(one.model.unknown, 1);
  assert.equal(one.model.sections[2].groups[0].cells[0].tier, -1);
  assert.ok(one.warnings.includes("1 家的证据档没写或不在图例里：テスト社内報"));
  const most = CUSTOMERS.replace(/\| ([①②③]) \|$/gm, "| 未知 |").replace("| テスト教育新聞 | ② |", "| テスト教育新聞 | 未知 |").replace("| テスト社内報 | ③ |", "| テスト社内報 | 未知 |");
  const failed = buildWaffle(waffleOf(most), CTX);
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /能读出名字和证据档的只有 \d+\/6 行/);
});

test("waffle：没有图例时按档名排序并说明；结构有问题的来源照原因失败", () => {
  const bare = CUSTOMERS.replace("<!-- viz:waffle-legend -->\n\n", "");
  const result = buildWaffle(waffleOf(bare), CTX);
  assert.equal(result.ok, true);
  assert.equal(result.model.legend, false);
  assert.deepEqual(result.model.tiers.map((tier) => [tier.name, tier.count]), [["①", 1], ["②", 2], ["③", 3]]);
  assert.deepEqual(result.warnings, ["没有图例（waffle-legend），档位按档名排序"]);

  const broken = CUSTOMERS.replace("| 报社 | 地区 | 刊行频率 | 确认到的产品 | 证据档 |\n|---|---|---|---|---|\n| **テスト新聞**", "| 报社 | 地区 | 刊行频率 | 确认到的产品 | 档位 |\n|---|---|---|---|---|\n| **テスト新聞**");
  const failed = buildWaffle(waffleOf(broken), CTX);
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /缺「证据档」列/);
});

// ── matrix ────────────────────────────────────────────────────────────────

test("matrix：两张表按第一列拼成一张，行按「X：」分组，分册双链的行可点", () => {
  const result = buildMatrix(matrixOf(TECH), CTX);
  assert.equal(result.ok, true, result.reason);
  const { model, warnings } = result;
  assert.deepEqual(warnings, []);
  assert.equal(model.corner, "案例或产品");
  // 显示用表头保留「（推断）」这类括注；第二张表的列标 part=1，图上在那里画分隔线。
  assert.deepEqual(model.columns, [{ name: "语言", part: 0 }, { name: "数据库", part: 0 }, { name: "云", part: 1 }, { name: "前端（推断）", part: 1 }]);
  assert.deepEqual(model.rows.map((row) => [row.group, row.label, row.note, row.link?.chapterId ?? null]), [
    ["案例", "テスト新聞社", "组版、电子版", null],
    ["案例", "テスト日報", "", null],
    [null, "テスト组版", "", "入职分册_02_テスト组版"],
    [null, "旧站的其他系统", "", null],
  ]);
  assert.deepEqual(model.tiers.map((tier) => [tier.name, tier.mark, tier.count]), [["标签", "标", 4], ["旧官网", "旧", 2], ["实测", "实", 3], ["推断", "推", 2]]);
  assert.equal(model.blank, 7);
  assert.match(result.summary, /4 行 × 4 个维度/);
});

test("matrix：格子按「、」切段，开头定档，末尾括注是附注；「—」是空格", () => {
  const { model } = buildMatrix(matrixOf(TECH), CTX);
  const [first] = model.rows;
  assert.deepEqual(first.cells[2].tokens, [
    { text: "标签（テスト云）", main: "标签", note: "テスト云", tier: 0 },
    { text: "推断（云）", main: "推断", note: "云", tier: 3 },
  ]);
  assert.deepEqual(first.cells[1].tokens.map((token) => [token.main, token.note, token.tier]), [["标签", "只有一种", 0], ["实测", "", 2]]);
  assert.equal(model.rows[1].cells[0].blank, true);
  assert.deepEqual(model.rows[1].cells[0].tokens, []);
  assert.deepEqual(splitRowName("案例：テスト新聞社（组版）"), { group: "案例", label: "テスト新聞社", note: "组版" });
  assert.deepEqual(splitRowName("テスト组版"), { group: null, label: "テスト组版", note: "" });
});

test("matrix：第一列对不上的行单独成行并提示；不在图例里的写法提示；读不出的行过半就画不了", () => {
  const extra = TECH.replace("| 旧站的其他系统 | — | — |", "| 旧站的其他系统 | — | — |\n| 案例：テスト社外 | 实测 | — |");
  const joined = buildMatrix(matrixOf(extra), CTX);
  assert.equal(joined.ok, true);
  assert.equal(joined.model.rows.length, 5);
  assert.deepEqual(joined.warnings, ["两张表第一列对不上、单独成行的：「案例：テスト社外」"]);
  // 对不上的行左表那几列留空。
  assert.equal(joined.model.rows[4].cells[0].blank, true);

  const odd = buildMatrix(matrixOf(TECH.replace("| 案例：テスト日報 | — | 实测 |", "| 案例：テスト日報 | — | 口头 |")), CTX);
  assert.equal(odd.ok, true);
  assert.equal(odd.model.unknown, 1);
  assert.deepEqual(odd.model.rows[1].cells[1].tokens, [{ text: "口头", main: "口头", note: "", tier: -1 }]);
  assert.ok(odd.warnings.includes("1 种写法不在图例里：「口头」"));

  const failed = buildMatrix(matrixOf(TECH_UNREADABLE), CTX);
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /能按图例读出的行只有 \d+\/4 行/);
});

test("matrix：没有图例时按第一次出现的顺序给样式，并说明", () => {
  const bare = TECH.replace("<!-- viz:matrix-legend -->\n\n", "");
  const result = buildMatrix(matrixOf(bare), CTX);
  assert.equal(result.ok, true);
  assert.equal(result.model.legend, false);
  assert.deepEqual(result.model.tiers.map((tier) => tier.name), ["标签", "实测", "推断", "旧官网"]);
  assert.deepEqual(result.warnings, ["没有图例（matrix-legend），档位按第一次出现的顺序"]);
});

// ── 画法 ──────────────────────────────────────────────────────────────────

const CHAPTERS = [{ id: "入职分册_02_テスト组版", path: "入职分册_02_テスト组版.md", title: "テスト组版", group: "产品", summary: [], minutes: 10, number: 2, short: "テスト组版", subtitle: "" }];

async function setup() {
  const viz = await loadAppModule("app/onboarding-viz/index.tsx");
  const waffle = await loadAppModule("app/onboarding-viz/Waffle.tsx");
  const matrix = await loadAppModule("app/onboarding-viz/Matrix.tsx");
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const render = (source, { mode = "cover", locale = "zh-CN", chapterId = CTX.chapterId, content } = {}) => renderToStaticMarkup(createElement(viz.VizBlock, {
    source, mode, chapterId, content,
    ctx: { today: "2026-12-21", milestones: [], chapters: CHAPTERS, open: () => {}, t: makeCopy(locale) },
  }));
  return { render, waffle, matrix };
}

test("waffle 画法：一家一个按钮，格内写档的符号，只有一格进 Tab 顺序", async () => {
  const { render } = await setup();
  const html = render(waffleOf(CUSTOMERS), { content: CUSTOMERS });
  assert.match(html, /<figure class="ob-viz" data-viz="waffle" data-mode="cover"/);
  assert.match(html, /class="ob-viz-title"[^>]*>テスト客户的三档证据</);
  const cells = [...html.matchAll(/<button type="button" class="ob-waffle-cell"[^>]*>/g)].map((match) => match[0]);
  assert.equal(cells.length, 6);
  assert.equal(cells.filter((cell) => cell.includes('tabindex="0"')).length, 1);
  // ① 最深（step 5），三档依次 5、3、1；读屏念名字、档位、能说到哪一步。
  assert.deepEqual(cells.map((cell) => cell.match(/data-step="(-?\d)"/)[1]), ["5", "1", "3", "1", "3", "1"]);
  assert.match(cells[0], /aria-label="テスト新聞社：①，可以说在用；确认到的产品：テスト组版；刊行频率：日刊；地区：北部"/);
  assert.match(html, /<span aria-hidden="true">①<\/span><\/button>/);
  // 顶部总计条、分组行、图例都写着数，不只靠颜色。
  assert.match(html, /role="img" aria-label="合计 6 家：① 1 家，② 2 家，③ 3 家"/);
  assert.match(html, /class="ob-waffle-section" style="grid-row:2 \/ span 2"[^>]*><span>専門紙<\/span><b>3<\/b>/);
  assert.match(html, /class="ob-waffle-label" data-span="wide" style="grid-row:1"[^>]*>地方紙/);
  assert.match(html, /<b>3 家<\/b><span class="ob-waffle-reach" lang="zh-CN">只能说在名单上<\/span>/);
  assert.match(html, /title="依据：只有名字"/);
  assert.doesNotMatch(html, /ob-viz-warnings/);
});

test("waffle 画法：数对不上时外框出黄色提示，标题旁写手写的数；日文界面换日文", async () => {
  const { render } = await setup();
  const changed = CUSTOMERS.replace("## 地方紙 2 家", "## 地方紙 3 家");
  const html = render(waffleOf(changed), { mode: "hub" });
  assert.match(html, /<ul class="ob-viz-warnings"[^>]*><li>标题「地方紙 3 家」写的是 3 家，表格里有 2 家<\/li>/);
  assert.match(html, /地方紙<small>标题写 3<\/small>/);
  const ja = render(waffleOf(CUSTOMERS), { locale: "ja" });
  assert.match(ja, /合計 6社/);
  assert.match(ja, /<b>3社<\/b>/);
});

test("waffle 画法：方格和图例同在一行容器里，宽画布上图例排到方格右边，窄了换到下面", async () => {
  const { render } = await setup();
  const html = render(waffleOf(CUSTOMERS), { content: CUSTOMERS });
  // 方格区和图例是同一个容器的两个子块，图例紧跟在方格后面；总计条仍在最上面、单独一行。
  assert.match(html, /<div class="ob-waffle-main"><div class="ob-waffle-grid" role="group"/);
  assert.match(html, /<\/button><\/div><\/div><ul class="ob-waffle-legend" data-mode="cover"[^>]*>[\s\S]*<\/ul><\/div><span id="[^"]+" hidden="">/);
  assert.ok(html.indexOf("ob-waffle-total") < html.indexOf("ob-waffle-main"));

  const css = readFileSync(new URL("../app/styles/onboarding-viz-waffle.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.ob-waffle-main \{ display: flex; flex-wrap: wrap;/);
  // 图例至少 14rem 才排到右边；排在右边（自身不到 30rem 宽）时每项一行竖着列。
  assert.match(css, /\.ob-waffle-main > \.ob-waffle-legend \{ flex: 1 1 14rem; container: ob-waffle-key \/ inline-size; \}/);
  assert.match(css, /@container ob-waffle-key \(max-width: 30rem\) \{\s*\.ob-waffle-legend > li \{ flex-basis: 100%; \}/);
});

test("waffle 画法：档位到色阶的对应", async () => {
  const { waffle } = await setup();
  const { waffleStep } = waffle;
  assert.deepEqual([0, 1, 2].map((index) => waffleStep(index, 3)), [5, 3, 1]);
  assert.deepEqual([0, 1].map((index) => waffleStep(index, 2)), [5, 1]);
  assert.equal(waffleStep(0, 1), 5);
  assert.equal(waffleStep(-1, 3), -1);
  assert.equal(waffleStep(6, 7), 0);
});

test("matrix 画法：行头吸左的表格，格里是带首字的小块，「—」是浅色空格，分册行可点", async () => {
  const { render, matrix } = await setup();
  const html = render(matrixOf(TECH), { mode: "hub", chapterId: "入职分册_15_テスト技术", content: TECH });
  assert.match(html, /<figure class="ob-viz" data-viz="matrix" data-mode="hub"/);
  assert.match(html, /<th scope="col" class="ob-matrix-corner">案例或产品<\/th>/);
  assert.equal([...html.matchAll(/<th scope="col"/g)].length, 5);
  assert.match(html, /<th scope="col" data-part-start="">云<\/th>/);
  assert.match(html, /<th scope="rowgroup" colSpan="5"><span class="ob-matrix-group-name">案例<small>2<\/small><\/span><\/th>/i);
  assert.match(html, /<span class="ob-matrix-row-label">テスト新聞社<\/span><small class="ob-matrix-row-note">组版、电子版<\/small>/);
  // 附注：小块上有角标，读屏念原文；悬停的说明框不在静态输出里。
  assert.match(html, /<span class="ob-mx-token" data-tier="0" data-note=""><span aria-hidden="true">标<\/span><span class="sr-only">标签（テスト云）<\/span><\/span>/);
  assert.match(html, /<span class="ob-mx-token" data-tier="3" data-note=""><span aria-hidden="true">推<\/span><span class="sr-only">推断（云）<\/span>/);
  assert.match(html, /<td data-blank=""[^>]*><span class="sr-only">空<\/span><\/td>/);
  assert.match(html, /<button type="button" class="ob-matrix-link" title="打开第 2 册「テスト组版」"><span class="ob-matrix-num" aria-hidden="true">02<\/span><span class="ob-matrix-row-label">テスト组版<\/span><\/button>/);
  assert.match(html, /<span class="ob-matrix-legend-name" lang="zh-CN">标签<\/span><b>4 处<\/b><\/span><span class="ob-matrix-legend-desc" lang="zh-CN">官网的标签<\/span>/);
  assert.match(html, /title="官网的标签；只代表那个案例"/);
  assert.match(html, /「—」：表里留空/);
  assert.equal(matrix.matrixTierStyle(1), "1");
  assert.equal(matrix.matrixTierStyle(4), "other");
  assert.equal(matrix.matrixTierStyle(-1), "unknown");
});

test("matrix 画法：小块右上角的点在图例里有说明，和「—」一起另起一行；没有括注就不出这一项", async () => {
  const { render } = await setup();
  const html = render(matrixOf(TECH), { mode: "hub", chapterId: "入职分册_15_テスト技术", content: TECH });
  assert.match(html, /<li data-extra=""><span class="ob-mx-note-key" aria-hidden="true"><\/span><span class="ob-matrix-legend-head"><span class="ob-matrix-legend-name">有补充说明（悬停看）<\/span><\/span><\/li>/);
  assert.match(html, /<li data-extra=""><span class="ob-mx-blank"/);
  // 档位那几项不带 data-extra：样式按它区分「档位一行、其他记号一行」。
  assert.equal([...html.matchAll(/<li title="[^"]*"><span class="ob-mx-token" data-tier="\d"/g)].length, [...html.matchAll(/<b>\d+ 处<\/b>/g)].length);
  // 封面也有这一项（封面上同样看得到那些点）；日文界面换日文。
  assert.match(render(matrixOf(TECH), { mode: "cover", locale: "ja" }), /補足あり（ホバーで表示）/);
  const plain = TECH.replace("标签（只有一种）", "标签").replace("标签（テスト云）、推断（云）", "标签、推断");
  const plainHtml = render(matrixOf(plain), { mode: "hub", content: plain });
  assert.doesNotMatch(plainHtml, /data-note=/);
  assert.doesNotMatch(plainHtml, /ob-mx-note-key/);
});

test("matrix 样式：表头和格里的小块不折行，剩下的宽先给行头到 --mx-head-max；只有紧凑排法才让表头折行、小块缩小", () => {
  const css = readFileSync(new URL("../app/styles/onboarding-viz-matrix.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
  assert.match(rule(".ob-matrix-table thead th"), /white-space: nowrap;/);
  assert.match(rule(".ob-mx-tokens"), /flex-wrap: nowrap;/);
  assert.match(rule(".ob-matrix-corner"), /width: var\(--mx-head-max\);/);
  // 行头内容不撑列宽（不然长行名会把维度列挤得折行）。
  assert.match(rule(".ob-matrix-row-text, .ob-matrix-link"), /min-width: var\(--mx-head\);[^}]*contain: inline-size;/);
  // 带点的段和后一段多留间距，点不贴到后一段上。
  assert.match(rule(".ob-mx-token[data-note]:not(:last-child)"), /margin-right: 3px;/);
  // 图例说明写全，不再截成两行加省略号。
  assert.doesNotMatch(rule(".ob-matrix-legend-desc"), /line-clamp/);
  assert.match(rule('.ob-matrix[data-fit="tight"] .ob-matrix-table thead th'), /white-space: normal;/);
  assert.match(rule('.ob-matrix[data-fit="tight"] .ob-matrix-corner'), /width: auto;/);
  assert.match(rule('.ob-matrix[data-fit="tight"]:not([data-mode="cover"])'), /--mx-token: 18px;/);
});

test("matrix 画法：封面版不写图例说明；画不出时退回原表并写明原因", async () => {
  const { render } = await setup();
  const cover = render(matrixOf(TECH), { mode: "cover" });
  assert.match(cover, /data-mode="cover"/);
  assert.doesNotMatch(cover, /ob-matrix-legend-desc/);
  const fallback = render(matrixOf(TECH_UNREADABLE), { mode: "cover" });
  assert.match(fallback, /这张图读不出：能按图例读出的行只有 \d+\/4 行/);
  assert.match(fallback, /<table class="ob-viz-table">/);
  assert.doesNotMatch(fallback, /<figure/);
});
