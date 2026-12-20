import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseInterviewPrepDoc, getPrepV2Section } from "../lib/interview-prep-doc.ts";
import { prepV2StageSections } from "../lib/interview-prep-v2.ts";
import { prepOfferView } from "../lib/interview-prep-offer.ts";
import { findDirectoryEntries } from "../lib/offer-directory.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";
import { interviewPrepKind, interviewPrepStructureIssues, PREP_OFFER_SECTIONS, PREP_OFFER_VOCAB_MIN_ROWS } from "../lib/interview-prep-validation.mjs";

// 词表要凑够最低条数；前两条是台词里出现的词，用来测「台词里用到」的标记。
const VOCAB_ROWS = [
  "| 内訳 | うちわけ | 明细 | 内訳を教えてください。 | 給与・待遇 |",
  "| 〜ていただけますでしょうか |  | 能否请您 | 教えていただけますでしょうか。 | 文法・敬語 |",
  ...Array.from({ length: PREP_OFFER_VOCAB_MIN_ROWS - 2 }, (_, index) => `| 語${index} | ご | 词${index} |  | 働き方 |`),
].join("\n");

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

## 调查与对比

这份条件在公司内偏低，在市场上居中。

### 年収の比較

| 対象 | 下限 | 上限 | 種別 | 出处 |
|---|---|---|---|---|
| 開発エンジニア | 400 | 450 | 本件 | [求人票](https://example.com/jobs/1) |
| リーダー職 | 520 | 600 | 同社 | [求人票](https://example.com/jobs/2) |
| 同職種の平均 | 480 | 480 | 市場 | 公的統計 |

单位万日元。

### 賃金の構成

| 構成 | 金額 | 状態 | 备注 |
|---|---|---|---|
| 月給×12 | 360〜444 | 判明 | 求人票 |
| 賞与 | | 不明 | 公司没说 |

### 一般的な会社との比較

| 項目 | この会社 | 一般 | 判定 | 根拠 |
|---|---|---|---|---|
| 年間休日 | 125 日 | 112 日 | 良い | 公的統計 |
| 副業 | 未记载 | 约半数容認 | 不明 | 调查 |

### 確認すること

| 確認事項 | 相手 | 理由 |
|---|---|---|
| 賞与の実績 | 会社 | 公开资料没有 |
| 是否打算做副业 | 本人 | 决定要不要问就业规则 |

### 其他发现

合并后制度尚未公布。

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

## 单词与表达

这场用得到的词。

| 語句 | 読み | 意味 | 例文 | 分類 |
|---|---|---|---|---|
${VOCAB_ROWS}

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

const DIRECTORY = `### 人物与配属

![組織図](https://example.com/chart.webp)

【あなた】どの部署でしょうか。

#### 面试官

名单来自通知。

| 分组 | 名称 | 读音 | 职能 | 说明 | 现场 | 图片 | 出处 |
|---|---|---|---|---|---|---|---|
| 首轮 | 例野 | [れいの](../_面接音声/0123456789abcdef01234567.mp3) | 業務部 | 面谈联络 | 例野様 | | [通知](https://example.com/mail) |

仅供参考。

#### 役员

| 分组 | 名称 | 读音 | 职能 | 说明 | 现场 | 图片 | 出处 |
|---|---|---|---|---|---|---|---|
| 董事 | 例山 | れいやま | 取締役 | DX | | ![公式](https://example.com/p.webp) | [公式](https://example.com/) |

`;
const directoryView = content => prepOfferView(parseInterviewPrepDoc(note(OFFER_BODY.replace("### 前回", content + "### 前回")), []));

test("人物与配属按表头读取，图、发音与证据各自跟随本行，支持跨页假名检索", () => {
  const view = directoryView(DIRECTORY);
  const { chart, prompts, pages } = view.directory;
  assert.equal(chart.url, "https://example.com/chart.webp");
  assert.equal(prompts[0].kind, "say");
  assert.equal(pages[0].intro.length, 1);
  assert.equal(pages[0].notes.length, 1);
  assert.equal(pages[0].entries[0].image, null);
  assert.equal(pages[0].entries[0].clip, "0123456789abcdef01234567");
  assert.equal(pages[0].entries[0].sources[0].href, "https://example.com/mail");
  assert.equal(pages[1].entries[0].image.url, "https://example.com/p.webp");
  assert.equal(findDirectoryEntries(pages, "ﾚｲ").length, 2);
  assert.equal(findDirectoryEntries(pages, "レイノ 首轮")[0].entries[0].name, "例野");
  assert.equal(findDirectoryEntries(pages, "ｄｘ")[0].entries[0].name, "例山");
  assert.deepEqual(findDirectoryEntries(pages, "无结果"), []);
  assert.deepEqual(view.background, directoryView("").background);
  assert.deepEqual(view.termGroups, directoryView("").termGroups);
});

test("读音仅按固定附件目录的编号读取，发布快照和远程页面不取本机音频", async () => {
  const clip = "0123456789abcdef01234567";
  const seen = [];
  const env = { OBSIDIAN_DATA_SOURCE: "live", OBSIDIAN_API_KEY: "test" };
  const reader = await loadAppModule("lib/server/obsidian.ts", {
    stubs: { "cloudflare:workers": { env: {} }, "./codex-bridge.ts": {} },
    globals: { process: { env }, fetch: async url => {
      seen.push(decodeURIComponent(new URL(url).pathname));
      return new Response("audio");
    } },
  });
  const { GET } = await loadAppModule("app/api/interview/pronunciation/route.ts", { stubs: { "@/lib/server/obsidian": reader } });
  const request = new Request("http://localhost/api/interview/pronunciation?clip=" + clip);
  const result = await GET(request);
  assert.equal(result.headers.get("Content-Type"), "audio/mpeg");
  assert.equal(await result.text(), "audio");
  assert.equal((await GET(new Request("https://example.com/api/interview/pronunciation?clip=" + clip))).status, 404);
  assert.equal(await reader.readInterviewAudio("wrong"), null);
  env.OBSIDIAN_DATA_SOURCE = "published";
  assert.equal((await GET(request)).status, 404);
  assert.deepEqual(seen, ["/vault/20_求職/_面接音声/" + clip + ".mp3"]);
});

test("旧稿和缺列表头保留原文，非 HTTPS 图片不自动加载", () => {
  assert.equal(directoryView("").directory, null);
  const invalid = directoryView(DIRECTORY.replace("名称", "其他"));
  assert.equal(invalid.directory, null);
  assert.ok(invalid.background.some(block => block.kind === "table"));
  assert.equal(directoryView(DIRECTORY.replace("https://example.com/p.webp", "http://example.com/p.webp")).directory.pages[1].entries[0].image, null);
});

test("prep_kind：省略与 interview 是普通面试稿，offer 另成一类，其他值不认", () => {
  assert.equal(interviewPrepKind(undefined), "interview");
  assert.equal(interviewPrepKind("interview"), "interview");
  assert.equal(interviewPrepKind("offer"), "offer");
  assert.equal(interviewPrepKind("onboarding"), "onboarding");
  assert.equal(interviewPrepKind("negotiation"), null);
});

test("offer 稿按自己的八章检查，不要求志望動機与逆質問", () => {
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

test("调查与对比：固定表的表头和取值是契约，写错逐项报出", () => {
  const withoutCompare = OFFER_BODY.replace(/### 一般的な会社との比較\n[\s\S]*?(?=### 確認すること)/, "");
  assert.ok(issues(withoutCompare).some((issue) => issue.includes("### 一般的な会社との比較")));
  // 賃金の構成查不到时可以不写；写了就按同一套取值检查。
  assert.deepEqual(issues(OFFER_BODY.replace(/### 賃金の構成\n[\s\S]*?(?=### 一般的な会社との比較)/, "")), []);
  assert.ok(issues(OFFER_BODY.replace("| 良い |", "| 良 |")).some((issue) => issue.includes("取值「良」")));
  assert.ok(issues(OFFER_BODY.replace("| 400 | 450 | 本件 |", "| 400万 | 450 | 本件 |")).some((issue) => issue.includes("下限要写成纯数字")));
  assert.ok(issues(OFFER_BODY.replace("| 確認事項 | 相手 | 理由 |", "| 確認事項 | 誰に | 理由 |")).some((issue) => issue.includes("表头缺少")));
  assert.ok(issues(OFFER_BODY.replace(/## 调查与对比\n[\s\S]*?(?=## 条件確認)/, "")).some((issue) => issue.includes("## 调查与对比")));
});

test("offer 页面的数据：调查四张表归类，目标与待定事项提到最前，条件逐项带状态", () => {
  const body = OFFER_BODY.replace("### 前回から今回への回流", "### 当天要带走的三样东西\n\n1. 条件全貌。\n2. 书面。\n\n### 面谈前你要定的事\n\n- 答复期限。\n\n### 前回から今回への回流");
  const view = prepOfferView(parseInterviewPrepDoc(note(body), []));
  assert.deepEqual(view.research.pay.map((row) => [row.min, row.max, row.kind]), [[400, 450, "本件"], [520, 600, "同社"], [480, 480, "市場"]]);
  assert.deepEqual(view.research.parts.map((part) => [part.amount, part.state]), [[360, "判明"], [null, "不明"]]);
  assert.deepEqual(view.research.compare.map((row) => row.verdict), ["良い", "不明"]);
  assert.deepEqual(view.research.confirm.map((row) => row.who), ["会社", "本人"]);
  assert.deepEqual(view.research.others.map((item) => item.title), ["其他发现"]);
  assert.equal(view.research.intro.length, 1);
  assert.equal(view.goals.length, 2);
  assert.equal(view.decisions.length, 1);
  // 基本情報在页头显示，回流留在背景里；目标和待定事项不重复出现。
  assert.ok(view.background.some((block) => block.kind === "heading"));
  assert.ok(!view.background.some((block) => block.kind === "table"));
  const terms = view.termGroups.flatMap((group) => group.terms);
  assert.equal(terms.length, 8);
  assert.equal(terms.filter((term) => term.pending).length, 6);
  assert.deepEqual(view.lines.map((line) => line.id), ["discipline", "opening", "defer", "closing"]);
});

test("单词与表达：分类是固定菜单，条数够了才成页，台词里出现的词单独标出", () => {
  assert.ok(issues(OFFER_BODY.replace("| 働き方 |", "| 仕事 |")).some((issue) => issue.includes("分類「仕事」")));
  assert.ok(issues(OFFER_BODY.replace("| 語0 | ご | 词0 |  | 働き方 |\n", "")).some((issue) => issue.includes(`至少要 ${PREP_OFFER_VOCAB_MIN_ROWS} 条`)));
  assert.ok(issues(OFFER_BODY.replace("| 語句 | 読み | 意味 | 例文 | 分類 |", "| 語句 | 意味 | 例文 | 分類 |")).some((issue) => issue.includes("表头缺少：読み")));
  const view = prepOfferView(parseInterviewPrepDoc(note(OFFER_BODY), []));
  // 菜单按契约顺序排，空分类不出现。
  assert.deepEqual(view.vocabulary.categories.map((item) => item.name), ["給与・待遇", "働き方", "文法・敬語"]);
  const words = view.vocabulary.categories.flatMap((item) => item.words);
  assert.equal(words.length, PREP_OFFER_VOCAB_MIN_ROWS);
  // 「〜」是占位，去掉后再去台词里找；其余的词台词里没有。
  assert.deepEqual(words.filter((word) => word.inLines).map((word) => word.term), ["内訳", "〜ていただけますでしょうか"]);
  assert.equal(view.vocabulary.intro.length, 1);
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

test("出发前速看保留假名、提示、追问及旁注，和人物页、临场卡各自独立", () => {
  const before = directoryView(DIRECTORY);
  const view = directoryView(`### 出发前速看

优先问前两句。

#### 团队

【あなた】配属（はいぞく）はいつ決まりますか。
▷听时间。
▶还没定时。
【あなた】どなたに伺えばよいでしょうか。

#### 条件

【あなた】内訳を伺えますか。
【あなた】いつ頃でしょうか。

#### 例子

被问到时再说。
【あなた】例えば、作業の効率化です。

` + DIRECTORY);
  assert.equal(before.review, null);
  assert.deepEqual(view.review.prompts.map(p => p.title), ["团队", "条件"]);
  const [team, terms] = view.review.prompts;
  assert.equal(team.line[0].reading, "はいぞく");
  assert.equal(team.hint[0].text, "听时间。");
  assert.deepEqual(team.follow.map(block => block.kind), ["note", "say"]);
  assert.deepEqual(terms.hint, []);
  assert.equal(terms.follow[0].kind, "say");
  assert.equal(view.review.intro.length, 1);
  assert.deepEqual(view.review.notes[0].blocks.map(b => b.kind), ["paragraph", "say"]);
  for (const key of ["directory", "background", "lines", "questions", "termGroups"]) assert.deepEqual(view[key], before[key]);
});

test("速看只有草稿或对方的提问时，保留在资料中", () => {
  const view = directoryView("### 出发前速看\n\n#### 备忘\n\n【面接官】ご質問はありますか。\n\n");
  assert.equal(view.review, null);
  assert.ok(view.background.some(block => block.kind === "say" && block.speaker === "interviewer"));
});
