import { getPrepV2Section, prepInlineText, type InterviewPrepDoc, type PrepBlock, type PrepInline } from "./interview-prep-doc.ts";
import { takeSubsection } from "./interview-prep-v2.ts";
import { PREP_ONBOARDING_ASK_COLUMNS, PREP_ONBOARDING_ASK_WHENS, PREP_ONBOARDING_CHAPTER_COLUMNS, PREP_ONBOARDING_MILESTONE_COLUMNS } from "./interview-prep-validation.mjs";

export type OnboardingChapter = { id: string; path: string; title: string; group: string; summary: PrepInline[]; minutes: number };
export type OnboardingAsk = { id: string; when: string; question: PrepInline[]; why: PrepInline[]; clue: PrepInline[]; answer: PrepInline[]; open: boolean };
export type OnboardingMilestone = { date: string; title: PrepInline[]; note: PrepInline[] };

export type OnboardingView = {
  milestones: OnboardingMilestone[];
  milestoneNotes: PrepBlock[];
  reading: PrepBlock[];
  todo: PrepBlock[];
  /** 纵览里三个固定小节以外的内容：这一页怎么用、口径说明等。 */
  overview: PrepBlock[];
  chapterGroups: { name: string; chapters: OnboardingChapter[] }[];
  chapterNotes: PrepBlock[];
  asks: OnboardingAsk[];
  askNotes: PrepBlock[];
  sheetIntro: PrepBlock[];
  sheet: { title: string; blocks: PrepBlock[] }[];
  resources: PrepBlock[];
  /** 表头对不上的表名。体检会拦；真漏过来时页面直说哪张表坏了，不显示成「没有内容」。 */
  broken: string[];
};

const text = (inline: PrepInline[] | undefined) => prepInlineText(inline ?? []).trim();

// Obsidian 的表格单元格只能用 <br> 换行，本人在「回答」里手填时会用到；换成换行符，由样式按行显示。其他 HTML 照原文。
const BREAK_RE = /<br\s*\/?>/gi;
function withBreaks(inline: PrepInline[]): PrepInline[] {
  return inline.map((node) => {
    if (node.kind === "text") return { ...node, text: node.text.replace(BREAK_RE, "\n") };
    if (node.kind === "strong" || node.kind === "link") return { ...node, children: withBreaks(node.children) };
    return node;
  });
}

function readTable<K extends string>(blocks: PrepBlock[], columns: Record<K, RegExp>) {
  const table = blocks.find((block) => block.kind === "table");
  if (!table || table.kind !== "table") return null;
  const head = table.head.map(text);
  const keys = Object.keys(columns) as K[];
  const at = keys.map((key) => head.findIndex((cell) => columns[key].test(cell)));
  if (at.some((index) => index < 0)) return null;
  return {
    rows: table.rows.map((row) => Object.fromEntries(keys.map((key, index) => [key, withBreaks(row[at[index]] ?? [])])) as Record<K, PrepInline[]>),
    rest: blocks.filter((block) => block !== table),
  };
}

export function prepOnboardingView(doc: InterviewPrepDoc): OnboardingView {
  const blocksOf = (id: "overview" | "chapters" | "asks" | "sheet" | "resources") => getPrepV2Section(doc.sections, id)?.blocks ?? [];
  const broken: string[] = [];
  let overview = blocksOf("overview");
  const take = (title: string) => {
    const taken = takeSubsection(overview, title, 3);
    if (taken) overview = taken.rest;
    return taken?.body ?? [];
  };
  const milestoneTable = readTable(take("时间节点"), PREP_ONBOARDING_MILESTONE_COLUMNS);
  if (!milestoneTable) broken.push("时间节点");
  const todo = take("现在办");
  const reading = take("现在读");

  const chapterTable = readTable(blocksOf("chapters"), PREP_ONBOARDING_CHAPTER_COLUMNS);
  if (!chapterTable) broken.push("分册目录");
  const chapters = (chapterTable?.rows ?? []).flatMap((row): OnboardingChapter[] => {
    const ref = row.chapter.find((node) => node.kind === "ref");
    if (!ref) return [];
    return [{ id: ref.target.split("/").at(-1)!, path: `${ref.target}.md`, title: ref.text, group: text(row.group), summary: row.summary, minutes: Number(text(row.minutes)) || 0 }];
  });

  const askTable = readTable(blocksOf("asks"), PREP_ONBOARDING_ASK_COLUMNS);
  if (!askTable) broken.push("待问清单");
  const asks = (askTable?.rows ?? []).map((row): OnboardingAsk => ({
    id: text(row.id), when: text(row.when), question: row.question, why: row.why, clue: row.clue, answer: row.answer, open: !text(row.answer),
  }));
  // 表里按想到的先后追加，页面按会遇到的先后显示；同一场合保持原顺序。
  const order = (when: string) => { const index = PREP_ONBOARDING_ASK_WHENS.indexOf(when); return index < 0 ? PREP_ONBOARDING_ASK_WHENS.length : index; };
  asks.sort((left, right) => order(left.when) - order(right.when));

  const sheetIntro: PrepBlock[] = [];
  const sheet: OnboardingView["sheet"] = [];
  for (const block of blocksOf("sheet")) {
    if (block.kind === "heading" && block.depth === 3) sheet.push({ title: text(block.inline), blocks: [] });
    else (sheet.at(-1)?.blocks ?? sheetIntro).push(block);
  }

  return {
    // 按日期排，补记的较早事项不会被放到后面，页头也才取得到最近的一个。
    milestones: (milestoneTable?.rows ?? []).map((row) => ({ date: text(row.date), title: row.title, note: row.note }))
      .sort((left, right) => left.date.localeCompare(right.date)),
    milestoneNotes: milestoneTable?.rest ?? [],
    reading, todo, overview,
    chapterGroups: [...new Set(chapters.map((chapter) => chapter.group))].map((name) => ({ name, chapters: chapters.filter((chapter) => chapter.group === name) })),
    chapterNotes: chapterTable?.rest ?? [],
    asks, askNotes: askTable?.rest ?? [],
    sheetIntro, sheet,
    resources: blocksOf("resources"),
    broken,
  };
}
