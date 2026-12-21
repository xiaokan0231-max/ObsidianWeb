import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  interviewPrepStructureIssues, onboardingCatalogVizIssues, onboardingChapterIssues, onboardingChapterTargets,
} from "../lib/interview-prep-validation.mjs";
import { buildViz } from "../lib/onboarding-viz/index.ts";
import { scanVizSources, VIZ_TYPE_NAMES, VIZ_TYPES } from "../lib/onboarding-viz-spec.ts";

/*
 * 入职分册的可视化标记接进 vault:check。只查结构和标题、图例里写明的数；
 * 某张图画不出由页面的 build 判定：页面退回原表并写原因，那是图的事，不算笔记写错，vault:check 不报。
 * 全部用虚构名。
 */

// 虚构的产品分册：一张进出表作封面图，一组客户名单作主题页主图，图例写在名单前面。
const CHAPTER = `# テスト組版：把稿件拼成版面

## 五分钟速读

- 稿件从记者进来，拼好的版面交给印刷所。[^p]

## 进和出

<!-- viz:io cover -->

| 方向 | 对方 | 传什么 |
|---|---|---|
| 进 | 记者 | 原稿[^p] |
| 出 | 印刷所 | 版面[^p] |

## 三档证据

<!-- viz:waffle-legend -->

| 档 | 家数 |
|---|---|
| ① | 1 |
| ② | 1 |

## 地方紙 2 家

<!-- viz:waffle hub scope=chapter -->

| 报社 | 证据档 |
|---|---|
| テスト新聞 | ① |
| テスト日報 | ② |

[^p]: [产品页](https://example.com/product)，2026-12-01取得
`;

// 同样的表，一个标记都不打：分组标题写错了数也不归可视化检查管。
const PLAIN = CHAPTER.replace(/<!-- viz:[^>]*-->\n\n/g, "").replace("## 地方紙 2 家", "## 地方紙 5 家");

const frontmatter = (extra = {}) => ({ type: "material", material_kind: "onboarding-chapter", title: "テスト組版", onboarding_of: "[[入職準備]]", chapter_group: "产品", chapter_order: 1, publish: false, ...extra });
const vizIssues = (content) => onboardingChapterIssues(frontmatter(), content);

// 每种写错只多出一条，且说得出错在哪。
const BROKEN = {
  unknownType: [CHAPTER.replace("viz:io cover", "viz:flow cover"), "不认识的图种「flow」"],
  missingColumn: [CHAPTER.replace("| 方向 | 对方 | 传什么 |", "| 方向 | 谁 | 传什么 |"), "缺「对方」列"],
  notTable: [CHAPTER.replace("<!-- viz:io cover -->\n\n", "<!-- viz:io cover -->\n\n下面是进出表。\n\n"), "下面不是表格"],
  duplicateCover: [CHAPTER.replace("viz:waffle hub", "viz:waffle cover hub"), "一册只能有一张封面图"],
  headingCount: [CHAPTER.replace("## 地方紙 2 家", "## 地方紙 3 家"), "标题「地方紙 3 家」写的是 3 家，表格里有 2 行"],
};

test("分册接上可视化标记的检查：未知类型、缺列、后面不是表、重复封面、标题数与行数不符逐项报出", () => {
  assert.deepEqual(vizIssues(CHAPTER), []);
  for (const [name, [content, expected]] of Object.entries(BROKEN)) {
    const issues = vizIssues(content);
    assert.equal(issues.length, 1, `${name}: ${issues.join(" / ")}`);
    assert.ok(issues[0].includes(expected), `${name}: ${issues[0]}`);
  }
  // 参数、空行、图例家数、附表的主表也照同一套规则查。
  for (const [content, expected] of [
    [CHAPTER.replace("viz:io cover", "viz:io cover size=big"), "不认识的参数「size=」"],
    [CHAPTER.replace("## 进和出\n\n<!-- viz:io", "## 进和出\n<!-- viz:io"), "标记块前面要空一行"],
    [CHAPTER.replace("| ① | 1 |", "| ① | 2 |"), "图例「①」写的是 2 家，表格里算出 1 家"],
    [CHAPTER.replace("viz:waffle hub scope=chapter", "viz:io"), "找不到它的主表（waffle）"],
    [CHAPTER.replace("viz:io cover", "viz:io cover hub"), "一册只能有一张主题页主图"],
    // scope 后面的同类表表头写错一个字：它会从合成图里掉出去，要在 vault:check 拦下。
    [`${CHAPTER}\n## 再一组 1 家\n\n| 报社 | 证据 |\n|---|---|\n| テスト夕刊 | ① |\n`, "「再一组 1 家」下那张表（报社｜证据）像是这张图的一部分，但缺「证据档」列，没有并进图里"],
    // join=next 两张表中间夹着小标题：拼成一张图后它没处放。
    [CHAPTER.replace("viz:io cover -->\n\n| 方向 | 对方 | 传什么 |\n|---|---|---|\n| 进 | 记者 | 原稿[^p] |\n| 出 | 印刷所 | 版面[^p] |",
      "viz:matrix cover join=next -->\n\n| 产品 | 语言 |\n|---|---|\n| テスト組版 | 标签[^p] |\n\n**运行环境**\n\n| 产品 | 云 |\n|---|---|\n| テスト組版 | 推断 |"), "join=next 的两张表之间不能有正文"],
  ]) {
    assert.ok(vizIssues(content).some((issue) => issue.includes(expected)), expected);
  }
});

test("没打标记的分册不受影响；画不出的图只退回原表，vault:check 不报", () => {
  assert.deepEqual(vizIssues(PLAIN), []);
  assert.deepEqual(scanVizSources(PLAIN), []);
  // 方向一格都不是「进」「出」：页面画不出、退回原表，但结构合法，体检放行。
  const unreadable = CHAPTER.replace("| 进 | 记者 |", "| 横 | 记者 |").replace("| 出 | 印刷所 |", "| 纵 | 印刷所 |");
  assert.deepEqual(vizIssues(unreadable), []);
  const [io] = scanVizSources(unreadable);
  assert.equal(io.marker.type, "io");
  assert.equal(buildViz(io, { chapterId: "入职分册_01_テスト組版", chapterShort: "テスト組版", today: "2026-12-21", milestones: [] }).ok, false);
});

test("组名不能含「/」；业务、产品、客户、词库、公司、技术六个组名都合法", () => {
  assert.ok(onboardingChapterIssues(frontmatter({ chapter_group: "公司/人" }), CHAPTER).some((issue) => issue.includes("chapter_group「公司/人」不能含「/」")));
  const groups = ["业务", "产品", "客户", "词库", "公司", "技术"];
  for (const group of groups) assert.deepEqual(onboardingChapterIssues(frontmatter({ chapter_group: group }), CHAPTER), [], group);
  const structure = (content) => interviewPrepStructureIssues(content, 2, { kind: "onboarding", contract: "onboarding-2026-12" });
  const rows = groups.map((group, index) => [group, `入职分册_0${index + 1}_テスト${index + 1}`]);
  assert.deepEqual(structure(mainNote(rows)), []);
  const slashed = structure(mainNote([["公司/人", "入职分册_01_テスト1"], ...rows.slice(1)]));
  assert.equal(slashed.length, 1);
  assert.match(slashed[0], /分组「公司\/人」不能含「\/」/);
});

test("分册目录层面：同一组最多一张主题页主图，副图和别的组不算", () => {
  const rows = [["业务", "入职分册_01_甲"], ["业务", "入职分册_02_乙"], ["业务", "入职分册_03_丙"], ["客户", "入职分册_04_丁"]];
  const content = mainNote(rows);
  const [a, b, c, d] = onboardingChapterTargets(content);
  const side = CHAPTER.replace("viz:waffle hub", "viz:waffle hub=side");
  const none = CHAPTER.replace("viz:waffle hub", "viz:waffle");
  assert.deepEqual(onboardingCatalogVizIssues(content, new Map([[a, CHAPTER], [b, side], [c, none], [d, CHAPTER]])), []);
  const doubled = onboardingCatalogVizIssues(content, new Map([[a, CHAPTER], [b, side], [c, CHAPTER], [d, CHAPTER]]));
  assert.equal(doubled.length, 1);
  assert.match(doubled[0], /分组「业务」有 2 册标了主题页主图（hub）：入职分册_01_甲、入职分册_03_丙/);
  // 读不到的分册（断链另有报错）跳过；目录表头坏了也不在这里重复报。
  assert.deepEqual(onboardingCatalogVizIssues(content, new Map([[a, CHAPTER]])), []);
  assert.deepEqual(onboardingCatalogVizIssues(content.replace("| 分组 |", "| 组 |"), new Map([[a, CHAPTER], [c, CHAPTER]])), []);
  // 分组按纯文字归并：加粗的「业务」和「业务」是同一组。
  assert.equal(onboardingCatalogVizIssues(content.replace("| 业务 | [[20_求職/Test/入职准备/入职分册_03_丙", "| **业务** | [[20_求職/Test/入职准备/入职分册_03_丙"), new Map([[a, CHAPTER], [c, CHAPTER]])).length, 1);
});

test("npm run vault:check 对虚构分册报出标记错误和同组两张主图，没打标记的分册不受影响", async () => {
  const vault = await mkdtemp(join(tmpdir(), "onboarding-viz-vault-"));
  try {
    const directory = join(vault, "20_求職", "Test");
    await mkdir(join(directory, "入职准备"), { recursive: true });
    const chapters = [
      ["业务", "入职分册_01_甲", CHAPTER],
      ["业务", "入职分册_02_乙", CHAPTER],
      ["业务", "入职分册_03_丙", PLAIN],
      ...["产品", "客户", "词库", "公司", "技术"].map((group, index) => [group, `入职分册_0${index + 4}_${Object.keys(BROKEN)[index]}`, Object.values(BROKEN)[index][0]]),
    ];
    const yaml = (data) => `---\n${Object.entries(data).map(([key, value]) => `${key}: ${typeof value === "string" && value.startsWith("[[") ? `"${value}"` : value}`).join("\n")}\n---\n`;
    const main = { type: "interview-prep", prep_version: 2, prep_kind: "onboarding", prep_contract: "onboarding-2026-12", company: "株式会社テスト",
      round: "入社準備", session_id: "test-s01", session_order: 1, session_status: "preparing", case: "[[Test_case]]", publish: false };
    await Promise.all([
      writeFile(join(directory, "Test_case.md"), yaml({ type: "job-case", case_id: "test-case", company: "株式会社テスト", status: "内定", status_updated: "2026-12-01", channel: "企業直投/ATS", origin: "manual" }) + "# Test case\n"),
      writeFile(join(directory, "入職準備.md"), yaml(main) + mainNote(chapters.map(([group, id]) => [group, id]))),
      ...chapters.map(([group, id, content], index) => writeFile(join(directory, "入职准备", `${id}.md`), yaml(frontmatter({ chapter_group: group, chapter_order: index + 1 })) + content)),
    ]);
    const run = spawnSync(process.execPath, ["scripts/vault-check.mjs"], { cwd: new URL("..", import.meta.url), env: { ...process.env, OBSIDIAN_VAULT_PATH: vault }, encoding: "utf8" });
    const output = run.stdout + run.stderr;
    assert.equal(run.status, 1, output);
    const lines = output.split("\n").filter((line) => line.includes("入职分册_") || line.includes("入職準備.md"));
    for (const [index, [name, [, expected]]] of Object.entries(BROKEN).entries()) {
      const id = `入职分册_0${index + 4}_${name}`;
      assert.ok(lines.some((line) => line.includes(`${id}.md: `) && line.includes(expected)), `${id}: ${expected}\n${output}`);
    }
    assert.ok(lines.some((line) => line.includes("入職準備.md: 分组「业务」有 2 册标了主题页主图（hub）：入职分册_01_甲、入职分册_02_乙")), output);
    // 合法的、没打标记的分册一条都不报；问题总数就是上面这几条。
    assert.ok(!lines.some((line) => /入职分册_0[123]_[甲乙丙]\.md: /.test(line)), output);
    assert.match(output, new RegExp(`${Object.keys(BROKEN).length + 1} 件の問題`));
  } finally {
    await rm(vault, { recursive: true, force: true });
  }
});

test("写作契约与代码同一份名单：skill 列全 8 种类型和每个列名，分册模板的示例标记合法", async () => {
  const read = (name) => readFile(new URL(`../.agents/skills/job-onboarding-prep/${name}`, import.meta.url), "utf8");
  const [skill, reference, template] = await Promise.all([read("SKILL.md"), read("references/viz-markers.md"), read("assets/入职分册_テンプレート.md")]);
  assert.match(skill, /## \d+\. 可视化标记/);
  assert.match(skill, /\(references\/viz-markers\.md\)/);
  assert.doesNotMatch(skill, /三栏版面/, "阅读页已经不是三栏版面，表格宽度的理由要跟着改");
  for (const type of VIZ_TYPE_NAMES) assert.ok(reference.includes(`\`${type}\``), type);
  // 吸收和拼接的两条限制写在契约里，作者照着写才不会被 vault:check 拦。
  assert.match(reference, /两张表之间只能是空行/);
  assert.match(reference, /标记那张表自己缺必需列时不吸收/);
  assert.match(reference, /认到了部分必需列/);
  for (const [type, spec] of Object.entries(VIZ_TYPES)) {
    for (const [role, column] of Object.entries(spec.columns ?? {})) {
      for (const name of column.names) assert.ok(reference.includes(name), `${type}.${role}：${name}`);
    }
  }
  const filled = template.replace(/\{\{[^}]*\}\}/g, "テスト");
  const sources = scanVizSources(filled);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].error, null);
  assert.ok(VIZ_TYPE_NAMES.includes(sources[0].marker.type));
});

/** 虚构的入职准备正本；rows 是分册目录的 [分组, 分册文件名]。 */
function mainNote(rows) {
  return `# 株式会社テスト 入社準備

## 纵览与建议

先读第一册。

### 时间节点

| 日期 | 事项 | 说明 |
|---|---|---|
| 2026-12-20 | 初日 | 说明 |

### 现在办

- 办一件事。

### 现在读

1. [[${rows[0][1]}|先读第一册]]

## 分册目录

| 分组 | 分册 | 一句话 | 分钟 |
|---|---|---|---|
${rows.map(([group, id], index) => `| ${group} | [[20_求職/Test/入职准备/${id}\\|第 ${index + 1} 册]] | 一句话 | 10 |`).join("\n")}

## 待问清单

| 编号 | 场合 | 日语问法 | 想知道什么 | 已有线索 | 回答 |
|---|---|---|---|---|---|
| Q01 | 初日 | 席はどちらですか。 | 座位 | | |

## 一页纸

### 产品

- 组版到印刷。

## 研究资料

- [公司官网](https://example.com/)
`;
}
