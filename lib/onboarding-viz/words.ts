import { inlinePlainText, tokenizeInline, type InlineToken } from "../markdown-inline.ts";
import { readingPages } from "../onboarding-pages.ts";
import {
  chapterIdOfTarget, defaultVizTitle, isBlankCell, matchColumns, splitTopLevel, VIZ_TYPES, vizSourceFailure,
  type VizBuild, type VizCell, type VizLink, type VizSource, type VizTable,
} from "../onboarding-viz-spec.ts";

/*
 * 词表 → 词卡。三种场合用同一份词条：
 * - 正文原位：这张表的行画成卡片墙；
 * - 封面：标记那张表里 preset 的词画成紧凑卡；
 * - 主题页：本组各册的词表合起来去重，做成检索工具。
 * 「首周先记」有几个词、每个分类有几个词都由这里算：两册的词表有重叠，手写的数一改表就对不上。
 */

/** 带表头文字的一格：例句、「怎么分辨」这类列名各表不同，卡片上照表头写。 */
export type WordsField = { label: string; text: string };

/** 表里的一行。 */
export type WordsEntry = {
  /** 分册:数据行，唯一。 */
  id: string;
  chapterId: string;
  line: number;
  tableLine: number;
  /** 去重用：词去掉读音括注、全半角统一后比较。 */
  key: string;
  term: string;
  reading: string;
  meaning: string;
  example: WordsField | null;
  /** 「在哪一环」按「、」切开：「3 組版、5 配信編集」是两站。 */
  stage: string[];
  stageLabel: string;
  /** 「容易想成」：有它的画成误会卡。 */
  misread: string;
  tell: WordsField | null;
  /** 「详见」「出处」一类格子里，分册双链和脚注以外的文字（例如「官网」）；分册双链在 links 里。 */
  refs: WordsField | null;
  /** 这一行所有格子里指向分册的双链（单元格中的分册双链一律可点）。 */
  links: VizLink[];
  h2: string | null;
  h3: string | null;
  h2Line: number;
  /** 只有标记所在那张表的行带 preset。 */
  preset: string | null;
  /** 意思以「推断：」「推断（」开头。 */
  infer: boolean;
};

export type WordsModel = {
  chapterId: string;
  entries: WordsEntry[];
  /** 标记写的 preset 名；没写为 null。 */
  preset: string | null;
  /** 标记所在那张表的表头行（封面紧凑卡只用它的行）。 */
  markedLine: number;
};

/** 合并后的一张词卡。各字段取第一个非空值，来源册全部保留。 */
export type WordsCard = {
  id: string;
  key: string;
  term: string;
  reading: string;
  meaning: string;
  example: WordsField | null;
  stage: string[];
  stageLabel: string;
  misread: string;
  tell: WordsField | null;
  refs: WordsField[];
  links: VizLink[];
  /** 每册第一次出现的那一行：点来源 chip 翻到那张表所在的页。 */
  sources: { chapterId: string; line: number }[];
  categories: { chapterId: string; h2: string | null; h3: string | null; h2Line: number; tableLine: number }[];
  presets: string[];
  infer: boolean;
  /** 检索用的规范化文字：term／reading 单独留着，排序时精确命中的排前面。 */
  search: { term: string; readings: string[]; rest: string };
};

// ── 文字规范化 ──────────────────────────────────────────────────────────

const KANA_NOTE = /（[ぁ-んァ-ヶーゝゞ・]+）/g;
const TRAILING_KANA = /^(.+?)\s*（([ぁ-んァ-ヶーゝゞ・]+)）$/;

/**
 * 检索和去重共用的规范化：全半角统一、片假名转平假名、去掉空格和「・」「＊」。
 * 「コウハン」「こうはん」「かみむら まさし」「かみむら・まさし」都要能对上。
 */
export function normalizeWordsText(text: string): string {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60))
    .replace(/[\s・*]/g, "");
}

/** 去重键：词去掉读音括注后比较，「**降版**（こうはん）」和「降版」是同一个词。 */
export function wordsKey(term: string): string {
  return normalizeWordsText(term.replace(KANA_NOTE, ""));
}

// ── 单表读取 ────────────────────────────────────────────────────────────

const plainHead = (table: VizTable, index: number) => index >= 0 ? inlinePlainText(table.headRaw[index] ?? "").trim() : "";
const cellText = (cell: VizCell | undefined) => cell && !isBlankCell(cell) ? cell.text : "";
const INFER = /^推断[：（]/;
const SAME_AS_ABOVE = /^同上[。.]?$/;
const EDGE_PUNCTUATION = /^[\s；;、，,。]+|[\s；;、，,。]+$/g;

function linkKey(link: VizLink) {
  return `${link.chapterId}#${link.section ?? ""}`;
}

/** 纯文字，但分册双链（已做成 chip）和脚注号不算。 */
function textBesideLinks(tokens: InlineToken[]): string {
  return tokens.map((token) => {
    if (token.type === "footnote") return "";
    if (token.type === "wiki") return chapterIdOfTarget(token.target) ? "" : token.label;
    if (token.type === "text" || token.type === "code") return token.text;
    if (token.type === "link") return token.label;
    if (token.type === "image") return token.alt;
    return textBesideLinks(token.children);
  }).join("");
}

/** 「详见」格里去掉分册双链和脚注后剩下的字：「[[…|第 14 册]]；官网[^x]」→「官网」。 */
function refsRemainder(raw: string): string {
  return textBesideLinks(tokenizeInline(raw)).replace(/\s+/g, " ").replace(EDGE_PUNCTUATION, "").trim();
}

function tableEntries(table: VizTable, chapterId: string, preset: string | null) {
  const { at } = matchColumns(table.head, VIZ_TYPES.words.columns);
  const entries: WordsEntry[] = [];
  const refsLabel = plainHead(table, at.refs);
  // 「出处」格写「同上」是表里的省略；词卡单独拿出来看时不知道「上」是谁，写明是哪个词，分册双链也跟着上一行。
  // 不照抄上一行的文字：上一行的出处可能带着只属于那个词的说明。
  let previous = { term: "", links: [] as VizLink[] };
  table.rows.forEach((row, index) => {
    const refsCell = at.refs >= 0 && !isBlankCell(row[at.refs]) ? row[at.refs] : null;
    const refs = { text: refsCell ? refsRemainder(refsCell.raw) : "", links: refsCell?.links ?? [] };
    if (SAME_AS_ABOVE.test(refs.text) && !refs.links.length && previous.term) Object.assign(refs, { text: `同「${previous.term}」`, links: previous.links });
    previous = { term: cellText(row[at.term]), links: refs.links };
    const rawTerm = cellText(row[at.term]);
    const meaning = cellText(row[at.meaning]);
    if (!rawTerm || !meaning) return;
    // 词格里自带读音括注的（「虎ノ門（とらのもん）」），读音列空着时拿它当读音。
    const inline = rawTerm.match(TRAILING_KANA);
    const term = inline ? inline[1].trim() : rawTerm;
    const reading = cellText(row[at.reading]) || inline?.[2] || "";
    const example = cellText(row[at.example]);
    const tell = cellText(row[at.tell]);
    const links = new Map<string, VizLink>();
    const cells = [...row.filter((_, position) => position !== at.refs), { links: refs.links }];
    for (const cell of cells) for (const link of cell.links) if (link.chapterId && !links.has(linkKey(link))) links.set(linkKey(link), link);
    entries.push({
      id: `${chapterId}:${table.rowLines[index]}`, chapterId, line: table.rowLines[index], tableLine: table.line,
      key: wordsKey(term), term, reading, meaning,
      example: example ? { label: plainHead(table, at.example), text: example } : null,
      stage: splitTopLevel(cellText(row[at.stage])), stageLabel: plainHead(table, at.stage),
      misread: cellText(row[at.misread]),
      tell: tell ? { label: plainHead(table, at.tell), text: tell } : null,
      refs: refs.text ? { label: refsLabel, text: refs.text } : null,
      links: [...links.values()],
      h2: table.h2, h3: table.h3, h2Line: table.h2Line,
      preset, infer: INFER.test(meaning),
    });
  });
  return entries;
}

/** 一个 words 来源里的全部词条（含吸收的表），以及有几行、读出了几行。 */
export function wordsEntries(source: Pick<VizSource, "marker" | "tables" | "roles">, chapterId: string) {
  const preset = source.marker.params.preset || null;
  let rows = 0;
  const entries = source.tables.flatMap((table, index) => {
    rows += table.rows.length;
    // preset 只作用于标记所在那张表：吸收进来的表各有各的节，不该被算进「首周先记」。
    return tableEntries(table, chapterId, source.roles[index] === "marked" ? preset : null);
  });
  return { entries, rows };
}

export const build: VizBuild<WordsModel> = (source, ctx) => {
  const failed = vizSourceFailure(source);
  if (failed) return failed;
  const { entries, rows } = wordsEntries(source, ctx.chapterId);
  if (!rows) return { ok: false, reason: "表里没有数据行" };
  if (entries.length * 2 < rows) return { ok: false, reason: `词和意思都写了的行不到一半（${entries.length}/${rows}）` };
  const title = defaultVizTitle(source);
  const sample = [...new Set(entries.map((entry) => entry.term))].slice(0, 5).join("、");
  const misread = entries.filter((entry) => entry.misread).length;
  const summary = `${title ? `${title}：` : ""}${entries.length} 个词，例如${sample}${entries.length > 5 ? "等" : ""}${misread ? `；其中 ${misread} 个写了容易想成什么` : ""}。`;
  const skipped = rows - entries.length;
  return {
    ok: true,
    model: { chapterId: ctx.chapterId, entries, preset: source.marker.params.preset || null, markedLine: source.tables[0]?.line ?? -1 },
    summary,
    warnings: skipped ? [`${skipped} 行没有写词或意思，没有画成卡片`] : [],
  };
};

// ── 合并、检索、筛选 ─────────────────────────────────────────────────────

/** 按词去重：各字段取第一个非空值，来源册、分类、preset 全部保留。entries 的先后就是卡片的先后。 */
export function mergeWords(entries: readonly WordsEntry[]): WordsCard[] {
  const cards = new Map<string, WordsCard>();
  for (const entry of entries) {
    let card = cards.get(entry.key);
    if (!card) {
      card = {
        id: entry.id, key: entry.key, term: entry.term, reading: "", meaning: "", example: null, stage: [], stageLabel: "", misread: "", tell: null,
        refs: [], links: [], sources: [], categories: [], presets: [], infer: false, search: { term: "", readings: [], rest: "" },
      };
      cards.set(entry.key, card);
    }
    if (!card.reading) card.reading = entry.reading;
    if (!card.meaning) { card.meaning = entry.meaning; card.infer = entry.infer; }
    card.example ??= entry.example;
    if (!card.stage.length) { card.stage = entry.stage; card.stageLabel = entry.stageLabel; }
    if (!card.misread) card.misread = entry.misread;
    card.tell ??= entry.tell;
    const refs = entry.refs;
    if (refs && !card.refs.some((item) => item.label === refs.label && item.text === refs.text)) card.refs.push(refs);
    for (const link of entry.links) if (!card.links.some((item) => linkKey(item) === linkKey(link))) card.links.push(link);
    if (!card.sources.some((item) => item.chapterId === entry.chapterId)) card.sources.push({ chapterId: entry.chapterId, line: entry.line });
    if (!card.categories.some((item) => item.chapterId === entry.chapterId && item.h2Line === entry.h2Line && item.tableLine === entry.tableLine)) {
      card.categories.push({ chapterId: entry.chapterId, h2: entry.h2, h3: entry.h3, h2Line: entry.h2Line, tableLine: entry.tableLine });
    }
    if (entry.preset && !card.presets.includes(entry.preset)) card.presets.push(entry.preset);
  }
  for (const card of cards.values()) {
    card.search = {
      term: normalizeWordsText(card.term),
      readings: splitTopLevel(card.reading).map(normalizeWordsText).filter(Boolean),
      rest: normalizeWordsText([card.term, card.reading, card.meaning, card.example?.text, card.misread, card.tell?.text, ...card.stage, ...card.refs.map((item) => item.text)].filter(Boolean).join("\n")),
    };
  }
  return [...cards.values()];
}

/**
 * 检索：日语原词、读音、中文意思（以及例句、容易想成、怎么分辨）里含有查询词的卡。
 * 词或读音完全一致的排最前，其次是开头一致，再次是词或读音里含有，最后是只在意思等字段里出现的；同一档保持原顺序。
 */
export function searchWords<T extends Pick<WordsCard, "search">>(cards: readonly T[], query: string): T[] {
  const needle = normalizeWordsText(query);
  if (!needle) return [...cards];
  const ranked: { card: T; rank: number; order: number }[] = [];
  cards.forEach((card, order) => {
    const names = [card.search.term, ...card.search.readings];
    const rank = names.some((name) => name === needle) ? 0
      : names.some((name) => name.startsWith(needle)) ? 1
        : names.some((name) => name.includes(needle)) ? 2
          : card.search.rest.includes(needle) ? 3 : -1;
    if (rank >= 0) ranked.push({ card, rank, order });
  });
  return ranked.sort((left, right) => left.rank - right.rank || left.order - right.order).map((item) => item.card);
}

/** 主题页的筛选：全部、某个 preset、主册的某个 H2、另一册整册。 */
export type WordsFilter =
  | { kind: "all" }
  | { kind: "preset"; name: string }
  | { kind: "section"; chapterId: string; h2Line: number }
  | { kind: "chapter"; chapterId: string };

export function wordsFilterKey(filter: WordsFilter): string {
  if (filter.kind === "preset") return `preset:${filter.name}`;
  if (filter.kind === "section") return `section:${filter.chapterId}:${filter.h2Line}`;
  if (filter.kind === "chapter") return `chapter:${filter.chapterId}`;
  return "all";
}

export function matchesWordsFilter(card: Pick<WordsCard, "presets" | "categories">, filter: WordsFilter): boolean {
  if (filter.kind === "preset") return card.presets.includes(filter.name);
  if (filter.kind === "section") return card.categories.some((item) => item.chapterId === filter.chapterId && item.h2Line === filter.h2Line);
  if (filter.kind === "chapter") return card.categories.some((item) => item.chapterId === filter.chapterId);
  return true;
}

export type WordsFacets = {
  presets: string[];
  /** 主册（标了 hub 的那一册）按 H2 分；封面页（五分钟速读）上的表不单列，它的词由 preset 代表。 */
  sections: { chapterId: string; h2Line: number; label: string }[];
  /** 其余各册整册一个筛选。 */
  chapters: string[];
};

/**
 * 筛选项：preset、主册的各个 H2、其余各册。
 * 主册的 H2 是这一组词库的分类（稿件到版面、配信与电子版…）；别的册只是补充来源，整册一项就够，不把它的每一节都摊开。
 */
export function wordsFacets(cards: readonly WordsCard[], owner: { chapterId: string; content?: string }): WordsFacets {
  const presets: string[] = [];
  const sections = new Map<number, string>();
  const chapters: string[] = [];
  const pages = owner.content ? readingPages(owner.content) : [];
  const coverEnd = pages.length > 1 ? pages[1].start : -1;
  for (const card of cards) {
    for (const name of card.presets) if (!presets.includes(name)) presets.push(name);
    for (const category of card.categories) {
      if (category.chapterId !== owner.chapterId) {
        if (!chapters.includes(category.chapterId)) chapters.push(category.chapterId);
        continue;
      }
      const label = category.h2 ?? category.h3;
      if (!label || category.tableLine < coverEnd || sections.has(category.h2Line)) continue;
      sections.set(category.h2Line, label);
    }
  }
  return {
    presets,
    sections: [...sections].sort(([left], [right]) => left - right).map(([h2Line, label]) => ({ chapterId: owner.chapterId, h2Line, label })),
    chapters,
  };
}
