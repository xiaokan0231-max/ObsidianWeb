import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseInterviewPrepDoc, getPrepV2Section } from "../lib/interview-prep-doc.ts";
import { prepV2StageSections } from "../lib/interview-prep-v2.ts";
import { interviewPrepKind, interviewPrepStructureIssues, PREP_OFFER_SECTIONS } from "../lib/interview-prep-validation.mjs";

const OFFER_BODY = `# 株式会社テスト オファー面談準備

## 纵览与建议

### 基本情報

| 项目 | 内容 |
|---|---|
| 岗位 | 開発エンジニア |
| 日時 | 2026 年 12 月 1 日（火）17:00–18:00 JST |
| 場所 | 本社 |

### 前回から今回への回流

- 已确认事实。

## 条件確認

### 年収と賃金の内訳

| 項目 | 已知（出处） | 当天要确认 | 記録 |
|---|---|---|---|
| 年収総額 | 求人票 400〜450 万 | 月給と基本給の内訳 | |
| 賞与 | 未提示 | 年何回 | |
| 残業 | 未提示 | 固定残業代の有無 | |
| 勤務地 | 本社 | 配属先 | |
| 試用期間 | 未提示 | 条件 | |
| 入社日 | 未提示 | 在留資格の手続き | |
| 書面 | 未提示 | 労働条件通知書の交付日 | |
| 回答期限 | 未提示 | いつまで | |

【あなた】年収の内訳を教えていただけますでしょうか。

## 交渉と回答

### 怎么开口

说明。

【あなた】一点ご相談させていただきたいことがございます。

## 入社前に聞くこと

### 配属と最初の仕事

【あなた】最初の三か月はどのような仕事から始めますか。

问这个是为了判断有没有人带。

## 研究资料

### [求人票](https://example.com/jobs/1)

读到了什么。

## 临场备用

### 本場の規律

- 今天不承诺入职。

### 冒頭の一言

【あなた】内定のご連絡をいただき、ありがとうございます。

### 回答を保留する一言

【あなた】書面で確認したうえで、期限までにお返事いたします。

### 締めの一言

【あなた】本日はありがとうございました。

#### 当日お礼メッセージ

【あなた】本日はお時間をいただき、ありがとうございました。

### 面談後にやること

- 书面到手后逐项对照。
`;

const note = (content, frontmatter = {}) => ({
  path: "test-offer.md", tags: [], stat: { ctime: 0, mtime: 0, size: 0 },
  frontmatter: { type: "interview-prep", prep_version: 2, prep_kind: "offer", company: "株式会社テスト", date: "2026-12-01", ...frontmatter },
  content,
});
const issues = (content, options = {}) => interviewPrepStructureIssues(content, 2, { kind: "offer", contract: "offer-2026-12", ...options });

test("prep_kind：省略与 interview 是普通面试稿，offer 另成一类，其他值不认", () => {
  assert.equal(interviewPrepKind(undefined), "interview");
  assert.equal(interviewPrepKind("interview"), "interview");
  assert.equal(interviewPrepKind("offer"), "offer");
  assert.equal(interviewPrepKind("negotiation"), null);
});

test("offer 稿按自己的六章检查，不要求志望動機与逆質問", () => {
  assert.deepEqual(issues(OFFER_BODY), []);
  // 同一篇稿当成普通面试稿查，会因为缺志望動機等章节而报错：两套契约不能混用。
  assert.ok(interviewPrepStructureIssues(OFFER_BODY, 2, { contract: "2026-11" }).some((issue) => issue.includes("志望動機")));
});

test("offer 稿混进面试章节、缺条件项目、缺固定块时逐项报出", () => {
  const withMotivation = OFFER_BODY.replace("## 研究资料", "## 志望動機\n\n正文。\n\n## 研究资料");
  assert.ok(issues(withMotivation).some((issue) => issue.includes("不支持额外的 H2「志望動機」")));
  const withoutBonus = OFFER_BODY.replace("| 賞与 | 未提示 | 年何回 | |\n", "");
  assert.ok(issues(withoutBonus).some((issue) => issue.includes("条件確認缺少「賞与」")));
  const withoutDefer = OFFER_BODY.replace(/### 回答を保留する一言\n\n【あなた】[^\n]+\n\n/, "");
  assert.ok(issues(withoutDefer).some((issue) => issue.includes("回答を保留する一言")));
  assert.ok(issues(OFFER_BODY, { contract: "2026-11" }).some((issue) => issue.includes("prep_contract")));
});

test("书面确认前，台词里不能出现当场承诺入职的说法", () => {
  const accepting = OFFER_BODY.replace("【あなた】本日はありがとうございました。", "【あなた】ぜひ入社を承諾いたします。");
  assert.ok(issues(accepting).some((issue) => issue.includes("当场承诺入职")));
});

test("offer 稿解析出自己的章节，临场卡按面谈流程排并带上条件表", () => {
  const doc = parseInterviewPrepDoc(note(OFFER_BODY), []);
  assert.equal(doc.prepKind, "offer");
  for (const spec of PREP_OFFER_SECTIONS) assert.ok(getPrepV2Section(doc.sections, spec.id), spec.id);
  assert.equal(getPrepV2Section(doc.sections, "motivation"), null);
  const stage = prepV2StageSections(doc);
  assert.deepEqual(stage.map((item) => item.title), [
    "本場の規律", "冒頭の一言", "条件確認", "交渉と回答", "入社前に聞くこと", "回答を保留する一言", "締めの一言", "临场备用",
  ]);
  // 条件表要整张上卡：当天照着逐项问、逐项记。
  assert.ok(stage.find((item) => item.title === "条件確認").blocks.some((block) => block.kind === "table"));
  // 当日お礼跟在締め后面，说明文字不上卡。
  assert.ok(stage.find((item) => item.title === "締めの一言").blocks.some((block) => block.kind === "heading"));
  assert.ok(!stage.find((item) => item.title === "入社前に聞くこと").blocks.some((block) => block.kind === "paragraph"));
});

test("没有 prep_kind 的稿仍是普通面试稿", () => {
  const doc = parseInterviewPrepDoc(note(OFFER_BODY, { prep_kind: undefined }), []);
  assert.equal(doc.prepKind, "interview");
});

test("offer skill 的模板章节与校验器一致，并通过 .claude/skills 暴露", async () => {
  const template = await readFile(new URL("../.agents/skills/job-offer-meeting-prep/assets/オファー面談準備_テンプレート.md", import.meta.url), "utf8");
  for (const spec of PREP_OFFER_SECTIONS) assert.ok(template.includes(`\n## ${spec.title}\n`), spec.title);
  assert.match(template, /^prep_kind: offer$/m);
  assert.match(template, /^prep_contract: offer-2026-12$/m);
  const skill = await readFile(new URL("../.claude/skills/job-offer-meeting-prep/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /^name: job-offer-meeting-prep$/m);
});
