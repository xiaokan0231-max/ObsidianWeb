// 面接準備に「その会社でしか成立しない志望動機」が実際に書かれているかを検査する。
// §1 の一行や共通カード p11 だけでは、面接でそのまま話せる回答にならないため別に確認する。

import { HEADING_RE, stripComments, stripFrontmatter } from "./interview-prep-embed.mjs";
import { hubSlot, onboardingVizIssues, scanVizSources, vizCell } from "./onboarding-viz-spec.ts";
import { ONBOARDING_IMAGE_RE, RUBY_SOURCE } from "./reading-marks.mjs";

// 新稿按语义章节分派；未声明版本的历史稿保留原来的编号契约。
/** @type {readonly { id: "overview" | "motivation" | "anticipated" | "questions" | "resources" | "backup", title: string, navLabel: string, optional?: true, aliases?: readonly string[] }[]} */
export const PREP_V2_SECTIONS = [
  { id: "overview", title: "纵览与建议", navLabel: "纵览" },
  { id: "motivation", title: "志望動機", navLabel: "志望動機" },
  { id: "anticipated", title: "想定问题集", navLabel: "想定问题集", optional: true, aliases: ["想定質問集"] },
  { id: "questions", title: "逆質問", navLabel: "逆質問" },
  { id: "resources", title: "研究资料", navLabel: "资料" },
  { id: "backup", title: "临场备用", navLabel: "临场备用" },
];

/**
 * 内定后的 offer 面谈（オファー面談／条件面談）不是选考：对方说明条件，本人确认、交涉、决定何时答复。
 * 志望動機与逆質問在这里没有意义，所以 `prep_kind: offer` 的稿换一套章节：
 * 调查与对比（先查清给多少、怎么构成、比一般公司如何）、条件確認（逐项核对并当场记下）、
 * 交渉と回答（谈什么、怎么谈、何时答复）、入社前に聞くこと（入职者视角的问题）、
 * 单词与表达（这场要用到的词、词组和句型，本人会说短句但缺词汇）。
 * 纵览、研究资料、临场备用沿用同名章节，临场卡的骨架不用另写一份。
 * @type {readonly { id: "overview" | "research" | "terms" | "negotiation" | "onboarding" | "vocabulary" | "resources" | "backup", title: string, navLabel: string }[]}
 */
export const PREP_OFFER_SECTIONS = [
  { id: "overview", title: "纵览与建议", navLabel: "纵览" },
  { id: "research", title: "调查与对比", navLabel: "调查" },
  { id: "terms", title: "条件確認", navLabel: "条件確認" },
  { id: "negotiation", title: "交渉と回答", navLabel: "交渉と回答" },
  { id: "onboarding", title: "入社前に聞くこと", navLabel: "入社前の質問" },
  { id: "vocabulary", title: "单词与表达", navLabel: "单词" },
  { id: "resources", title: "研究资料", navLabel: "资料" },
  { id: "backup", title: "临场备用", navLabel: "临场备用" },
];
export const PREP_OFFER_KIND = "offer";
export const PREP_OFFER_CONTRACTS = ["offer-2026-12"];
/**
 * 调查与对比里的固定表。先查清这家公司给多少、怎么构成、比一般公司好在哪差在哪，
 * 再从结果里分出「问公司」和「问本人」的事项；页面按这几张表画图，所以列名和取值是契约。
 * columns 按表头匹配；values 是该列允许的取值，写别的页面就归不了类。
 */
export const PREP_OFFER_RESEARCH_BLOCKS = [
  { id: "pay", title: "年収の比較", required: true,
    columns: { label: /対象/, min: /下限/, max: /上限/, kind: /種別/ },
    enumColumn: "kind", values: ["本件", "同社", "前身", "グループ", "市場"], numeric: ["min", "max"] },
  { id: "composition", title: "賃金の構成", required: false,
    columns: { label: /構成/, amount: /金額/, state: /状態/ },
    enumColumn: "state", values: ["判明", "推定", "不明"], numeric: [] },
  { id: "compare", title: "一般的な会社との比較", required: true,
    columns: { label: /項目/, company: /この会社/, typical: /一般/, verdict: /判定/ },
    enumColumn: "verdict", values: ["良い", "普通", "注意", "不明"], numeric: [] },
  { id: "confirm", title: "確認すること", required: true,
    columns: { label: /確認事項/, who: /相手/ },
    enumColumn: "who", values: ["会社", "本人"], numeric: [] },
];
/**
 * 单词与表达的词表。分类是页面的二级菜单，按这个顺序排；写别的分类页面就归不了类。
 * 读音单独一列而不是写成注音：背单词时要能遮住、能对照。
 */
export const PREP_OFFER_VOCAB_CATEGORIES = ["給与・待遇", "契約・書面", "働き方", "評価・キャリア", "在留・手続き", "仕事・AI", "面談の言い回し", "文法・敬語"];
export const PREP_OFFER_VOCAB_COLUMNS = { term: /語句/, reading: /読み/, meaning: /意味/, example: /例文/, category: /分類/ };
/** 词表太短就不值得单独成页；本人要的是「多一点」。 */
export const PREP_OFFER_VOCAB_MIN_ROWS = 40;

/** offer 稿临场备用开头的固定块：面谈当天按这个顺序上临场卡。 */
export const PREP_OFFER_STAGE_BLOCKS = [
  { id: "discipline", title: "本場の規律" },
  { id: "opening", title: "冒頭の一言" },
  { id: "defer", title: "回答を保留する一言" },
  { id: "closing", title: "締めの一言" },
];
/**
 * 条件確認必须覆盖的项目。漏掉任何一项，签字前就少一个本该写在书面里的条件：
 * 这些是労働条件通知書的必载事项，加上外国籍入职绕不开的在留手续与答复期限。
 */
export const PREP_OFFER_TERM_TOPICS = [
  { key: "年収の内訳", match: /年収|月給|基本給/ },
  { key: "賞与", match: /賞与|ボーナス/ },
  { key: "残業・固定残業代", match: /残業|時間外/ },
  { key: "勤務地・配属", match: /勤務地|配属|就業場所/ },
  { key: "試用期間", match: /試用期間/ },
  { key: "入社日", match: /入社日|入社時期/ },
  { key: "在留資格の手続き", match: /在留/ },
  { key: "書面（労働条件通知書）", match: /労働条件通知書|書面/ },
  { key: "回答期限", match: /回答期限|返答期限|ご返事/ },
];

/**
 * 入社準備（`prep_kind: onboarding`）排在同一案件的最后一场：选考和条件面谈都结束，开工前用公开资料了解公司与业务。
 * 正本只放总览、分册目录、待问清单和一页纸；长内容写成独立分册（`type: material`、
 * `material_kind: onboarding-chapter`），页面点开哪册才读哪册。
 * 它不是一场会面：不写 date／time，否则日历会多出一场不存在的面谈；内容含本人事项，只留在本机（`publish: false`）。
 * @type {readonly { id: "overview" | "chapters" | "asks" | "sheet" | "resources", title: string, navLabel: string }[]}
 */
export const PREP_ONBOARDING_SECTIONS = [
  { id: "overview", title: "纵览与建议", navLabel: "纵览" },
  { id: "chapters", title: "分册目录", navLabel: "分册" },
  { id: "asks", title: "待问清单", navLabel: "待问" },
  { id: "sheet", title: "一页纸", navLabel: "一页纸" },
  { id: "resources", title: "研究资料", navLabel: "资料" },
];
export const PREP_ONBOARDING_KIND = "onboarding";
export const PREP_ONBOARDING_CONTRACTS = ["onboarding-2026-12"];
export const ONBOARDING_CHAPTER_KIND = "onboarding-chapter";
/** 纵览里的固定小节：时间节点是表，另外两节是列表。页面首屏按这三块排。 */
export const PREP_ONBOARDING_OVERVIEW_BLOCKS = [
  { id: "milestones", title: "时间节点" },
  { id: "todo", title: "现在办" },
  { id: "reading", title: "现在读" },
];
/** 三张固定表按表头匹配。分册列写带路径的双链，页面据此直接取正文，不必先建索引。 */
export const PREP_ONBOARDING_MILESTONE_COLUMNS = { date: /^日期$/, title: /^事项$/, note: /^说明$/ };
export const PREP_ONBOARDING_CHAPTER_COLUMNS = { group: /^分组$/, chapter: /^分册$/, summary: /^一句话$/, minutes: /^分钟$/ };
export const PREP_ONBOARDING_ASK_COLUMNS = { id: /^编号$/, when: /^场合$/, question: /^日语问法$/, why: /^想知道什么$/, clue: /^已有线索$/, answer: /^回答$/ };
/** 待问清单按场合分组；写别的场合页面就归不了类。 */
export const PREP_ONBOARDING_ASK_WHENS = ["入社前", "初日", "初週", "1on1"];

/** @param {unknown} value @returns {"interview" | "offer" | "onboarding" | null} 未写＝普通面试；写了别的值返回 null，由校验器报错。 */
export function interviewPrepKind(value) {
  const kind = String(value ?? "").trim().replace(/^["']|["']$/g, "");
  if (!kind || kind === "interview") return "interview";
  return kind === PREP_OFFER_KIND ? "offer" : kind === PREP_ONBOARDING_KIND ? "onboarding" : null;
}

/**
 * v2 临场备用开头的固定块。不新增 H2：五章契约、导航与历史稿都不用动，临场卡按这些标题取出重排。
 * 标题原样匹配——改了一个字，Web 就认不出来，校验器也会按缺块报。
 * since：从哪一版 prep_contract 起必须有。2026-10 的稿只要求没有 since 的三块。
 * 2026-11 加了两块：整理稿里常见的是履历核对题（転職理由、直近の役職、日本語…），
 * 以前稿里只给一行链接，现场交付反复出错，所以把每题的第一句渲染进稿（事実カード）；
 * 横断复盘里反复出现的交付习惯压成几行放在卡顶（規律）。
 * @type {readonly { id: "discipline" | "opening" | "facts" | "concerns" | "closing", title: string, since?: string }[]}
 */
export const PREP_V2_STAGE_BLOCKS = [
  { id: "discipline", title: "本場の規律", since: "2026-11" },
  { id: "opening", title: "冒頭30秒" },
  { id: "facts", title: "HR事実カード", since: "2026-11" },
  { id: "concerns", title: "本場の懸念 TOP3 と先回り一言" },
  { id: "closing", title: "締めの一言" },
];
export const PREP_V2_THANKS_TITLE = "当日お礼メッセージ";
/**
 * 新模板 frontmatter 的 `prep_contract`：有它，校验器才按新契约强制检查，值决定按哪一版查。
 * 不按面试日期强制——旧模板写的草稿补上日期那一刻，不能让整个 vault 的检查被拦住。
 * 2026-10：临场三块＋新版逆質問。2026-11：再加本場の規律与 HR事実カード，懸念固定打底定着与日本語。
 * 旧稿保留原标记与正文。事実カード校验兼容历史稿的额外行。
 */
export const PREP_V2_CONTRACTS = ["2026-10", "2026-11"];
export const PREP_V2_CONTRACT = PREP_V2_CONTRACTS[PREP_V2_CONTRACTS.length - 1];
const PREP_V2_BASE_CONTRACT = PREP_V2_CONTRACTS[0];
/** 本場の規律的出处：横断趋势表，或二轮起上一场的復盤。 */
const DISCIPLINE_SOURCE_RE = /\[\[[^\]]*(?:面接傾向_横断|復盤|复盘)[^\]]*\]\]/;
/**
 * HR事実カード的五条履历题，按第一列匹配。个人时效性事项由候选人现场回答。
 * 第二列是被问到时的第一句，第三列回链正本。逐社退職理由另开 `####` 子表。
 */
export const PREP_V2_FACT_ROWS = [
  { key: "直近の役職", match: /直近の役職|直近の役割/ },
  { key: "来日理由", match: /来日/ },
  { key: "リーダー経験・規模", match: /リーダー|マネジメント/ },
  { key: "日本語での業務範囲", match: /日本語/ },
  { key: "強みを一言で", match: /強み/ },
];
export const PREP_V2_RESIGNATION_TITLE = "逐社退職理由";
const RESIGNATION_SOURCE_RE = /\[\[[^\]]*転職理由台本[^\]]*\]\]/;
/** 2026-11 起懸念固定打底的两点：定着与日本語での業務範囲。 */
export const PREP_V2_FIXED_CONCERNS = [
  { key: "定着", match: /定着|転職|長く/ },
  { key: "日本語", match: /日本語/ },
];
/** 没有标记的旧模板稿，面试日期在这天及以后只给提醒（不拦）；更早的是历史稿，不回头补。 */
export const PREP_V2_STAGE_BLOCKS_FROM = "2026-10-16";
const SELF_INTRO_LINK_RE = /\[\[自己紹介_音読台本#[^\]|]+(?:\|[^\]]*)?\]\]/;
// 只抓「〜経験はまだありません」式的单纯否定和道歉：被问到时可以说边界，但先回り和締め不能用它开口。
const BARE_NEGATIVE_RE = /(?:経験|実績|こと)(?:は|が|も)?(?:まだ|あまり|ほとんど|全く|一度も|多く)?(?:ありません|ございません|ない)|申し訳|すみません/;

/**
 * 对照样稿文末的第六个 H2：写面试后才知道的事实，所以不能放进只含面试前信息的五章。
 * 只有样稿允许且必须有它，并引用整理稿 `#qNN`。
 */
export const PREP_V2_REPLAY_COMPARISON_TITLE = "对照：当时实际发生了什么／新稿会改变什么";

/** 逆質問的五种题型。标题写 `### 1. 〔题型〕主题`，备用写 `### 4. 备用｜〔题型〕主题`。 */
export const PREP_V2_QUESTION_TYPES = ["面接官本人型", "经验连接型", "事业课题型", "活跃期待型", "确认型"];
export const PREP_V2_INTERVIEWER_TITLE = "面接官研究";
const QUESTION_TITLE_RE = /^([1-5])\.\s*(备用｜)?〔([^〕]*)〕/;
// 开放式问题至少要有一个疑问词；没有的多半是一句「はい／いいえ」就答完的是非题。
const OPEN_QUESTION_RE = /どんな|どのよう|どういう|どう|何|なに|なん|どこ|いつ|誰|どなた|どれ|なぜ|から見て/;
const SELF_DEPRECATING_RE = /(?:つまらない|くだらない|初歩的な|素朴な)(?:質問|こと)/;
// 只禁「单独一句」：没有前置き、开口就问最期待什么。
const BARE_EXPECTATION_RE = /^(?:もし)?(?:入社(?:した|でき)ら[、,]?)?(?:最も|一番|特に)?期待され(?:ること|ている(?:こと|役割))/;
// カジュアル与一次面接里确认型不当主问题。
const EARLY_ROUND_RE = /カジュアル|一次|1次|１次|初回/;

/** @param {unknown} value @returns {1 | 2 | null} */
export function interviewPrepVersion(value) {
  if (value === undefined || value === 1 || value === "1") return 1;
  if (value === 2 || value === "2") return 2;
  return null;
}

function headingBlock(lines, startIndex, level) {
  let end = lines.length;
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const match = lines[index].match(HEADING_RE);
    if (match && match[1].length <= level) {
      end = index;
      break;
    }
  }
  return lines.slice(startIndex + 1, end);
}

function semanticSectionLines(content, title) {
  const lines = stripComments(stripFrontmatter(content)).split("\n");
  const index = lines.findIndex((line) => {
    const match = line.match(HEADING_RE);
    return match?.[1].length === 2 && match[2].trim() === title;
  });
  return index < 0 ? null : headingBlock(lines, index, 2);
}

/**
 * @param {string} content @param {1 | 2} [prepVersion]
 * @param {{ date?: string, round?: string, contract?: string, strict?: boolean, replay?: boolean }} [options]
 *   contract：frontmatter 的 prep_contract；replay：对照样稿，按新契约整篇检查并要求文末对照节。
 */
export function interviewPrepStructureIssues(content, prepVersion = 1, options = {}) {
  if (options.kind === PREP_OFFER_KIND) return offerPrepStructureIssues(content, prepVersion, options);
  if (options.kind === PREP_ONBOARDING_KIND) return onboardingPrepStructureIssues(content, prepVersion, options);
  if (prepVersion !== 2) return [];
  const body = stripComments(stripFrontmatter(content));
  const headings = [...body.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim());
  const issues = [];
  for (const spec of PREP_V2_SECTIONS) {
    const matches = headings.filter((heading) => heading === spec.title || spec.aliases?.includes(heading));
    if (!matches.length && spec.optional) continue;
    if (matches.length !== 1) {
      const requirement = spec.optional ? "至多能有一个" : "需要且仅能有一个";
      issues.push(`v2 ${requirement} \`## ${spec.title}\`（当前 ${matches.length} 个）`);
    } else if (!semanticSectionLines(content, matches[0])?.join("\n").trim()) {
      issues.push(`v2 的 \`## ${matches[0]}\` 不能为空`);
    }
  }
  for (const heading of headings) {
    const known = PREP_V2_SECTIONS.some((spec) => spec.title === heading || spec.aliases?.includes(heading));
    if (!known && !(options.replay && heading === PREP_V2_REPLAY_COMPARISON_TITLE)) {
      issues.push(`v2 不支持额外的 H2「${heading}」，请放入已定义的语义章节内`);
    }
  }
  if (options.contract && !PREP_V2_CONTRACTS.includes(options.contract)) {
    issues.push(`prep_contract 只支持 ${PREP_V2_CONTRACTS.join("／")}（当前 ${options.contract}）`);
  }
  if (options.replay) {
    const count = headings.filter((heading) => heading === PREP_V2_REPLAY_COMPARISON_TITLE).length;
    const lines = semanticSectionLines(content, PREP_V2_REPLAY_COMPARISON_TITLE)?.join("\n") ?? "";
    if (count !== 1) issues.push(`对照样稿需要且仅能有一个文末 \`## ${PREP_V2_REPLAY_COMPARISON_TITLE}\`（当前 ${count} 个）`);
    else if (!/\[\[[^\]]+#q\d+/.test(lines)) issues.push("对照节要引用整理稿的具体问答 `[[…#qNN…]]`");
  }
  return [...issues, ...prepStageBlockIssues(content, options), ...prepReverseQuestionIssues(content, options)];
}

const headingLevel = (line) => line.match(HEADING_RE)?.[1].length ?? 0;
const headingTitle = (line) => line.match(HEADING_RE)?.[2].trim() ?? "";
const filled = (text) => Boolean(text) && !text.includes("{{");

/**
 * 按哪一版契约查：frontmatter 写了就按它；显式要求（strict）或对照样稿没写时按最早一版——
 * 已有的样稿没有 prep_contract，契约加版不能把它们拦下。都没有就返回空，表示不强制。
 * 稿里已经用了某一部分时，那部分也要写全（由各检查自行判断）。
 */
function effectiveContract({ contract = "", strict = false, replay = false }) {
  if (PREP_V2_CONTRACTS.includes(contract)) return contract;
  return strict || replay ? PREP_V2_BASE_CONTRACT : "";
}
const contractDue = (options) => Boolean(effectiveContract(options));
const requiredSince = (spec, contract) => !spec.since || spec.since <= contract;

/**
 * 旧模板写成、还没升级的 v2 稿：面试日期到了生效日，只提醒（vault:check 的 ⚠️），不拦。
 * 是否按新模板补齐由本人决定。
 * @param {string} content @param {1 | 2 | null} prepVersion
 * @param {{ date?: string, contract?: string }} [options]
 * @returns {string | null}
 */
export function prepContractReminder(content, prepVersion, { date = "", contract = "" } = {}) {
  if (prepVersion !== 2 || contract) return null;
  const day = String(date).trim().replace(/^["']|["']$/g, "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < PREP_V2_STAGE_BLOCKS_FROM) return null;
  const backup = semanticSectionLines(content, "临场备用") ?? [];
  const questions = semanticSectionLines(content, "逆質問") ?? [];
  // 旧模板稿只看三块基础块：没有 since 的才是它当年该有的。
  const hasStage = PREP_V2_STAGE_BLOCKS.filter((spec) => !spec.since).every((spec) => backup.some((line) => headingLevel(line) === 3 && headingTitle(line) === spec.title));
  const hasQuestions = questions.some((line) => headingLevel(line) === 3 && headingTitle(line) === PREP_V2_INTERVIEWER_TITLE);
  if (hasStage && hasQuestions) return null;
  return `按旧模板写成（无 prep_contract）：面试在 ${PREP_V2_STAGE_BLOCKS_FROM} 及以后，可按新模板补齐临场备用固定块与新版逆質問，补齐后加上 prep_contract: ${PREP_V2_CONTRACT}`;
}

/** 台词行（含【面接官】预想回答）。去掉注音与加粗再查，免得「経験（けいけん）は」这类写法躲过检查。 */
function sayLine(line) {
  const body = line.trim().replace(/^>\s?/, "");
  const speaker = body.startsWith("【あなた】") ? "you" : body.startsWith("【面接官】") ? "interviewer" : null;
  if (!speaker) return null;
  return { speaker, text: body.slice(5).replace(/（[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+）/gu, "").replace(/\*/g, "").trim() };
}

function sayText(line) {
  const say = sayLine(line);
  return say?.speaker === "you" ? say.text : null;
}

/** 表格行：去掉首尾竖线按 | 切成单元格；分隔行跳过，第一行是表头。 */
function tableRows(lines) {
  return lines.flatMap((line) => {
    const text = line.trim();
    if (!text.startsWith("|") || !text.endsWith("|")) return [];
    const cells = text.slice(1, -1).split("|").map((cell) => cell.trim());
    return cells.every((cell) => /^:?-{3,}:?$/.test(cell)) ? [] : [cells];
  });
}

/** 本場の規律：2〜4 条列表项加 ▷ 出处。规律不是台词，不查【あなた】。 */
function disciplineIssues(block, title) {
  const issues = [];
  const items = block.map((line) => line.trim()).filter((line) => /^(?:[-*]|\d+\.)\s+\S/.test(line));
  if (items.length < 2 || items.length > 4) issues.push(`「${title}」需要 2〜4 条列表项（当前 ${items.length} 条）`);
  if (!items.every(filled)) issues.push(`「${title}」的列表项还有未置换的占位`);
  if (!DISCIPLINE_SOURCE_RE.test(block.join("\n"))) issues.push(`「${title}」要用 \`▷\` 回链出处：\`[[面接傾向_横断…]]\` 或上一场的復盤`);
  return issues;
}

/** 单元格去掉注音与加粗后的文本，和台词走同一套检查。 */
const cellText = (cell) => (cell ?? "").replace(/（[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+）/gu, "").replace(/\*/g, "").trim();

/**
 * HR事実カード：一张表覆盖必问的履历核对题，每行「聞かれること｜最初の一文｜正本」；
 * 再加 `#### 逐社退職理由` 子表（社名｜期間｜一句）并回链転職理由台本。
 * 第一句的检查与先回り一样：不能单纯否定或道歉开口（边界配现状＋计划）。
 */
function factCardIssues(block, title) {
  const issues = [];
  const subIndex = block.findIndex((line) => headingLevel(line) >= 4);
  const rows = tableRows(subIndex < 0 ? block : block.slice(0, subIndex)).slice(1);
  if (!rows.length) issues.push(`「${title}」要有一张「聞かれること｜最初の一文｜正本」的表`);
  for (const spec of PREP_V2_FACT_ROWS) {
    const row = rows.find((cells) => spec.match.test(cells[0] ?? ""));
    if (!row) {
      issues.push(`「${title}」缺少「${spec.key}」一行`);
      continue;
    }
    const answer = cellText(row[1]);
    if (!filled(answer)) issues.push(`「${title}」的「${spec.key}」缺少置换后的第一句`);
    else if (BARE_NEGATIVE_RE.test(answer)) issues.push(`「${title}」的「${spec.key}」不能用单纯否定或道歉开口，改成现状＋计划：${answer.slice(0, 40)}`);
    if (!/\[\[[^\]]+\]\]/.test(row[2] ?? "")) issues.push(`「${title}」的「${spec.key}」要在第三列回链正本 \`[[…]]\``);
  }
  const subs = block.flatMap((line, index) => headingLevel(line) === 4 && headingTitle(line).includes(PREP_V2_RESIGNATION_TITLE) ? [index] : []);
  if (subs.length !== 1) {
    issues.push(`「${title}」需要且仅能有一个 \`#### ${PREP_V2_RESIGNATION_TITLE}…\` 子表（当前 ${subs.length} 个）`);
    return issues;
  }
  const sub = headingBlock(block, subs[0], 4);
  const companies = tableRows(sub).slice(1);
  if (!companies.length || !companies.every((cells) => cells.length >= 3 && filled(cellText(cells[2])))) {
    issues.push(`「${PREP_V2_RESIGNATION_TITLE}」子表每社一行「社名｜期間｜一句」，一句不能留空或占位`);
  }
  if (!RESIGNATION_SOURCE_RE.test(sub.join("\n"))) issues.push(`「${PREP_V2_RESIGNATION_TITLE}」要用 \`▷\` 回链 \`[[転職理由台本#…]]\``);
  return issues;
}

/**
 * 临场备用的固定块。带 prep_contract 的稿按该版查；没有标记的稿一旦用了某一块，就按最早一版写全。
 * 生效前的 v2 稿没有这些块也照常通过。
 * @param {string} content
 * @param {{ date?: string, contract?: string, strict?: boolean, replay?: boolean }} [options]
 */
export function prepStageBlockIssues(content, options = {}) {
  const lines = semanticSectionLines(content, "临场备用");
  if (!lines) return [];
  const found = (title) => lines.flatMap((line, index) => headingLevel(line) === 3 && headingTitle(line) === title ? [index] : []);
  let contract = effectiveContract(options);
  if (!contract) {
    if (PREP_V2_STAGE_BLOCKS.every((spec) => found(spec.title).length === 0)) return [];
    contract = PREP_V2_BASE_CONTRACT;
  }

  const issues = [];
  for (const spec of PREP_V2_STAGE_BLOCKS) {
    if (!requiredSince(spec, contract)) continue;
    const indexes = found(spec.title);
    if (indexes.length !== 1) {
      issues.push(`v2 的临场备用需要且仅能有一个 \`### ${spec.title}\`（当前 ${indexes.length} 个）`);
      continue;
    }
    const block = headingBlock(lines, indexes[0], 3);
    const says = block.map(sayText).filter((text) => text !== null);
    for (const text of says) {
      if (BARE_NEGATIVE_RE.test(text)) {
        issues.push(`「${spec.title}」的台词不能用单纯否定或道歉开口，改成现状＋计划：${text.slice(0, 40)}`);
      }
    }
    if (spec.id === "discipline") {
      issues.push(...disciplineIssues(block, spec.title));
    } else if (spec.id === "facts") {
      issues.push(...factCardIssues(block, spec.title));
    } else if (spec.id === "opening") {
      if (!says.some(filled)) issues.push("「冒頭30秒」缺少置换后的 `【あなた】` 挨拶");
      if (!SELF_INTRO_LINK_RE.test(block.join("\n"))) {
        issues.push("「冒頭30秒」缺少自己紹介的指定朗读节链接 `[[自己紹介_音読台本#…]]`");
      }
    } else if (spec.id === "concerns") {
      const items = block.flatMap((line, index) => headingLevel(line) === 4 ? [index] : []);
      // 2026-11 起固定两点打底再加本场 1〜2 点，所以是 3〜4 个；旧契约维持 1〜3。
      const [min, max] = contract >= "2026-11" ? [3, 4] : [1, 3];
      if (items.length < min || items.length > max) {
        issues.push(`「${spec.title}」需要 ${min}〜${max} 个 \`####\` 懸念（当前 ${items.length} 个）`);
      }
      for (const index of items) {
        if (!headingBlock(block, index, 4).map(sayText).some(filled)) {
          issues.push(`懸念「${headingTitle(block[index])}」缺少置换后的 \`【あなた】\` 先回り一言`);
        }
      }
      if (contract >= "2026-11") {
        const titles = items.map((index) => headingTitle(block[index]));
        for (const fixed of PREP_V2_FIXED_CONCERNS) {
          if (!titles.some((title) => fixed.match.test(title))) {
            issues.push(`「${spec.title}」要固定打底「${fixed.key}」一点（\`####\` 标题含「${fixed.key}」），再加本场特有的 1〜2 点`);
          }
        }
      }
    } else {
      const firstSub = block.findIndex((line) => headingLevel(line) >= 4);
      if (!(firstSub < 0 ? block : block.slice(0, firstSub)).map(sayText).some(filled)) {
        issues.push("「締めの一言」缺少置换后的 `【あなた】` 志望度表达");
      }
      const thanks = block.flatMap((line, index) => headingLevel(line) === 4 && headingTitle(line) === PREP_V2_THANKS_TITLE ? [index] : []);
      if (thanks.length !== 1) {
        issues.push(`「締めの一言」需要且仅能有一个 \`#### ${PREP_V2_THANKS_TITLE}\`（当前 ${thanks.length} 个）`);
      } else if (!headingBlock(block, thanks[0], 4).some((line) => {
        const text = line.trim();
        return filled(text) && !text.startsWith("▷") && headingLevel(text) === 0;
      })) {
        issues.push(`「${PREP_V2_THANKS_TITLE}」缺少置换后的短文`);
      }
    }
  }
  return issues;
}

/**
 * 新版逆質問：面接官研究＋五题，每题前置き＋开放式问题、2〜3 组「预想回答→接话」、收住一句。
 * 触发条件同临场三块；旧格式（目的／听清什么／如何判断）的历史稿不查。
 * @param {string} content
 * @param {{ date?: string, round?: string, strict?: boolean }} [options]
 */
export function prepReverseQuestionIssues(content, options = {}) {
  const lines = semanticSectionLines(content, "逆質問");
  if (!lines) return [];
  const h3 = lines.flatMap((line, index) => headingLevel(line) === 3 ? [{ index, title: headingTitle(line) }] : []);
  const research = h3.filter((item) => item.title === PREP_V2_INTERVIEWER_TITLE);
  const questions = h3.filter((item) => /^[1-5]\./.test(item.title));
  const started = research.length > 0 || questions.some((item) => QUESTION_TITLE_RE.test(item.title));
  if (!contractDue(options) && !started) return [];

  const issues = [];
  if (research.length !== 1) {
    issues.push(`v2 的逆質問需要且仅能有一个 \`### ${PREP_V2_INTERVIEWER_TITLE}\`（当前 ${research.length} 个）`);
  } else {
    const block = headingBlock(lines, research[0].index, 3);
    if (!block.map(sayText).some(filled)) issues.push(`「${PREP_V2_INTERVIEWER_TITLE}」缺少现场钩子句型 \`【あなた】\``);
    if (!/https?:\/\/|未确认|未確認|当场自我介绍/.test(block.join("\n"))) issues.push(`「${PREP_V2_INTERVIEWER_TITLE}」要附出席者公开事实的直接 URL，或写明「未确认」`);
  }
  if (questions.length !== 5) issues.push(`逆質問需要 3 个主问题＋2 个备用，即 \`### 1.\`〜\`### 5.\`（当前 ${questions.length} 个）`);

  const types = [];
  for (const { index, title } of questions) {
    const match = title.match(QUESTION_TITLE_RE);
    const label = `逆質問「${title}」`;
    if (!match || !PREP_V2_QUESTION_TYPES.includes(match[3])) {
      issues.push(`${label}的标题要写成 \`N. 〔题型〕主题\`，题型为 ${PREP_V2_QUESTION_TYPES.join("／")} 之一`);
      continue;
    }
    const [, number, backup, type] = match;
    if (Number(number) >= 4 && !backup) issues.push(`${label}是备用题，标题写 \`${number}. 备用｜〔题型〕…\``);
    if (Number(number) <= 3) types.push(type);
    const block = headingBlock(lines, index, 3);
    const says = block.map(sayLine).filter(Boolean);
    const question = says[0];
    if (!question || question.speaker !== "you" || !filled(question.text)) {
      issues.push(`${label}缺少置换后的 \`【あなた】\` 问法`);
      continue;
    }
    const sentences = question.text.split(/[。？?]/).filter((part) => part.trim());
    const length = question.text.replace(/\s/g, "").length;
    if (sentences.length > 2) issues.push(`${label}的问法最多 2 句（当前 ${sentences.length} 句）`);
    if (length < 45 || length > 130) issues.push(`${label}的问法去注音后约 60〜110 字（当前 ${length} 字）`);
    if (!OPEN_QUESTION_RE.test(sentences.at(-1) ?? "")) issues.push(`${label}要问开放式问题（どんな／どのように／〇〇様から見て），不问是非`);
    if (BARE_EXPECTATION_RE.test(question.text)) issues.push(`${label}不能单独问「最も期待されること」，先给前置き或改成活跃期待型`);
    if (says.some((say) => say.speaker === "you" && SELF_DEPRECATING_RE.test(say.text))) issues.push(`${label}不用自贬式开头`);
    if (!block.some((line) => /^\*\*用到的信息\*\*/.test(line.trim()))) issues.push(`${label}缺少 \`**用到的信息**\``);
    // 问法之后应是 2〜3 组「【面接官】预想回答→【あなた】接话」，再以一句【あなた】收住。
    const flow = says.slice(1).map((say) => say.speaker === "you" ? "Y" : "I").join("");
    if (!/^(?:IY){2,3}Y$/.test(flow)) {
      issues.push(`${label}问法之后要有 2〜3 组「【面接官】预想回答→【あなた】接话」，最后一句【あなた】收住`);
    } else if (!says.slice(1).every((say) => filled(say.text))) {
      issues.push(`${label}的预想回答与接话还有未置换的占位`);
    }
    if (!block.some((line) => /^▷\s*这一问还能帮你判断/.test(line.trim()))) issues.push(`${label}缺少「▷ 这一问还能帮你判断」备注`);
  }
  if (types.length && !types.includes("面接官本人型")) issues.push("逆質問的主问题里至少要有 1 个〔面接官本人型〕");
  if (types.length && !types.includes("经验连接型")) issues.push("逆質問的主问题里至少要有 1 个〔经验连接型〕");
  if (EARLY_ROUND_RE.test(options.round ?? "") && types.includes("确认型")) {
    issues.push("カジュアル和一次面接里〔确认型〕不当主问题：放到备用，或改到人事面、内定后、站内消息");
  }
  return issues;
}

export function prepCarryForwardIssues(content, prepVersion = 1) {
  const scope = prepVersion === 2
    ? (semanticSectionLines(content, "纵览与建议") ?? []).join("\n")
    : content;
  return /^###\s+前回から今回への回流\s*$/m.test(scope)
    ? []
    : [prepVersion === 2
      ? "v2 的纵览与建议中缺少「### 前回から今回への回流」"
      : "§2 に「### 前回から今回への回流」が無い"];
}

function quickMotivationValue(lines) {
  for (const line of lines) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((cell) => cell.trim());
    if (cells[0] === "志望動機") return cells.slice(1).join("|").trim();
  }
  return "";
}

/**
 * Web の「本場専属・志望動機」入口もこの判定を使う。
 * §6 の外にある速査キーワードや共通カード p11 を拾うと、別会社でも同じ回答を
 * 開いてしまうため、想定問答内の H4 だけを返す。
 */
export function findCompanyMotivationHeading(content, prepVersion = 1) {
  if (prepVersion === 2) {
    return semanticSectionLines(content, "志望動機") ? "志望動機" : null;
  }
  const body = stripComments(stripFrontmatter(content));
  const lines = body.split("\n");
  const qaSectionIndex = lines.findIndex((line) => {
    const match = line.match(HEADING_RE);
    return match?.[1].length === 2 && match[2].includes("想定問答");
  });
  if (qaSectionIndex < 0) return null;

  const qaLines = headingBlock(lines, qaSectionIndex, 2);
  for (const line of qaLines) {
    const match = line.match(HEADING_RE);
    if (match?.[1].length === 4 && match[2].includes("志望動機")) {
      return match[2].trim();
    }
  }
  return null;
}

export function companyMotivationIssues(content, prepVersion = 1) {
  if (prepVersion === 2) {
    const lines = semanticSectionLines(content, "志望動機");
    return lines
      ? shortMotivationIssues(lines, 3)
      : ["v2 缺少 `## 志望動機` 的本公司专属回答"];
  }
  const body = stripComments(stripFrontmatter(content));
  const lines = body.split("\n");
  const issues = [];

  const quickSectionIndex = lines.findIndex((line) => {
    const match = line.match(HEADING_RE);
    return match?.[1].length === 2 && match[2].includes("速査");
  });
  const quickLines = quickSectionIndex < 0 ? [] : headingBlock(lines, quickSectionIndex, 2);
  const quickValue = quickMotivationValue(quickLines);
  if (!quickValue || quickValue.includes("{{")) {
    issues.push("§1「面談直前の一枚」に会社固有の志望動機が無い");
  }

  const qaSectionIndex = lines.findIndex((line) => {
    const match = line.match(HEADING_RE);
    return match?.[1].length === 2 && match[2].includes("想定問答");
  });
  const qaLines = qaSectionIndex < 0 ? [] : headingBlock(lines, qaSectionIndex, 2);
  const motivationHeading = findCompanyMotivationHeading(content);
  const questionIndex = motivationHeading
    ? qaLines.findIndex((line) => {
        const match = line.match(HEADING_RE);
        return match?.[1].length === 4 && match[2].trim() === motivationHeading;
      })
    : -1;
  if (questionIndex < 0) {
    issues.push("§6 に `#### Q. 志望動機` の会社特化回答が無い（§1 の一行や p11 の参照だけでは不可）");
    return issues;
  }

  const questionLines = headingBlock(qaLines, questionIndex, 4);
  return [...issues, ...shortMotivationIssues(questionLines, 5)];
}

function shortMotivationIssues(questionLines, shortLevel) {
  const issues = [];
  const shortIndex = questionLines.findIndex((line) => {
    const match = line.match(HEADING_RE);
    return match?.[1].length === shortLevel && match[2].trim() === "20秒版（既定）";
  });
  if (shortIndex < 0) {
    issues.push(`志望動機に \`${"#".repeat(shortLevel)} 20秒版（既定）\` が無い`);
  } else {
    const shortLines = headingBlock(questionLines, shortIndex, shortLevel);
    const answer = shortLines
      .filter((line) => line.includes("【あなた】"))
      .join("\n")
      .trim();
    if (!answer || answer.includes("{{")) {
      issues.push("志望動機の20秒版に、置換済みの `【あなた】` 回答が無い");
    } else {
      const sentenceCount = (answer.match(/。/g) ?? []).length;
      if (sentenceCount < 2 || sentenceCount > 3) {
        issues.push(`志望動機の20秒版は2〜3句にする（現在 ${sentenceCount} 句）`);
      }
    }
  }

  const questionText = questionLines.join("\n");
  if (!/^▷\s*根拠\s*[:：].*\[[^\]]+\]\(https:\/\/[^)]+\)/m.test(questionText)) {
    issues.push(`${shortLevel === 3 ? "志望動機の H2" : "志望動機と同じQブロック"}に \`▷ 根拠: [公式の直接ページ](https://…)\` が無い`);
  }

  return issues;
}

/**
 * offer 面谈稿的结构检查。不查志望動機、逆質問和面试用的临场固定块——那些是给选考准备的。
 * @param {string} content @param {1 | 2} prepVersion @param {{ contract?: string }} [options]
 */
/** 表的一行切成单元格。`\\|` 是 Obsidian 表格里链接别名的转义，不算分隔。 */
function tableCells(line) {
  return line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function offerPrepStructureIssues(content, prepVersion, options = {}) {
  if (prepVersion !== 2) return ["prep_kind: offer 只支持 prep_version: 2"];
  const body = stripComments(stripFrontmatter(content));
  const headings = [...body.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim());
  const issues = [];
  for (const spec of PREP_OFFER_SECTIONS) {
    const count = headings.filter((heading) => heading === spec.title).length;
    if (count !== 1) issues.push(`offer 稿需要且仅能有一个 \`## ${spec.title}\`（当前 ${count} 个）`);
    else if (!semanticSectionLines(content, spec.title)?.join("\n").trim()) issues.push(`offer 稿的 \`## ${spec.title}\` 不能为空`);
  }
  for (const heading of headings) {
    if (!PREP_OFFER_SECTIONS.some((spec) => spec.title === heading)) {
      issues.push(`offer 稿不支持额外的 H2「${heading}」（志望動機・逆質問属于选考准备，不写进 offer 稿）`);
    }
  }
  if (!PREP_OFFER_CONTRACTS.includes(options.contract ?? "")) {
    issues.push(`offer 稿的 prep_contract 只支持 ${PREP_OFFER_CONTRACTS.join("／")}（当前 ${options.contract || "未写"}）`);
  }
  const research = semanticSectionLines(content, "调查与对比") ?? [];
  for (const spec of research.length ? PREP_OFFER_RESEARCH_BLOCKS : []) {
    const indexes = research.flatMap((line, index) => headingLevel(line) === 3 && headingTitle(line) === spec.title ? [index] : []);
    if (!indexes.length) {
      if (spec.required) issues.push(`调查与对比需要 \`### ${spec.title}\` 一节（表）`);
      continue;
    }
    if (indexes.length > 1) { issues.push(`调查与对比里 \`### ${spec.title}\` 只能有一个`); continue; }
    const rows = headingBlock(research, indexes[0], 3).filter((line) => /^\s*\|/.test(line)).map(tableCells);
    const [head, , ...data] = rows;
    if (!head || !data.length) { issues.push(`调查与对比的「${spec.title}」需要一张至少一行的表`); continue; }
    const at = Object.fromEntries(Object.entries(spec.columns).map(([key, match]) => [key, head.findIndex((cell) => match.test(cell))]));
    const missing = Object.entries(at).filter(([, index]) => index < 0).map(([key]) => String(spec.columns[key]).replace(/^\/|\/$/g, ""));
    if (missing.length) { issues.push(`调查与对比的「${spec.title}」表头缺少：${missing.join("、")}`); continue; }
    for (const row of data) {
      const value = row[at[spec.enumColumn]] ?? "";
      if (!spec.values.includes(value)) issues.push(`调查与对比的「${spec.title}」里「${row[at.label] || "（空行）"}」的取值「${value}」不在 ${spec.values.join("／")} 之内`);
      for (const key of spec.numeric) {
        if (!/^\d+(?:\.\d+)?$/.test(row[at[key]] ?? "")) issues.push(`调查与对比的「${spec.title}」里「${row[at.label]}」的${key === "min" ? "下限" : "上限"}要写成纯数字（万円）`);
      }
    }
  }
  const vocab = (semanticSectionLines(content, "单词与表达") ?? []).filter((line) => /^\s*\|/.test(line)).map(tableCells);
  if (vocab.length) {
    const [head, , ...rows] = vocab;
    const at = Object.fromEntries(Object.entries(PREP_OFFER_VOCAB_COLUMNS).map(([key, match]) => [key, head.findIndex((cell) => match.test(cell))]));
    const missing = Object.entries(at).filter(([, index]) => index < 0).map(([key]) => String(PREP_OFFER_VOCAB_COLUMNS[key]).replace(/^\/|\/$/g, ""));
    if (missing.length) issues.push(`单词与表达的表头缺少：${missing.join("、")}`);
    else {
      if (rows.length < PREP_OFFER_VOCAB_MIN_ROWS) issues.push(`单词与表达至少要 ${PREP_OFFER_VOCAB_MIN_ROWS} 条（当前 ${rows.length} 条）`);
      for (const row of rows) {
        if (!row[at.term] || !row[at.meaning]) issues.push(`单词与表达里有一行缺少語句或意味（${row[at.term] || "空行"}）`);
        if (!PREP_OFFER_VOCAB_CATEGORIES.includes(row[at.category] ?? "")) issues.push(`单词与表达里「${row[at.term]}」的分類「${row[at.category] ?? ""}」不在 ${PREP_OFFER_VOCAB_CATEGORIES.join("／")} 之内`);
      }
    }
  } else if (semanticSectionLines(content, "单词与表达")?.join("").trim()) {
    issues.push("单词与表达需要一张词表（語句｜読み｜意味｜例文｜分類）");
  }
  const terms = (semanticSectionLines(content, "条件確認") ?? []).join("\n");
  if (terms && !/^\s*\|.+\|\s*$/m.test(terms)) issues.push("条件確認需要用表逐项列出（项目｜已知｜当天确认｜记录栏）");
  for (const topic of PREP_OFFER_TERM_TOPICS) {
    if (terms && !topic.match.test(terms)) issues.push(`条件確認缺少「${topic.key}」`);
  }
  const negotiation = (semanticSectionLines(content, "交渉と回答") ?? []).join("\n");
  if (negotiation && !negotiation.includes("【あなた】")) issues.push("交渉と回答需要至少一句可以说出口的 `【あなた】` 台词");
  const backup = semanticSectionLines(content, "临场备用") ?? [];
  for (const spec of PREP_OFFER_STAGE_BLOCKS) {
    const indexes = backup.flatMap((line, index) => headingLevel(line) === 3 && headingTitle(line) === spec.title ? [index] : []);
    if (indexes.length !== 1) {
      issues.push(`offer 稿的临场备用需要且仅能有一个 \`### ${spec.title}\`（当前 ${indexes.length} 个）`);
      continue;
    }
    const block = headingBlock(backup, indexes[0], 3).join("\n");
    if (spec.id === "discipline" ? !/^\s*[-*]\s+\S/m.test(block) : !block.includes("【あなた】")) {
      issues.push(`临场备用的「${spec.title}」需要${spec.id === "discipline" ? "列出几行纪律" : "一句 `【あなた】` 台词"}`);
    }
  }
  // 当场承诺是 offer 面谈里最贵的失误：书面条件到手前，稿里不能出现表示承诺入职的台词。
  const accept = body.split("\n").find((line) => line.includes("【あなた】") && /(?:入社|内定)(?:を|の)?(?:承諾|お受け)(?:いたします|します)|承諾させていただきます/.test(line));
  if (accept) issues.push("台词里出现了当场承诺入职的说法；书面条件确认前只表达意向和答复时间");
  return issues;
}

/**
 * 取出小节里第一张表并按表头定位列；缺列时返回缺的列名。页面按同样的行切表，下面几种写法它会照错的样子显示，所以一并报出：
 * unclosed 行尾漏了竖线（整行变普通文字）；ragged 单元格里没转义的 | 让格数多过表头（内容错位到别的列，最后几格被丢掉）；
 * badSeparator 第二行不是每格至少三个 - 的分隔行（被当成一行数据）；split 表后紧接着又是表格行（被空行、注释或漏写的行首 | 断开，后半截不进清单）。
 * 少于表头的行不报：页面按空格补齐，本人手填时省略最后一个空格子是正常写法。
 */
function columnTable(lines, columns) {
  const start = lines.findIndex((line) => /^\s*\|/.test(line));
  if (start < 0) return null;
  const rows = [];
  const unclosed = [];
  let end = start;
  for (const line of lines.slice(start)) {
    if (!/^\s*\|/.test(line)) break;
    if (!/(?<!\\)\|\s*$/.test(line)) unclosed.push(line.trim());
    rows.push(tableCells(line));
    end += 1;
  }
  const [head, separator = [], ...data] = rows;
  const at = Object.fromEntries(Object.entries(columns).map(([key, match]) => [key, head.findIndex((cell) => match.test(cell))]));
  const missing = Object.entries(at).filter(([, index]) => index < 0).map(([key]) => columns[key].source.replace(/^\^|\$$/g, ""));
  return {
    missing, unclosed,
    badSeparator: !separator.length || separator.some((cell) => !/^:?-{3,}:?$/.test(cell)),
    ragged: data.flatMap((row, index) => row.length > head.length ? [{ row: index + 1, cells: row.length, head: head.length }] : []),
    // 只看表后第一行有内容的行（注释已在取小节时去掉）：同一节里隔着文字或标题另写的表是正常写法。
    // 紧贴着表、漏写行首 | 的行在 Obsidian 里仍算这张表；双链别名里的 | 不算。
    split: /^\s*\|/.test(lines.slice(end).find((line) => line.trim()) ?? "")
      || /(?<!\\)\|.*(?<!\\)\|/.test((lines[end] ?? "").replace(/\[\[[^\]]*\]\]/g, "")),
    rows: data.map((row) => Object.fromEntries(Object.entries(at).map(([key, index]) => [key, row[index] ?? ""]))),
  };
}

/** 表格行能被页面照原样读出所需的写法；任何一条不满足，页面上的那张表就会缺行或错位。 @param {string} name @param {ReturnType<typeof columnTable>} table */
function tableShapeIssues(name, table) {
  if (!table) return [];
  return [
    ...table.unclosed.map((line) => `${name}有一行漏了行尾的 |：${line.slice(0, 40)}`),
    ...(table.badSeparator ? [`${name}的第二行要是分隔行，每格至少三个 -（如 |---|---|），否则页面把它当成一行内容`] : []),
    ...table.ragged.map((row) => `${name}第 ${row.row} 行有 ${row.cells} 格、表头 ${row.head} 格：单元格里的 | 要写成 \\|，双链别名也一样`),
    ...(table.split ? [`${name}被空行、注释或漏写行首 | 的行断开了，页面只认前一段`] : []),
  ];
}

/** 形状对、日历上也真有这一天（2027-02-30 会被顺延成 3 月 2 日）。 @param {string} date */
function realDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
}

/** 分册目录的一行指向哪篇笔记（不含 .md）。 @param {string} cell */
function chapterTarget(cell) {
  return cell.match(/^\[\[([^\]|#\\]+)(?:\\?\|[^\]]*)?\]\]$/)?.[1].trim() ?? "";
}

/** 分册目录列出的分册路径（不含 .md），供 vault 体检核对实体。 @param {string} content @returns {string[]} */
export function onboardingChapterTargets(content) {
  return (columnTable(semanticSectionLines(content, "分册目录") ?? [], PREP_ONBOARDING_CHAPTER_COLUMNS)?.rows ?? [])
    .map((row) => chapterTarget(row.chapter)).filter(Boolean);
}

// 组名原样拼进地址 group/<组名>，而地址里的「/」是层级的分界（分册/小节也靠它切）：组名再带「/」，这条分界就靠不住了。
const GROUP_SLASH = "不能含「/」：主题页的地址是 group/<组名>";

/**
 * 分册目录层面的可视化检查：主题页只有一个主图位。同组两册都标了 hub 时页面只能取其中一张，另一张悄悄不见，
 * 逐册检查又各自合法，所以要把同组的分册放在一起看。单册里重复的 hub、缺列等由 onboardingChapterIssues 逐册报。
 * 分组按目录「分组」列的纯文字归并，和页面分组的口径一致。
 * @param {string} content 入职准备正本
 * @param {ReadonlyMap<string, string>} chapters 目录里的分册路径（onboardingChapterTargets 的值）→ 分册全文；读不到的不放（断链另有报错）
 * @returns {string[]}
 */
export function onboardingCatalogVizIssues(content, chapters) {
  const table = columnTable(semanticSectionLines(content, "分册目录") ?? [], PREP_ONBOARDING_CHAPTER_COLUMNS);
  if (!table || table.missing.length) return [];
  /** @type {Map<string, string[]>} */
  const hubs = new Map();
  for (const row of table.rows) {
    const target = chapterTarget(row.chapter);
    const text = target ? chapters.get(target) : undefined;
    if (text === undefined || !scanVizSources(text).some((source) => hubSlot(source.marker) === "main")) continue;
    const group = vizCell(row.group).text;
    hubs.set(group, [...(hubs.get(group) ?? []), target.split("/").at(-1) ?? target]);
  }
  return [...hubs].filter(([, ids]) => ids.length > 1)
    .map(([group, ids]) => `分组「${group}」有 ${ids.length} 册标了主题页主图（hub）：${ids.join("、")}；主题页只有一个主图位，只留一册，其余改成 hub=side 或去掉`);
}

/**
 * 入社準備正本的结构检查。表头写错时页面会整块空白而不报错，所以在这里拦。
 * @param {string} content @param {1 | 2} prepVersion @param {{ contract?: string }} [options]
 */
function onboardingPrepStructureIssues(content, prepVersion, options = {}) {
  if (prepVersion !== 2) return ["prep_kind: onboarding 只支持 prep_version: 2"];
  const body = stripComments(stripFrontmatter(content));
  const headings = [...body.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim());
  const issues = [];
  for (const spec of PREP_ONBOARDING_SECTIONS) {
    const count = headings.filter((heading) => heading === spec.title).length;
    if (count !== 1) issues.push(`入职准备需要且仅能有一个 \`## ${spec.title}\`（当前 ${count} 个）`);
    else if (!semanticSectionLines(content, spec.title)?.join("\n").trim()) issues.push(`入职准备的 \`## ${spec.title}\` 不能为空`);
  }
  for (const heading of headings) {
    if (!PREP_ONBOARDING_SECTIONS.some((spec) => spec.title === heading)) issues.push(`入职准备不支持额外的 H2「${heading}」，长内容请写成分册`);
  }
  if (!PREP_ONBOARDING_CONTRACTS.includes(options.contract ?? "")) {
    issues.push(`入职准备的 prep_contract 只支持 ${PREP_ONBOARDING_CONTRACTS.join("／")}（当前 ${options.contract || "未写"}）`);
  }
  const overview = semanticSectionLines(content, "纵览与建议") ?? [];
  for (const spec of PREP_ONBOARDING_OVERVIEW_BLOCKS) {
    const indexes = overview.flatMap((line, index) => headingLevel(line) === 3 && headingTitle(line) === spec.title ? [index] : []);
    if (indexes.length !== 1) { issues.push(`纵览与建议需要且仅能有一个 \`### ${spec.title}\`（当前 ${indexes.length} 个）`); continue; }
    const block = headingBlock(overview, indexes[0], 3);
    if (spec.id !== "milestones") {
      if (!block.some((line) => /^\s*(?:[-*]|\d+\.)\s+\S/.test(line))) issues.push(`纵览与建议的「${spec.title}」需要一个列表`);
      continue;
    }
    const milestones = columnTable(block, PREP_ONBOARDING_MILESTONE_COLUMNS);
    if (!milestones?.rows.length) { issues.push("纵览与建议的「时间节点」需要一张表（日期｜事项｜说明）"); continue; }
    if (milestones.missing.length) issues.push(`时间节点的表头缺少：${milestones.missing.join("、")}`);
    else for (const row of milestones.rows) if (!realDate(row.date)) issues.push(`时间节点的日期「${row.date}」要写成真实存在的 YYYY-MM-DD，否则算不出还有几天`);
    issues.push(...tableShapeIssues("时间节点", milestones));
  }
  const chapters = columnTable(semanticSectionLines(content, "分册目录") ?? [], PREP_ONBOARDING_CHAPTER_COLUMNS);
  if (!chapters?.rows.length) issues.push("分册目录需要一张表（分组｜分册｜一句话｜分钟）");
  else if (chapters.missing.length) issues.push(`分册目录的表头缺少：${chapters.missing.join("、")}`);
  else if (tableShapeIssues("分册目录", chapters).length) issues.push(...tableShapeIssues("分册目录", chapters));
  else {
    const seen = new Set();
    for (const row of chapters.rows) {
      const target = chapterTarget(row.chapter);
      // 页面用文件名区分分册：不同目录里的同名分册，后一册永远打不开。
      const id = target.split("/").at(-1);
      if (!target.includes("/")) issues.push(`分册目录里「${row.chapter}」要写成带路径的双链 \`[[目录/分册|标题]]\``);
      else if (seen.has(id)) issues.push(`分册目录里有两册都叫 ${id}，页面按文件名区分分册，要改名`);
      seen.add(id);
      if (!row.group) issues.push(`分册目录里「${row.chapter}」缺分组`);
      else if (row.group.includes("/")) issues.push(`分册目录里「${row.chapter}」的分组「${row.group}」${GROUP_SLASH}`);
      if (!/^\d+$/.test(row.minutes)) issues.push(`分册目录里「${row.chapter}」的分钟要写整数`);
    }
  }
  const asks = columnTable(semanticSectionLines(content, "待问清单") ?? [], PREP_ONBOARDING_ASK_COLUMNS);
  if (!asks?.rows.length) issues.push("待问清单需要一张表（编号｜场合｜日语问法｜想知道什么｜已有线索｜回答）");
  else if (asks.missing.length) issues.push(`待问清单的表头缺少：${asks.missing.join("、")}`);
  else if (tableShapeIssues("待问清单", asks).length) issues.push(...tableShapeIssues("待问清单", asks));
  else {
    const seen = new Set();
    for (const row of asks.rows) {
      if (!/^Q\d{2,}$/.test(row.id)) issues.push(`待问清单的编号「${row.id}」要写成 Q01 这样的形式`);
      else if (seen.has(row.id)) issues.push(`待问清单的编号 ${row.id} 重复`);
      seen.add(row.id);
      if (!PREP_ONBOARDING_ASK_WHENS.includes(row.when)) issues.push(`待问清单 ${row.id} 的场合「${row.when}」不在 ${PREP_ONBOARDING_ASK_WHENS.join("／")} 之内`);
      if (!row.question) issues.push(`待问清单 ${row.id} 缺日语问法`);
    }
  }
  return issues;
}

/**
 * 入职准备正本的 frontmatter：不写日期和分享名、不发布、状态只能是准备中或取消。
 * @param {Record<string, unknown>} frontmatter
 */
export function onboardingFrontmatterIssues(frontmatter) {
  const issues = [];
  for (const key of ["date", "time", "end_time", "share_slug"]) {
    if (frontmatter[key]) issues.push(`入职准备不写 \`${key}\`（它不是一场会面，写了会在日历或分享页里变成面谈）`);
  }
  if (String(frontmatter.publish) !== "false") issues.push("入职准备要写 `publish: false`");
  if (!["preparing", "cancelled"].includes(String(frontmatter.session_status ?? ""))) issues.push("入职准备的 session_status 只能是 preparing 或 cancelled");
  return issues;
}

// 加粗过的词（**词**（かな））边界已经明确，不在这里查。
const LOOSE_READING_RE = new RegExp(`(?<![*一-龥々ヶ〆A-Za-z0-9.%％])${RUBY_SOURCE}`, "g");
let chineseOnly = null;

/** 日语不用的简体字：GB2312 收录、windows-31j 不收录。髙、﨑、塡、驒 这类日语字不在里面，不会被当成中文。 */
function chineseOnlyChars() {
  if (chineseOnly) return chineseOnly;
  const japanese = new Set();
  const sjis = new TextDecoder("shift_jis");
  for (let lead = 0x81; lead <= 0xfc; lead += 1) {
    if (lead > 0x9f && lead < 0xe0) continue;
    for (let trail = 0x40; trail <= 0xfc; trail += 1) japanese.add(sjis.decode(Uint8Array.of(lead, trail)));
  }
  const gb = new TextDecoder("gbk");
  chineseOnly = new Set();
  for (let lead = 0xb0; lead <= 0xf7; lead += 1) {
    for (let trail = 0xa1; trail <= 0xfe; trail += 1) {
      const char = gb.decode(Uint8Array.of(lead, trail));
      if (/^\p{Script=Han}$/u.test(char) && !japanese.has(char)) chineseOnly.add(char);
    }
  }
  return chineseOnly;
}

/**
 * 没加粗的「负责検収（けんしゅう）」会把读音标在整段中文上。只报有把握的两种：底字里有日语不用的简体字，
 * 或者一串汉字比读音还长（每个汉字至少读一个假名）。片假名括号是对应的词不是读音，页面本来就不当注音。
 * @param {string} base @param {string} reading
 */
function swallowsChinese(base, reading) {
  if (!/[ぁ-ん]/.test(reading)) return false;
  const kanji = [...base].filter((char) => /[一-龥]/.test(char));
  return kanji.some((char) => chineseOnlyChars().has(char)) || (kanji.length === [...base].length && kanji.length > [...reading].length);
}

const toHiragana = (text) => text.replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));

/**
 * 页面只把连续的「常用汉字／字母／数字」当底字，下面三种都会标错范围：前面紧挨着页面认不出的汉字（山﨑太郎 只标「太郎」）、
 * 前面的假名其实也在读音里（御茶ノ水 只标「水」）、字母和汉字连成一串（PHP案件 整串被标上「あんけん」）。
 * @param {string | undefined} before 底字前一个字 @param {string} base @param {string} reading
 */
function readingBoundaryIssue(before, base, reading) {
  if (!/[ぁ-ん]/.test(reading)) return "";
  if (before && /\p{Script=Han}/u.test(before)) return `前面的「${before}」页面认不成底字`;
  if (before && /^[ぁ-んァ-ヶ]$/.test(before) && toHiragana(reading).includes(toHiragana(before))) return `前面的「${before}」也在读音里`;
  if (/[A-Za-z]/.test(base) && /[一-龥々]/.test(base)) return "字母和汉字连成了一串";
  return "";
}

/**
 * 页面在加粗处断开文字节点，没加粗的注音只在同一段里找底字，所以按段查；加粗短语里面写的读音也一样。
 * **词**（かな）整段都是底字，单独交回去查范围。 @param {string} line
 */
function readingSegments(line) {
  const bold = [];
  const marked = [];
  const outside = line
    .replace(/\*\*([^*]+)\*\*（([ぁ-んァ-ヶーゝゞ・]+)）/g, (source, base, reading) => { marked.push({ source, base, reading }); return "\u0000"; })
    .replace(/\*\*([^*]+)\*\*/g, (_, inner) => { bold.push(inner); return "\u0000"; });
  return { segments: [...outside.split("\u0000"), ...bold], marked };
}

/** 加粗划的底字太宽：里面有日语不用的简体字，或底字里的平假名不在读音里（**運用部門と体制**（うんようぶもん））。 @param {string} base @param {string} reading */
function markedTooWide(base, reading) {
  if (!/[ぁ-ん]/.test(reading)) return false;
  if ([...base].some((char) => chineseOnlyChars().has(char))) return true;
  const sound = toHiragana(reading);
  let at = 0;
  for (const char of base.match(/[ぁ-ん]/g) ?? []) {
    at = sound.indexOf(char, at);
    if (at < 0) return true;
    at += 1;
  }
  return false;
}

/** 围栏代码（允许缩进，闭合围栏不短于开头）和行内代码换成空，行号不变：页面把它们原样当代码显示，不做注音和配图。 @param {string[]} lines */
function proseLines(lines) {
  let fence = "";
  return lines.map((line) => {
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/)?.[1];
    if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length))) {
      fence = fence ? "" : marker;
      return "";
    }
    return fence ? "" : line.replace(/`[^`]*`/g, "");
  });
}

/**
 * 分册的写法检查：公开标记、第一节、注音边界、脚注、图片地址与图源行、可视化标记。图源缺失时页面照样显示图，读者却分不清是真实画面还是示意；
 * 脚注对不上时页面露出 [^id] 原文，那句事实也就没了出处。
 * 可视化标记只查结构和标题、图例里写明的数（与页面同一套扫描）；某张表画不画得出由页面的 build 判定，
 * 画不出时页面退回原表并写原因，不算笔记写错，所以不在这里报。
 * @param {Record<string, unknown>} frontmatter @param {string} content
 */
export function onboardingChapterIssues(frontmatter, content) {
  const issues = [];
  if (String(frontmatter.publish) !== "false") issues.push("入职分册要写 `publish: false`");
  for (const key of ["title", "onboarding_of", "chapter_group", "chapter_order"]) if (!frontmatter[key]) issues.push(`入职分册缺 \`${key}\``);
  // 分册目录的「分组」列由 chapter_group 抄过去，在源头就拦住。
  if (String(frontmatter.chapter_group ?? "").includes("/")) issues.push(`入职分册的 chapter_group「${frontmatter.chapter_group}」${GROUP_SLASH}`);
  const lines = proseLines(stripComments(stripFrontmatter(content)).split("\n"));
  const first = lines.find((line) => headingLevel(line) === 2);
  if (!first || headingTitle(first) !== "五分钟速读") issues.push("入职分册的第一个 H2 必须是「五分钟速读」");
  const references = new Set();
  const definitions = new Set();
  lines.forEach((line, index) => {
    const definition = line.match(/^\[\^([^\]\s]+)\]:/);
    if (definition) { definitions.add(definition[1]); return; }
    if (/^\s+\[\^[^\]]*\]:/.test(line)) issues.push(`脚注定义要顶格写，缩进后页面当成普通文字：${line.trim().slice(0, 30)}`);
    // 和页面（lib/markdown-syntax.ts 的 collectFootnotes）用同一套写法认引用。
    for (const match of line.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) references.add(match[1]);
    const { segments, marked } = readingSegments(line);
    for (const { source, base, reading } of marked) {
      if (markedTooWide(base, reading)) issues.push(`注音「${source}」加粗的范围比读音宽，只把读音对应的日语词加粗`);
    }
    for (const segment of segments) {
      for (const match of segment.matchAll(LOOSE_READING_RE)) {
        const [source, base, reading] = match;
        const boundary = readingBoundaryIssue([...segment.slice(0, match.index)].at(-1), base, reading);
        if (swallowsChinese(base, reading)) issues.push(`注音「${source}」把前面的中文也当成了底字，日语词要加粗：**词**（かな）`);
        else if (boundary) issues.push(`注音「${source}」的底字范围会标错（${boundary}），日语词要加粗：**词**（かな）`);
      }
    }
    if (/^\s*\|/.test(line) && /<br\s*\/?>/i.test(line)) issues.push(`分册表格里的 <br> 页面会原样显示，改用分号或拆成两行：${line.trim().slice(0, 40)}`);
    if (line.includes("![[")) { issues.push(`入职分册的图片要写成 \`![说明](../../_入职图/<哈希>.<扩展名>)\`，Obsidian 的 ![[…]] 嵌入页面不会显示：${line.trim().slice(0, 40)}`); return; }
    if (!/!\[[^\]]*\]\(/.test(line)) return;
    const image = line.trim().match(/^!\[[^\]]*\]\(([^)\s]+)\)$/);
    if (!image) { issues.push(`入职分册的图片要独占一行、不带标题：${line.trim().slice(0, 40)}`); return; }
    if (!ONBOARDING_IMAGE_RE.test(image[1])) issues.push(`入职分册的图片只能引用本机附件 \`../../_入职图/<24位哈希>.<png|jpg|gif|webp>\`（当前 ${image[1]}）`);
    if (!/^图源：.+\]\(https:\/\//.test((lines[index + 1] ?? "").trim())) issues.push(`图片 ${image[1]} 下一行缺「图源：性质｜日期｜[页面](https://…)」`);
  });
  for (const id of references) if (!definitions.has(id)) issues.push(`脚注 [^${id}] 没有定义，页面会露出原文`);
  for (const id of definitions) if (!references.has(id)) issues.push(`脚注 [^${id}] 有定义，正文却没有引用`);
  issues.push(...onboardingVizIssues(content));
  return issues;
}
