import { getPrepV2Section, prepInlineText, type InterviewPrepDoc, type PrepBlock, type PrepInline } from "./interview-prep-doc.ts";
import { takeSubsection } from "./interview-prep-v2.ts";
import { PREP_ONBOARDING_ASK_COLUMNS, PREP_ONBOARDING_ASK_WHENS, PREP_ONBOARDING_CHAPTER_COLUMNS, PREP_ONBOARDING_MILESTONE_COLUMNS } from "./interview-prep-validation.mjs";
import { shortTitle } from "./onboarding-pages.ts";

export type OnboardingChapter = {
  id: string; path: string; title: string; group: string; summary: PrepInline[]; minutes: number;
  /** 文件名里的 _NN_；没有编号时为 null。 */
  number: number | null;
  /** 标题「短名：副题」拆开的两段，没有「：」时副题为空。 */
  short: string; subtitle: string;
};
export type OnboardingAsk = {
  id: string; when: string; question: PrepInline[]; why: PrepInline[]; clue: PrepInline[]; answer: PrepInline[]; open: boolean;
  /** 「已有线索」里链到的分册 id，按出现顺序去重；不在分册目录里的不算。 */
  chapters: string[];
};
export type OnboardingMilestone = { date: string; title: PrepInline[]; note: PrepInline[] };
/** 「现在办」的一条：title 是一行能读完的动作短语，展开后看 inline／blocks 里的原句。 */
export type OnboardingTodoItem = { title: string; inline: PrepInline[]; blocks: PrepBlock[] };
/** 「现在读」的一站：哪一册、为什么先读它（取「：」之后的文字）。 */
export type OnboardingRouteStep = { chapterId: string; reason: string };

export type OnboardingView = {
  milestones: OnboardingMilestone[];
  milestoneNotes: PrepBlock[];
  reading: PrepBlock[];
  readingRoute: OnboardingRouteStep[];
  todo: PrepBlock[];
  todoItems: OnboardingTodoItem[];
  /** 纵览里三个固定小节以外的内容：这一页怎么用、口径说明等。 */
  overview: PrepBlock[];
  chapterGroups: { name: string; chapters: OnboardingChapter[] }[];
  chapterNotes: PrepBlock[];
  asks: OnboardingAsk[];
  /** 分册 id → 线索里链到它的待问，按页面上的先后；没有相关待问的分册不出现。键按分册目录的顺序。 */
  asksByChapter: Record<string, OnboardingAsk[]>;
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

/** 分册 id 就是双链的文件名：目录可能挪，文件名在一套入职准备里唯一（vault:check 查重）。 */
const chapterIdOf = (target: string) => target.split("/").at(-1) ?? target;

/** 行内节点里所有的 vault 双链，含加粗、链接里套着的。 */
function refsIn(nodes: PrepInline[]): Extract<PrepInline, { kind: "ref" }>[] {
  return nodes.flatMap((node) => node.kind === "ref" ? [node] : node.kind === "strong" || node.kind === "link" ? refsIn(node.children) : []);
}

const FULLWIDTH_PUNCTUATION = /[\u3000-\u303F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/;
const READING_NOTE = /^（[ぁ-んァ-ヶーゝゞ・]+）/;

/**
 * 「现在办」一条的标题：项内第一个加粗，没有就取第一个全角标点之前。
 * 加粗后紧跟（かな）的是注音的底字，不是动作短语，跳过。
 */
export function todoTitle(inline: PrepInline[]): string {
  for (const [index, node] of inline.entries()) {
    if (node.kind !== "strong") continue;
    const next = inline[index + 1];
    if (next?.kind === "text" && READING_NOTE.test(next.text)) continue;
    const title = prepInlineText(node.children).trim();
    if (title) return title;
  }
  const plain = prepInlineText(inline).trim();
  const cut = plain.search(FULLWIDTH_PUNCTUATION);
  return (cut > 0 ? plain.slice(0, cut) : plain).trim();
}

function todoItemsOf(blocks: PrepBlock[]): OnboardingTodoItem[] {
  const items: OnboardingTodoItem[] = [];
  for (const block of blocks) {
    if (block.kind === "list") for (const inline of block.items) items.push({ title: todoTitle(inline), inline, blocks: [{ kind: "paragraph", inline }] });
    else if (block.kind === "paragraph") items.push({ title: todoTitle(block.inline), inline: block.inline, blocks: [block] });
    // 表格、提示这类跟在某一条后面的补充，归到那一条里展开看；原样的 todo 仍保留在视图里。
    else items.at(-1)?.blocks.push(block);
  }
  return items;
}

/** 「现在读」每项的第一个分册双链决定是哪一册，理由取它后面「：」之后的文字；同一册只排一次。 */
function readingRouteOf(blocks: PrepBlock[], chapterIds: ReadonlySet<string>): OnboardingRouteStep[] {
  const steps: OnboardingRouteStep[] = [];
  const items = blocks.flatMap((block) => block.kind === "list" ? block.items : block.kind === "paragraph" ? [block.inline] : []);
  for (const inline of items) {
    const at = inline.findIndex((node) => refsIn([node]).some((ref) => chapterIds.has(chapterIdOf(ref.target))));
    if (at < 0) continue;
    const chapterId = chapterIdOf(refsIn([inline[at]]).find((ref) => chapterIds.has(chapterIdOf(ref.target)))!.target);
    if (steps.some((step) => step.chapterId === chapterId)) continue;
    const after = prepInlineText(inline.slice(at + 1));
    const colon = after.indexOf("：");
    steps.push({ chapterId, reason: (colon >= 0 ? after.slice(colon + 1) : after.replace(/^[\s，、。；:：]+/, "")).trim() });
  }
  return steps;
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
    const id = chapterIdOf(ref.target);
    const number = id.match(/_(\d{1,3})(?:_|$)/)?.[1];
    return [{ id, path: `${ref.target}.md`, title: ref.text, group: text(row.group), summary: row.summary, minutes: Number(text(row.minutes)) || 0,
      number: number === undefined ? null : Number(number), ...shortTitle(ref.text) }];
  });
  const chapterIds = new Set(chapters.map((chapter) => chapter.id));

  const askTable = readTable(blocksOf("asks"), PREP_ONBOARDING_ASK_COLUMNS);
  if (!askTable) broken.push("待问清单");
  const asks = (askTable?.rows ?? []).map((row): OnboardingAsk => ({
    id: text(row.id), when: text(row.when), question: row.question, why: row.why, clue: row.clue, answer: row.answer, open: !text(row.answer),
    chapters: [...new Set(refsIn(row.clue).map((ref) => chapterIdOf(ref.target)).filter((id) => chapterIds.has(id)))],
  }));
  // 表里按想到的先后追加，页面按会遇到的先后显示；同一场合保持原顺序。
  const order = (when: string) => { const index = PREP_ONBOARDING_ASK_WHENS.indexOf(when); return index < 0 ? PREP_ONBOARDING_ASK_WHENS.length : index; };
  asks.sort((left, right) => order(left.when) - order(right.when));
  const asksByChapter: Record<string, OnboardingAsk[]> = {};
  for (const chapter of chapters) {
    const related = asks.filter((ask) => ask.chapters.includes(chapter.id));
    if (related.length) asksByChapter[chapter.id] = related;
  }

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
    reading, readingRoute: readingRouteOf(reading, chapterIds),
    todo, todoItems: todoItemsOf(todo),
    overview,
    chapterGroups: [...new Set(chapters.map((chapter) => chapter.group))].map((name) => ({ name, chapters: chapters.filter((chapter) => chapter.group === name) })),
    chapterNotes: chapterTable?.rest ?? [],
    asks, asksByChapter, askNotes: askTable?.rest ?? [],
    sheetIntro, sheet,
    resources: blocksOf("resources"),
    broken,
  };
}

/**
 * 前后一册：按「组顺序 → 组内顺序」走，跨组时页面写「进入：组名」。
 * 没有前后一册（或 id 不在目录里）时返回 null。
 */
export function adjacentOnboardingChapter(view: Pick<OnboardingView, "chapterGroups">, id: string, step: 1 | -1) {
  const chapters = view.chapterGroups.flatMap((group) => group.chapters);
  const index = chapters.findIndex((chapter) => chapter.id === id);
  const chapter = index < 0 ? undefined : chapters[index + step];
  return chapter ? { chapter, crossesGroup: chapter.group !== chapters[index].group } : null;
}

/** 总览「现在问」：按场合的先后，取第一个还有没问的场合，列前 limit 条。全部问完时返回 null。 */
export function currentAskGroup(asks: readonly OnboardingAsk[], limit = 3): { when: string; open: number; asks: OnboardingAsk[] } | null {
  for (const when of PREP_ONBOARDING_ASK_WHENS) {
    const open = asks.filter((ask) => ask.when === when && ask.open);
    if (open.length) return { when, open: open.length, asks: open.slice(0, limit) };
  }
  return null;
}

/** 待问页的「相关分册」筛选：每册挂了几条，多的在前，一样多按分册目录的顺序。 */
export function askChapterTally(view: Pick<OnboardingView, "asksByChapter">): { chapterId: string; count: number }[] {
  return Object.entries(view.asksByChapter).map(([chapterId, asks]) => ({ chapterId, count: asks.length }))
    .sort((left, right) => right.count - left.count);
}

const dayNumber = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) / 86_400_000 : Number.NaN;

/**
 * 总览的时间轴：已过的节点收成一个数，往后的节点带「离今天几天」和「离上一个几天」（第一个的上一个是今天）。
 * 日期都按日历日相减，不经过本机时区。写错的日期（vault:check 会拦）不上轴。
 */
export function milestoneTrack(milestones: readonly OnboardingMilestone[], today: string) {
  const past: OnboardingMilestone[] = [];
  const upcoming: { milestone: OnboardingMilestone; days: number; gap: number }[] = [];
  const origin = dayNumber(today);
  for (const milestone of milestones) {
    const days = Math.round(dayNumber(milestone.date) - origin);
    if (Number.isNaN(days)) continue;
    if (days < 0) { past.push(milestone); continue; }
    upcoming.push({ milestone, days, gap: days - (upcoming.at(-1)?.days ?? 0) });
  }
  return { past, upcoming };
}
