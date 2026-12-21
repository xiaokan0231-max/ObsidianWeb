import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseInterviewPrepDoc } from "../lib/interview-prep-doc.ts";
import { meetingPrepRounds, selectRelevantInterviewPrepDoc } from "../lib/interview-prep-index.ts";
import { buildInterviewReadModelRecords } from "../lib/interview-read-model.ts";
import { interviewQuery } from "../lib/server/interview-read-model.ts";
import { appViewFromPathname, appViewHref } from "../app/app-route.ts";
import { getNavigation, getPageCommands, NAVIGATION } from "../app/navigation.ts";
import { adjacentOnboardingChapter, askChapterTally, currentAskGroup, milestoneTrack, prepOnboardingView, todoTitle } from "../lib/interview-prep-onboarding.ts";
import { prepV2StageSections } from "../lib/interview-prep-v2.ts";
import { interviewPrepStructureIssues, onboardingChapterIssues, onboardingChapterTargets, onboardingFrontmatterIssues } from "../lib/interview-prep-validation.mjs";
import { attachReadings, splitRuby, tokenizeInline } from "../lib/markdown-inline.ts";
import { buildCalendarEvents, extractLinks } from "../lib/memory-atlas-data.ts";
import { includeAiSourceNote, includePublishedNote } from "../lib/vault-boundary.mjs";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const IMAGE = "0123456789abcdef01234567.webp";
const BODY = `# 株式会社テスト 入社準備

## 纵览与建议

先读全体像。

### 时间节点

| 日期 | 事项 | 说明 |
|---|---|---|
| 2026-12-01 | 已过的节点 | 说明一 |
| 2026-12-20 | 初日 | 说明二 |

### 现在办

- 办一件事。

### 现在读

1. [[入职分册_01_全体像|先读全体像]]

## 分册目录

| 分组 | 分册 | 一句话 | 分钟 |
|---|---|---|---|
| 业务 | [[20_求職/Test/入职准备/入职分册_01_全体像\\|全体像]] | 知道流程 | 10 |
| 技术 | [[20_求職/Test/入职准备/入职分册_02_技術\\|技术证据]] | 知道技术 | 12 |

## 待问清单

| 编号 | 场合 | 日语问法 | 想知道什么 | 已有线索 | 回答 |
|---|---|---|---|---|---|
| Q01 | 1on1 | 評価（ひょうか）の時期はいつですか。 | 评价时点 | 官网没写 | |
| Q02 | 初日 | 席はどちらですか。 | 座位 | | 窗边 |
| Q03 | 入社前 | 持ち物はありますか。 | 要带什么 | | |

## 一页纸

### 产品

- 制作到配信。

## 研究资料

- [公司官网](https://example.com/)
`;
const note = (content, frontmatter = {}, path = "20_求職/Test/入職準備.md") => ({
  path, tags: [], stat: { ctime: 1, mtime: 1, size: 1 }, content,
  frontmatter: { type: "interview-prep", prep_version: 2, prep_kind: "onboarding", prep_contract: "onboarding-2026-12", company: "株式会社テスト",
    round: "入社準備", session_id: "test-s04", session_order: 4, session_status: "preparing", case: "[[Test_case]]", publish: false, ...frontmatter },
});
const issues = (content, options = {}) => interviewPrepStructureIssues(content, 2, { kind: "onboarding", contract: "onboarding-2026-12", ...options });
const CHAPTER = `# 全体像

## 五分钟速读

- 货品在**検収**（けんしゅう）端末登记。

![流程示意](../../_入职图/${IMAGE})
图源：官方示意｜2026-12-01｜[产品页](https://example.com/product)

## 功能

正文。
`;
const chapterFrontmatter = { type: "material", material_kind: "onboarding-chapter", title: "全体像", onboarding_of: "[[入職準備]]", chapter_group: "业务", chapter_order: 1, publish: false };

test("入职准备按自己的五章检查，缺章、多章、坏表头、坏编号逐项报出", () => {
  assert.deepEqual(issues(BODY), []);
  assert.ok(issues(BODY, { contract: "2026-11" }).some((issue) => issue.includes("prep_contract")));
  assert.ok(issues(BODY.replace("## 研究资料", "## 志望動機\n\n正文\n\n## 研究资料")).some((issue) => issue.includes("额外的 H2「志望動機」")));
  assert.ok(issues(BODY.replace("### 现在办", "### 待办")).some((issue) => issue.includes("### 现在办")));
  assert.ok(issues(BODY.replace("| 分组 | 分册 |", "| 组 | 分册 |")).some((issue) => issue.includes("分册目录的表头缺少：分组")));
  assert.ok(issues(BODY.replace("20_求職/Test/入职准备/入职分册_02_技術", "入职分册_02_技術")).some((issue) => issue.includes("带路径的双链")));
  assert.ok(issues(BODY.replace("入职分册_02_技術", "入职分册_01_全体像")).some((issue) => issue.includes("两册都叫 入职分册_01_全体像")));
  // 页面按文件名区分分册：放在不同目录也算重名。
  assert.ok(issues(BODY.replace("20_求職/Test/入职准备/入职分册_02_技術", "20_求職/Test/旧稿/入职分册_01_全体像")).some((issue) => issue.includes("两册都叫")));
  assert.ok(issues(BODY.replace("| Q02 | 初日 |", "| Q01 | 翌日 |")).some((issue) => issue.includes("Q01 重复")));
  assert.ok(issues(BODY.replace("| Q02 | 初日 |", "| Q02 | 翌日 |")).some((issue) => issue.includes("场合「翌日」")));
  // 下面几种写法页面会整块不显示或算不出倒计时，以前体检放行。
  assert.ok(issues(BODY.replace("| 日期 | 事项 | 说明 |", "| 时间 | 事项 | 说明 |")).some((issue) => issue.includes("时间节点的表头缺少：日期")));
  assert.ok(issues(BODY.replace("| 2026-12-20 | 初日", "| 2026年12月20日 | 初日")).some((issue) => issue.includes("YYYY-MM-DD")));
  for (const date of ["2026-13-25", "2027-02-30"]) assert.ok(issues(BODY.replace("| 2026-12-20 | 初日", `| ${date} | 初日`)).some((issue) => issue.includes("真实存在")), date);
  // 单元格里没转义的 | 让内容错位，坏掉的分隔行变成一行内容，被空行断开的表后半截不进清单：页面都照错的样子显示。
  assert.ok(issues(BODY.replace("| 评价时点 | 官网没写 |", "| 评价时点 | A|B |")).some((issue) => issue.includes("待问清单第 1 行有 7 格")));
  assert.ok(issues(BODY.replace("| 分组 | 分册 | 一句话 | 分钟 |\n|---|---|---|---|", "| 分组 | 分册 | 一句话 | 分钟 |\n|-|-|-|-|")).some((issue) => issue.includes("分册目录的第二行要是分隔行")));
  assert.ok(issues(BODY.replace("| Q02 | 初日 |", "\n| Q02 | 初日 |")).some((issue) => issue.includes("待问清单被空行")));
  assert.ok(issues(BODY.replace("| Q03 | 入社前 |", "<!-- 暂停 -->\n| Q03 | 入社前 |")).some((issue) => issue.includes("待问清单被空行")));
  assert.ok(issues(BODY.replace("| Q03 | 入社前 |", "Q03 | 入社前 |")).some((issue) => issue.includes("待问清单被空行")));
  // 省略最后的空格子、表后隔着文字另写一张表，页面都照常显示。
  assert.deepEqual(issues(BODY.replace("| 要带什么 | | |", "| 要带什么 |")), []);
  assert.deepEqual(issues(BODY.replace("## 一页纸", "问到后把回答填进表里。\n\n| 场合 | 说明 |\n|---|---|\n| 初日 | 第一天 |\n\n## 一页纸")), []);
  assert.deepEqual(issues(BODY.replace("| 2026-12-20 | 初日 | 说明二 |", "| 2026-12-20 | 初日 | 说明二 |\n日期见 [[A|甲]] 和 [[B|乙]]。")), []);
  assert.deepEqual(issues(BODY.replace("|---|---|---|\n| 2026-12-01", "|:---|:---:|---:|\n| 2026-12-01")), [], "对齐写法是合法的分隔行");
  assert.ok(issues(BODY.replace("| 知道流程 | 10 |", "| 知道流程 | 10")).some((issue) => issue.includes("分册目录有一行漏了行尾的 |")));
  assert.ok(issues(BODY.replace("| 座位 | | 窗边 |", "| 座位 | | 窗边")).some((issue) => issue.includes("待问清单有一行漏了行尾的 |")));
  assert.deepEqual(onboardingChapterTargets(BODY), ["20_求職/Test/入职准备/入职分册_01_全体像", "20_求職/Test/入职准备/入职分册_02_技術"]);
});

test("写了日期、分享名或允许发布就报错，准备中的稿不会变成日历里的面谈", () => {
  assert.deepEqual(onboardingFrontmatterIssues(note(BODY).frontmatter), []);
  for (const extra of [{ date: "2026-12-20" }, { time: "10:00" }, { share_slug: "x" }, { publish: true }, { session_status: "scheduled" }]) {
    assert.equal(onboardingFrontmatterIssues({ ...note(BODY).frontmatter, ...extra }).length, 1, JSON.stringify(extra));
  }
  const jobCase = { path: "20_求職/Test/Test_case.md", tags: [], stat: { ctime: 1, mtime: 1, size: 1 }, content: "# Test", frontmatter: { type: "job-case", case_id: "test-case", company: "株式会社テスト", status: "内定" } };
  assert.deepEqual(buildCalendarEvents([jobCase, note(BODY)], new Date("2026-12-10T00:00:00+09:00")), []);
});

test("分册：速读在最前，图片只认本机附件并且必须带图源", () => {
  assert.deepEqual(onboardingChapterIssues(chapterFrontmatter, CHAPTER), []);
  assert.ok(onboardingChapterIssues(chapterFrontmatter, CHAPTER.replace("## 五分钟速读", "## 简介")).some((issue) => issue.includes("五分钟速读")));
  assert.ok(onboardingChapterIssues(chapterFrontmatter, CHAPTER.replace(/图源：.+\n/, "")).some((issue) => issue.includes("图源")));
  assert.ok(onboardingChapterIssues(chapterFrontmatter, CHAPTER.replace(`../../_入职图/${IMAGE}`, "https://example.com/a.webp")).some((issue) => issue.includes("本机附件")));
  assert.ok(onboardingChapterIssues({ ...chapterFrontmatter, publish: true }, CHAPTER).some((issue) => issue.includes("publish")));
  // 写在列表、表格里或带标题的图绕不过地址和图源检查；代码里的示例不算。
  for (const line of ["- ![旧画面](https://example.com/a.png)", `| ![旧画面](../../_入职图/${IMAGE}) | 说明 |`, `![旧画面](../../_入职图/${IMAGE} "旧站")`]) {
    assert.ok(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n${line}\n`).some((issue) => issue.includes("独占一行")), line);
  }
  assert.deepEqual(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n写法是 \`![说明](地址)\`。\n`), []);
  // 读音标到中文头上的写法要拦；日语句子、单元格里的词和对应日语词的括号照常。
  for (const line of ["负责検収（けんしゅう）的人。", "在検品完成后出荷（しゅっか）。"]) {
    assert.ok(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n${line}\n`).some((issue) => issue.includes("日语词要加粗")), line);
  }
  for (const line of ["先找负责人（リーダー）确认。", "評価（ひょうか）の時期はいつですか。", "| 検収（けんしゅう） | 验收 |", "用 Laravel（ララベル）写的。"]) {
    assert.deepEqual(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n${line}\n`), [], line);
  }
  // 页面只把连续的常用汉字、字母、数字当底字：下面这些都会把读音标到错的范围上。
  for (const line of ["**负责組版（くみはん）**的是整理部。", "山﨑太郎（やまざきたろう）さん", "御茶ノ水（おちゃのみず）", "PHP案件（あんけん）", "负责検収（けんしゅう）的人。"]) {
    assert.ok(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n${line}\n`).some((issue) => issue.includes("日语词要加粗")), line);
  }
  for (const line of ["**运用部门の体制**（うんようぶもん）", "**運用部門と体制**（うんようぶもん）"]) {
    assert.ok(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n${line}\n`).some((issue) => issue.includes("加粗的范围比读音宽")), line);
  }
  // 日语里照常用的字、代码里的示例、加粗划好边界的写法都放行。
  for (const line of ["髙橋（たかはし）さん", "飛驒（ひだ）の工場", "**差戻し**（さしもどし）", "**切り分け**（きりわけ）", "**ヶ月**（かげつ）", "例：`検収（けんしゅう）`", "```\n负责検収（けんしゅう）\n```", "  ```\n  负责検収（けんしゅう）\n  ```"]) {
    assert.deepEqual(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n${line}\n`), [], line);
  }
  // 脚注对不上、Obsidian 嵌入、表格里的 <br> 页面都显示不了；Yahoo![^1] 是脚注不是图。
  assert.ok(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n见注释[^a]。\n`).some((issue) => issue.includes("[^a] 没有定义")));
  assert.ok(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n[^b]: 多出来的定义\n`).some((issue) => issue.includes("[^b] 有定义")));
  assert.deepEqual(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\nYahoo![^c] 的新闻。\n\n[^c]: 出处\n`), []);
  assert.ok(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n![[截图.png]]\n`).some((issue) => issue.includes("![[…]]")));
  assert.ok(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n| 甲<br>乙 | 丙 |\n`).some((issue) => issue.includes("<br>")));
  // 缩进的图和图源照样认。
  assert.deepEqual(onboardingChapterIssues(chapterFrontmatter, `${CHAPTER}\n  ![流程](../../_入职图/${IMAGE})\n  图源：官方示意｜2026-12-01｜[产品页](https://example.com/product)\n`), []);
  const chapter = note(CHAPTER, {}, "20_求職/Test/入职准备/入职分册_01_全体像.md");
  chapter.frontmatter = chapterFrontmatter;
  assert.equal(includeAiSourceNote(chapter), false);
  assert.equal(includePublishedNote(chapter), false);
  // 目录里类型写错、什么都没写的笔记同样挡住；写对类型但放错目录的也挡住。
  for (const frontmatter of [{ type: "material", material_kind: "onboarding_chapter" }, { type: "material" }, {}]) {
    assert.equal(includePublishedNote({ ...chapter, frontmatter }), false, JSON.stringify(frontmatter));
    assert.equal(includeAiSourceNote({ ...chapter, frontmatter }), false, JSON.stringify(frontmatter));
  }
  const elsewhere = { ...chapter, path: "20_求職/Test/資料.md" };
  assert.equal(includeAiSourceNote(elsewhere), false);
  assert.equal(includePublishedNote({ ...elsewhere, frontmatter: { ...chapterFrontmatter, publish: undefined } }), false);
  assert.equal(includeAiSourceNote({ ...elsewhere, frontmatter: { type: "material" } }), true);
  assert.equal(includePublishedNote({ ...elsewhere, frontmatter: { type: "material" } }), true);
});

test("页面数据：目录带路径，问题按会遇到的先后排，坏表头点名", () => {
  const doc = parseInterviewPrepDoc(note(BODY), []);
  assert.equal(doc.prepKind, "onboarding");
  assert.deepEqual(prepV2StageSections(doc), []);
  const view = prepOnboardingView(doc);
  assert.deepEqual(view.chapterGroups.map((group) => [group.name, group.chapters.map((chapter) => [chapter.id, chapter.path, chapter.title, chapter.minutes])]), [
    ["业务", [["入职分册_01_全体像", "20_求職/Test/入职准备/入职分册_01_全体像.md", "全体像", 10]]],
    ["技术", [["入职分册_02_技術", "20_求職/Test/入职准备/入职分册_02_技術.md", "技术证据", 12]]],
  ]);
  assert.deepEqual(view.asks.map((ask) => [ask.id, ask.open]), [["Q03", true], ["Q02", false], ["Q01", true]]);
  assert.equal(view.milestones.length, 2);
  assert.ok(!JSON.stringify(extractLinks(BODY)).includes("\\\\"), "表格别名的反斜杠不属于笔记名");
  assert.deepEqual(view.broken, []);
  // 补记的较早节点排回前面，表外的说明不丢。
  const late = prepOnboardingView(parseInterviewPrepDoc(note(BODY.replace("| 2026-12-20 | 初日 | 说明二 |", "| 2026-12-20 | 初日 | 说明二 |\n| 2026-12-10 | 补记 | 说明三 |\n\n日期以公司邮件为准。")), []));
  assert.deepEqual(late.milestones.map((item) => item.date), ["2026-12-01", "2026-12-10", "2026-12-20"]);
  assert.equal(late.milestoneNotes.length, 1);
  assert.deepEqual(prepOnboardingView(parseInterviewPrepDoc(note(BODY.replace("| 编号 |", "| 号 |")), [])).broken, ["待问清单"]);
  // 回答栏手填时只能用 <br> 换行，页面按行显示，不露出标签。
  const answered = prepOnboardingView(parseInterviewPrepDoc(note(BODY.replace("| 座位 | | 窗边 |", "| 座位 | | 窗边<br>三楼 |")), []));
  assert.deepEqual(answered.asks.find((ask) => ask.id === "Q02").answer, [{ kind: "text", text: "窗边\n三楼" }]);
});

test("入职准备一直停在准备中，也不会压过别家日程未定的面试；只剩它时才作默认页", () => {
  const onboarding = parseInterviewPrepDoc(note(BODY), []);
  const pending = parseInterviewPrepDoc(note("# 一次面接\n\n## 纵览与建议\n\n- 准备。\n", { prep_kind: undefined, prep_contract: undefined, company: "株式会社サンプル", round: "一次面接", session_id: "sample-s01", session_order: 1, case: "[[Sample_case]]" }, "20_求職/Sample/面接準備.md"), []);
  assert.equal(selectRelevantInterviewPrepDoc([onboarding, pending], "2026-12-10")?.note.path, pending.note.path);
  assert.equal(selectRelevantInterviewPrepDoc([onboarding], "2026-12-10")?.note.path, onboarding.note.path);
  // 入职准备有自己的一级页：同一家只剩已结束的面试时，面试作战也打开那场面试，不打开入职准备。
  const past = parseInterviewPrepDoc(note("# 最终面接\n\n## 纵览与建议\n\n- 准备。\n", { prep_kind: undefined, prep_contract: undefined, round: "最終面接", session_id: "test-s02", session_order: 2, date: "2026-11-20", session_status: "completed" }, "20_求職/Test/最終面接.md"), []);
  assert.equal(selectRelevantInterviewPrepDoc([onboarding, past], "2026-12-10")?.note.path, past.note.path);
  assert.deepEqual(meetingPrepRounds([onboarding, past, pending]).map((doc) => doc.note.path), [past.note.path, pending.note.path]);
});

test("注音只拆纯假名括号；附件图换成本机地址，其他相对路径仍是文字", () => {
  assert.deepEqual(splitRuby("「検収（けんしゅう）」端末（约3台）"), ["「", { base: "検収", reading: "けんしゅう" }, "」端末（约3台）"]);
  // 中文紧挨着日语词时用加粗划边界，读音不能标到中文头上。
  assert.deepEqual(attachReadings(tokenizeInline("负责**検収**（けんしゅう）的人")), [{ type: "text", text: "负责" }, { type: "ruby", base: "検収", reading: "けんしゅう" }, { type: "text", text: "的人" }]);
  assert.deepEqual(attachReadings(tokenizeInline("**重点**（约3台）")).map((token) => token.type), ["strong", "text"]);
  assert.deepEqual(tokenizeInline(`![流程](../../_入职图/${IMAGE})`), [{ type: "image", alt: "流程", src: `/api/interview/illustration?image=${IMAGE}` }]);
  assert.deepEqual(tokenizeInline(`![流程|300](../../_入职图/${IMAGE})`), [{ type: "image", alt: "流程", src: `/api/interview/illustration?image=${IMAGE}`, width: 300 }]);
  // 汉字后面的片假名是对应的日语词，不是读音。
  assert.deepEqual(splitRuby("值班负责人（リーダー）确认"), ["值班负责人（リーダー）确认"]);
  assert.deepEqual(attachReadings(tokenizeInline("**负责人**（リーダー）")).map((token) => token.type), ["strong", "text"]);
  assert.deepEqual(splitRuby("Laravel（ララベル）"), [{ base: "Laravel", reading: "ララベル" }]);
  for (const bad of [`../../_入职图/${IMAGE.replace("webp", "svg")}`, "../../_入职图/../secret.webp", `../../其他/${IMAGE}`, "http://example.com/a.png"]) {
    assert.equal(tokenizeInline(`![x](${bad})`)[0].type, "text", bad);
  }
});

test("附件图接口只在本机、只认哈希文件名", async () => {
  const asked = [];
  const { GET } = await loadAppModule("app/api/interview/illustration/route.ts", { stubs: { "@/lib/server/obsidian": { readIllustration: async (name) => {
    asked.push(name);
    return name === IMAGE ? { bytes: new Uint8Array([1, 2]).buffer, type: "image/webp" } : null;
  } } } });
  const ok = await GET(new Request(`http://localhost/api/interview/illustration?image=${IMAGE}`));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/webp");
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await GET(new Request("http://localhost/api/interview/illustration?image=nope"))).status, 404);
  assert.equal((await GET(new Request(`https://example.com/api/interview/illustration?image=${IMAGE}`))).status, 404);
  assert.deepEqual(asked, [IMAGE, "nope"]);
});

test("正文只在要求时显示注音，附件图带放大按钮", async () => {
  const { default: MarkdownDocument } = await loadAppModule("app/markdown-document.tsx");
  const html = (props) => renderToStaticMarkup(createElement(MarkdownDocument, { content: CHAPTER, onWikiLink() {}, reading: true, ...props }));
  assert.match(html({ ruby: true }), /在<strong><ruby lang="ja">検収<rt>けんしゅう<\/rt><\/ruby><\/strong>端末/);
  assert.match(html({}), /<strong>検収<\/strong>（けんしゅう）/);
  assert.match(html({}), new RegExp(`aria-label="放大 流程示意"[^]*?src="/api/interview/illustration\\?image=${IMAGE}"`));
});

test("首屏给出时间轴、现在办、先读路线、现在问与各主题；地址里的页面直接打开", async () => {
  // 模块只编译一次，换地址重新渲染；每次都重新编译会让这一条单独占十几秒。
  const location = { search: "", pathname: "/interview" };
  const { default: OnboardingSession } = await loadAppModule("app/onboarding-session.tsx", { globals: { window: { location } } });
  const render = (search) => {
    location.search = search;
    return renderToStaticMarkup(createElement(OnboardingSession, { doc: parseInterviewPrepDoc(note(BODY), []), today: "2026-12-10", onOpen() {}, onOpenWiki() {}, onOpenCard() {}, contextPicker: null, companyAction: null }));
  };
  const home = render("");
  for (const expected of ["现在办", "先读路线", "现在问", "业务", "技术证据", "还有 10 天", "已过 1 项"]) assert.ok(home.includes(expected), expected);
  // 待问、分册的版式各归各页（见各自的测试）；这里只看地址能把人带到那一页。
  assert.match(render("?onboarding=asks"), /class="onboarding-layout" data-page="asks"/);
  assert.match(render("?onboarding=sheet"), /打印这一页/);
  assert.match(render(`?onboarding=${encodeURIComponent("入职分册_02_技術")}`), /class="onboarding-layout" data-page="chapter"/);
  assert.match(render("?onboarding=gone"), /class="ob-home"/);
});

test("面试作战的轮次下拉只列会面，入职准备不在里面", async () => {
  const doc = (round, frontmatter) => parseInterviewPrepDoc({ ...note("# テスト\n"), path: `20_求職/Test/${round}.md`,
    frontmatter: { type: "interview-prep", prep_version: 2, company: "株式会社テスト", case_id: "test-case", round, ...frontmatter } }, []);
  const rounds = [doc("一次面接", { session_order: 1, date: "2026-12-01" }), doc("条件面談", { session_order: 2, prep_kind: "offer" }), doc("入社準備", { session_order: 3, prep_kind: "onboarding" })];
  const selectedSeries = { key: "test", company: "株式会社テスト", rounds };
  const props = { series: [selectedSeries], selectedSeries, today: "2026-12-10", onSelect() {}, onOpen() {}, onOpenWiki() {}, onOpenCard() {}, onOpenAsset() {}, contextPicker: null, companyAction: null, sources: [], openingSources: { job: [], company: [], other: [] } };
  for (const [file, shown] of [["app/interview-session-v2.tsx", rounds[0]], ["app/offer-session.tsx", rounds[1]]]) {
    const { default: Session } = await loadAppModule(file, { globals: { window: { location: { search: "", pathname: "/interview" } } } });
    const html = renderToStaticMarkup(createElement(Session, { ...props, doc: shown }));
    assert.deepEqual([...html.matchAll(/<option value="20_[^>]*>([^<]*)<\/option>/g)].map((match) => match[1]), ["一次面接 · 2026-12-01", "条件面談 · 未定"], file);
    assert.match(html, /株式会社テスト（2/, file);
  }
});

test("vault:check 接受完整的入职准备，拦住断掉的分册和缺失的图片", async () => {
  const vault = await mkdtemp(join(tmpdir(), "prep-onboarding-vault-"));
  try {
    const directory = join(vault, "20_求職", "Test");
    await mkdir(join(directory, "入职准备"), { recursive: true });
    const yaml = (frontmatter) => `---\n${Object.entries(frontmatter).map(([key, value]) => `${key}: ${typeof value === "string" && value.startsWith("[[") ? `"${value}"` : value}`).join("\n")}\n---\n`;
    const main = { ...note(BODY).frontmatter, session_order: 1 };
    await Promise.all([
      writeFile(join(directory, "Test_case.md"), yaml({ type: "job-case", case_id: "test-case", company: "株式会社テスト", status: "内定", status_updated: "2026-12-01", channel: "企業直投/ATS", origin: "manual" }) + "# Test case\n"),
      writeFile(join(directory, "入職準備.md"), yaml(main) + BODY),
      writeFile(join(directory, "入职准备", "入职分册_01_全体像.md"), yaml(chapterFrontmatter) + CHAPTER),
    ]);
    const check = () => spawnSync(process.execPath, ["scripts/vault-check.mjs"], { cwd: new URL("..", import.meta.url), env: { ...process.env, OBSIDIAN_VAULT_PATH: vault }, encoding: "utf8" });
    const broken = check();
    const output = broken.stdout + broken.stderr;
    assert.match(output, /分册目录指向的笔记不存在 \[\[20_求職\/Test\/入职准备\/入职分册_02_技術\]\]/);
    assert.match(output, /图片附件不存在/);
    assert.doesNotMatch(output, /format|interviewers|志望動機|回流/);
    await mkdir(join(vault, "20_求職", "_入职图"));
    await Promise.all([
      writeFile(join(vault, "20_求職", "_入职图", IMAGE), "x"),
      writeFile(join(directory, "入职准备", "入职分册_02_技術.md"), yaml({ ...chapterFrontmatter, title: "技术", chapter_order: 2 }) + CHAPTER),
    ]);
    const fixed = check();
    assert.doesNotMatch(fixed.stdout + fixed.stderr, /入职分册|入職準備\.md|图片附件/);
    // 示例代码和注释里的图片地址不会显示，不该要求文件存在。
    const unused = "![示例](../../_入职图/ffffffffffffffffffffffff.png)";
    await writeFile(join(directory, "入职准备", "入职分册_02_技術.md"), yaml({ ...chapterFrontmatter, title: "技术", chapter_order: 2 }) + `${CHAPTER}\n写法：\`${unused}\`\n\n\`\`\`\n${unused}\n\`\`\`\n\n<!-- ${unused} -->\n`);
    const examples = check();
    assert.doesNotMatch(examples.stdout + examples.stderr, /入职分册|图片附件/);
    await writeFile(join(directory, "入职准备", "入职分册_02_技術.md"), yaml({ ...chapterFrontmatter, material_kind: "other", title: "技术", chapter_order: 2 }) + CHAPTER);
    const mislabeled = check();
    assert.match(mislabeled.stdout + mislabeled.stderr, /入职分册_02_技術\]\] 的 frontmatter 要写 type: material/);
    await writeFile(join(directory, "入职准备", "入职分册_02_技術.md"), yaml({ ...chapterFrontmatter, title: "技术", chapter_order: 2, onboarding_of: "[[消えた準備]]" }) + CHAPTER);
    const detached = check();
    assert.match(detached.stdout + detached.stderr, /入职分册_02_技術\.md: related_to \(onboarding_of\) の参照先が無い \[\[消えた準備\]\]/);
  } finally {
    await rm(vault, { recursive: true, force: true });
  }
});

test("入职准备 skill 的两份模板填好占位后能过校验，并通过 .claude/skills 暴露", async () => {
  const read = (name) => readFile(new URL(`../.claude/skills/job-onboarding-prep/${name}`, import.meta.url), "utf8");
  const [skill, main, chapter] = await Promise.all([read("SKILL.md"), read("assets/入社準備_テンプレート.md"), read("assets/入职分册_テンプレート.md")]);
  assert.match(skill, /^name: job-onboarding-prep$/m);
  assert.match(main, /^prep_contract: onboarding-2026-12$/m);
  assert.deepEqual(issues(main.replaceAll("{{YYYY-MM-DD}}", "2026-12-20").replace(/\{\{[^}]*\}\}/g, "テスト")), []);
  const filled = chapter.replaceAll("{{24位哈希}}", IMAGE.split(".")[0]).replaceAll("{{https 直链}}", "https://example.com/").replace(/\{\{[^}]*\}\}/g, "テスト");
  assert.deepEqual(onboardingChapterIssues(chapterFrontmatter, filled), []);
});

test("入职准备有自己的一级菜单：名单只列入职准备，新改的在前", async () => {
  const item = NAVIGATION.find((entry) => entry.id === "onboarding");
  assert.deepEqual(item.views, ["onboarding"]);
  assert.equal(appViewFromPathname(appViewHref(item.target)), "onboarding");
  assert.equal(getNavigation("ja").find((entry) => entry.id === "onboarding").label, "入社準備");
  assert.ok(getPageCommands("zh-CN").some((command) => command.view === "onboarding" && command.label === "入职" && command.keywords.includes("入社準備")));

  const older = { ...note(BODY), stat: { ctime: 1, mtime: 1, size: 1 } };
  const newer = { ...note(BODY, { company: "株式会社サンプル", session_id: "sample-s04", case: "[[Sample_case]]" }, "20_求職/Sample/入職準備.md"), stat: { ctime: 1, mtime: 9, size: 1 } };
  const meeting = note("# 一次面接\n\n## 纵览与建议\n\n- 准备。\n", { prep_kind: undefined, prep_contract: undefined, round: "一次面接", session_id: "test-s01", session_order: 1, date: "2026-11-01" }, "20_求職/Test/一次面接.md");
  const records = buildInterviewReadModelRecords([older, meeting, newer], { today: "2026-12-10" });
  const index = new Map(records.map((record) => [`${record.kind}\u0000${record.key}`, record.value]));
  const model = { async readRecord(version, kind, key) { return version === "r1" ? index.get(`${kind}\u0000${key}`) ?? null : null; } };
  const page = await interviewQuery(model, "r1", new URL("http://localhost/api/interview/onboarding"));
  assert.equal(page.revision, "r1");
  assert.deepEqual(page.items.map((entry) => [entry.path, entry.company, entry.round]), [
    [newer.path, "株式会社サンプル", "入社準備"], [older.path, "株式会社テスト", "入社準備"],
  ]);
  assert.deepEqual(Object.keys(page.items[0]).sort(), ["company", "mtime", "path", "round", "title"]);
});

test("一级页先显示读取中；面试作战的旧链接落到入职准备时只给指路卡", async () => {
  const window = { location: { search: "", pathname: "/onboarding" } };
  const { default: OnboardingView } = await loadAppModule("app/onboarding-view.tsx", { globals: { window } });
  const loading = renderToStaticMarkup(createElement(OnboardingView, { today: "2026-12-10", onOpenSource() {}, onOpenWiki() {} }));
  assert.match(loading, /role="status"[^>]*>正在读取入职准备…/);
  const { OnboardingMoved } = await loadAppModule("app/onboarding-session.tsx", { globals: { window } });
  const moved = renderToStaticMarkup(createElement(OnboardingMoved, { doc: parseInterviewPrepDoc(note(BODY), []), contextPicker: createElement("select", { "aria-label": "公司" }), onOpen() {} }));
  assert.match(moved, /<h1>株式会社テスト<\/h1>/);
  assert.match(moved, /aria-label="公司"/);
  assert.match(moved, /入职准备已单独放进左栏「入职」。<button type="button">在「入职」里打开/);
  assert.doesNotMatch(moved, /onboarding-tabs|现在办/);
});

test("面试作战的旧链接停在入职准备：只给指路卡，轮次下拉留不可选占位，唯一一场会面也能选", async () => {
  const onboarding = note(BODY);
  const meeting = note("# 条件面談\n\n## 纵览与建议\n\n- 准备。\n", { prep_kind: undefined, prep_contract: undefined, round: "最終面接", session_id: "test-s02", session_order: 2, date: "2026-11-20" }, "20_求職/Test/最終面接.md");
  const summary = (item, extra) => ({ kind: "interview-source", path: item.path, title: item.path, type: "interview-prep", company: "株式会社テスト", date: item.frontmatter.date ?? "",
    round: item.frontmatter.round, mtime: 1, contextPath: null, pickerId: "series:test", sessionStatus: "", sessionOrder: item.frontmatter.session_order, ...extra });
  const catalog = { kind: "interview-catalog", today: "2026-12-10", revision: "r1", pickerGroups: [], reviews: [], comparisons: [], defaults: {}, libraryPaths: [], practicePaths: [],
    compareDefaults: [], comparePresets: { upcoming: [], recent: [], openwork: [], jobtalk: [] },
    preps: [summary(meeting), summary(onboarding, { prepKind: "onboarding" })] };
  const { default: InterviewSession } = await loadAppModule("app/interview-session.tsx", { globals: { window: { location: { search: "", pathname: "/interview" } } } });
  const opened = [];
  const props = { notes: [meeting, onboarding], today: "2026-12-10", initialPath: onboarding.path, catalog, onOpen() {}, onOpenWiki() {}, onOpenCard() {}, onOpenAsset() {} };
  const moved = renderToStaticMarkup(createElement(InterviewSession, { ...props, onOpenOnboarding: (path) => opened.push(path) }));
  assert.match(moved, /入职准备已单独放进左栏「入职」/);
  assert.doesNotMatch(moved, /onboarding-tabs/);
  const options = [...moved.matchAll(/<option([^>]*)>([^<]*)<\/option>/g)].map((match) => [match[2], /disabled/.test(match[1]), /selected/.test(match[1])]);
  assert.deepEqual(options, [["入社準備", true, true], ["2026-11-20 · 最終面接", false, false]]);
  // 没接到一级页的调用方（旧版外壳、测试）仍然看到完整的入职准备。
  assert.match(renderToStaticMarkup(createElement(InterviewSession, props)), /onboarding-tabs/);
});

test("一级页不接回答卡浮层：回答库引用按普通双链打开那一节", async () => {
  const { default: OnboardingSession } = await loadAppModule("app/onboarding-session.tsx", { globals: { window: { location: { search: "", pathname: "/onboarding" } } } });
  // 总览的「现在办」展开后是原句，里面的回答库引用照常渲染。
  const doc = parseInterviewPrepDoc(note(BODY.replace("- 办一件事。", "- 办一件事：先看 [[面接標準回答集#p27 自己紹介]]。")), []);
  const render = (extra) => renderToStaticMarkup(createElement(OnboardingSession, { doc, today: "2026-12-10", onOpen() {}, onOpenWiki() {}, contextPicker: null, companyAction: null, ...extra }));
  assert.match(render({ onOpenCard() {} }), /class="prep-doc-ref card"/, "面试作战里仍是卡片");
  const plain = render({});
  assert.doesNotMatch(plain, /prep-doc-ref card/);
  assert.match(plain, /class="prep-doc-ref"[^>]*>p27 自己紹介|面接標準回答集/);
});

test("一级页选哪一份：默认那份写进地址；地址里那份不见了，名单最新才换，旧快照时先等", async () => {
  const { onboardingChoice } = await loadAppModule("app/onboarding-view.tsx", { globals: { window: { location: { search: "", pathname: "/onboarding" } } } });
  const a = { path: "A.md" }, b = { path: "B.md" };
  assert.deepEqual(onboardingChoice([a, b], "", true), { item: a, waiting: false, pin: "A.md", dropPage: false });
  assert.deepEqual(onboardingChoice([b, a], "A.md", true), { item: a, waiting: false, pin: null, dropPage: false }, "刷新后排序变了也留在原来那份");
  assert.deepEqual(onboardingChoice([a, b], "C.md", true), { item: a, waiting: false, pin: "A.md", dropPage: true }, "真没了才换，并丢掉分册地址");
  assert.deepEqual(onboardingChoice([a, b], "C.md", false), { item: null, waiting: true, pin: null, dropPage: false }, "旧快照里还没有新写的那份，先等");
  assert.deepEqual(onboardingChoice([], "", false), { item: null, waiting: false, pin: null, dropPage: false });
  assert.deepEqual(onboardingChoice([a], "", false), { item: a, waiting: false, pin: "A.md", dropPage: false }, "没指名时旧快照也能先开排第一的");
});

test("总览用的视图：分册编号与短名、现在办的标题、现在读的路线、待问挂到分册", () => {
  const body = BODY
    .replace("- 办一件事。", [
      "1. **答复内定**，期限 12 月 23 日：[[テスト_内定|内定答复]]。",
      "2. 承诺之后**検収**（けんしゅう）材料，以公司通知为准。",
      "3. 装好 PHP 和 Composer，跑通空项目。",
    ].join("\n"))
    .replace("1. [[入职分册_01_全体像|先读全体像]]", [
      "1. [[入职分册_02_技術|技术证据]]：先知道用什么写的。",
      "2. [[面接標準回答集#自己紹介]]：不是分册，不进路线。",
      "3. 再读 [[20_求職/Test/入职准备/入职分册_01_全体像|全体像]]：有一张全图，细节见[[入职分册_02_技術|第 2 册]]。",
      "4. [[入职分册_02_技術|技术证据]]：重复的只排一次。",
    ].join("\n"))
    .replace("[[20_求職/Test/入职准备/入职分册_01_全体像\\|全体像]]", "[[20_求職/Test/入职准备/入职分册_01_全体像\\|全体像：一条稿件的旅程]]")
    .replace("| 评价时点 | 官网没写 |", "| 评价时点 | 见 [[入职分册_02_技術\\|第 2 册]] 和 [[入职分册_01_全体像\\|第 1 册]]、[[入职分册_02_技術\\|第 2 册]] |")
    .replace("| 座位 | | 窗边 |", "| 座位 | [[入职分册_01_全体像\\|第 1 册]]、[[别的笔记]] | 窗边 |");
  const view = prepOnboardingView(parseInterviewPrepDoc(note(body), []));
  assert.deepEqual(view.broken, []);
  assert.deepEqual(view.chapterGroups.flatMap((group) => group.chapters.map((chapter) => [chapter.id, chapter.number, chapter.short, chapter.subtitle])), [
    ["入职分册_01_全体像", 1, "全体像", "一条稿件的旅程"],
    ["入职分册_02_技術", 2, "技术证据", ""],
  ]);
  // 加粗后紧跟读音的是注音底字，不当标题；没有加粗时取第一个全角标点之前。
  assert.deepEqual(view.todoItems.map((item) => item.title), ["答复内定", "承诺之后検収", "装好 PHP 和 Composer"]);
  assert.equal(view.todoItems[0].blocks[0].kind, "paragraph");
  assert.equal(view.todoItems[0].inline, view.todoItems[0].blocks[0].inline);
  assert.equal(todoTitle([{ kind: "text", text: "没有标点的一句" }]), "没有标点的一句");
  assert.deepEqual(view.readingRoute, [
    { chapterId: "入职分册_02_技術", reason: "先知道用什么写的。" },
    { chapterId: "入职分册_01_全体像", reason: "有一张全图，细节见第 2 册。" },
  ]);
  assert.deepEqual(view.asks.map((ask) => [ask.id, ask.chapters]), [["Q03", []], ["Q02", ["入职分册_01_全体像"]], ["Q01", ["入职分册_02_技術", "入职分册_01_全体像"]]]);
  assert.deepEqual(Object.entries(view.asksByChapter).map(([id, asks]) => [id, asks.map((ask) => ask.id)]), [
    ["入职分册_01_全体像", ["Q02", "Q01"]], ["入职分册_02_技術", ["Q01"]],
  ]);
  assert.deepEqual(askChapterTally(view), [{ chapterId: "入职分册_01_全体像", count: 2 }, { chapterId: "入职分册_02_技術", count: 1 }]);
  // 「现在问」按场合先后取第一个还有没问的：入社前的 Q03。
  assert.deepEqual(currentAskGroup(view.asks).asks.map((ask) => ask.id), ["Q03"]);
  assert.equal(currentAskGroup(view.asks).when, "入社前");
  assert.equal(currentAskGroup(view.asks.filter((ask) => ask.id === "Q02")), null, "全部问完时没有这一块");
  // 下一册按组顺序走，跨组时标出来。
  assert.deepEqual(adjacentOnboardingChapter(view, "入职分册_01_全体像", 1), { chapter: view.chapterGroups[1].chapters[0], crossesGroup: true });
  assert.equal(adjacentOnboardingChapter(view, "入职分册_02_技術", 1), null);
  assert.equal(adjacentOnboardingChapter(view, "不存在", 1), null);
  // 时间轴：已过的收成一个数，往后的带离今天和离上一个的天数。
  const track = milestoneTrack(view.milestones, "2026-12-10");
  assert.deepEqual(track.past.map((item) => item.date), ["2026-12-01"]);
  assert.deepEqual(track.upcoming.map((item) => [item.milestone.date, item.days, item.gap]), [["2026-12-20", 10, 10]]);
  const later = milestoneTrack([...view.milestones, { date: "2027-01-05", title: [], note: [] }], "2026-12-20");
  assert.deepEqual(later.upcoming.map((item) => [item.days, item.gap]), [[0, 0], [16, 16]]);
});
