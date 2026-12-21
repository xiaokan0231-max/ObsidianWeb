import { tokenizeInline, inlinePlainText } from "./markdown-inline.ts";
import { collectFootnotes } from "./markdown-syntax.ts";
import { tableCells } from "./markdown-table.ts";
import { headingAnchor, headingPlainText, readingDocumentLines } from "./reading-document.ts";

/*
 * 分册按 H2 拆成小页。行号与 readingDocumentLines、正文渲染、目录扫描是同一套：
 * 标题 id（doc-h-<行号>）在分页和全文两种模式下一致，现有的 jump() 和 findHeadingBySection 照常可用。
 * 超长的节在笔记里拆，这里不自动按 H3 切：自动切出来的页没有作者定的标题，左栏和上下节按钮上读不懂。
 */

export type OnboardingSubheading = { id: string; text: string; line: number };

export type OnboardingPage = {
  /** 小节键＝H2 纯文本；同一册里重名的，第二个起加「（2）」「（3）」。 */
  key: string;
  title: string;
  /** 与全文模式相同的 doc-h-<行号>；没有 H2 的分册为空串。 */
  headingId: string;
  /** [start, end) 行区间。第一页从 0 开始：H1 和第一个 H2 之间的内容并入封面。 */
  start: number;
  end: number;
  /** 读者看得到的字数，不计空白、脚注定义和标记行；用来按比例分配阅读分钟。 */
  chars: number;
  tables: number;
  /** 独占一行的图。 */
  figures: number;
  subheadings: OnboardingSubheading[];
  /** 本页引用到的脚注，按整册编号排序；编号仍用 collectFootnotes 对全册的结果。 */
  footnoteIds: string[];
};

export type OnboardingHeading = { id: string; text: string; level: 2 | 3 | 4; line: number };

const FENCE = /^(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.+)/;
const SEPARATOR_CELL = /^:?-+:?$/;
const FOOTNOTE_REFERENCE = /\[\^([^\]\s]+)\](?!:)/g;

type LineInfo = { fence: boolean; heading: { level: number; text: string } | null };

/** 与 scanReadingHeadings 同一套判定：围栏里、引用里的 # 不是标题；第一个 H1 是题名，之后的 H1 按 H2 显示。 */
function classifyLines(lines: string[]): LineInfo[] {
  let fence = "";
  let seenTitle = false;
  return lines.map((line) => {
    const marker = line.trimStart().match(FENCE)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = "";
      return { fence: true, heading: null };
    }
    if (fence) return { fence: true, heading: null };
    if (line.startsWith(">")) return { fence: false, heading: null };
    const heading = line.match(HEADING);
    if (!heading) return { fence: false, heading: null };
    const level = heading[1].length;
    if (level === 1 && !seenTitle) { seenTitle = true; return { fence: false, heading: { level: 1, text: headingPlainText(heading[2]) } }; }
    return { fence: false, heading: { level: level === 1 ? 2 : level, text: headingPlainText(heading[2]) } };
  });
}

function isSeparatorRow(line: string) {
  const cells = tableCells(line);
  return cells.length > 0 && cells.every((cell) => SEPARATOR_CELL.test(cell.trim()));
}

/** 一行里读者看得到的字：去掉块级记号，再按行内切分取纯文字。 */
function visibleChars(line: string): number {
  let text = line;
  if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(text)) return 0;
  if (text.startsWith("|")) {
    if (isSeparatorRow(text)) return 0;
    text = tableCells(text).map((cell) => inlinePlainText(cell.trim())).join("");
    return [...text.replace(/\s+/g, "")].length;
  }
  text = text
    .replace(/^(>\s?)+/, "")
    .replace(/^\[![\w-]+\][+-]?\s*/, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "");
  return [...inlinePlainText(text).replace(/\s+/g, "")].length;
}

/** 同一册里重名的节加序号，地址和左栏才分得开。 */
function uniqueKey(base: string, used: Set<string>) {
  let key = base;
  for (let order = 2; used.has(key); order += 1) key = `${base}（${order}）`;
  used.add(key);
  return key;
}

export function readingPages(content: string): OnboardingPage[] {
  const lines = readingDocumentLines(content);
  const info = classifyLines(lines);
  const footnotes = collectFootnotes(lines);
  const starts = info.flatMap((entry, index) => entry.heading?.level === 2 ? [index] : []);
  const titleLine = info.findIndex((entry) => entry.heading?.level === 1);
  const used = new Set<string>();
  // 没有 H2 的分册（写到一半的稿）整册算一页，不能让阅读器无页可翻。
  const bounds = starts.length ? starts.map((start, index) => ({ heading: start, start: index === 0 ? 0 : start, end: starts[index + 1] ?? lines.length })) : [{ heading: -1, start: 0, end: lines.length }];
  return bounds.map(({ heading, start, end }) => {
    const title = heading >= 0 ? info[heading].heading!.text : titleLine >= 0 ? info[titleLine].heading!.text : "";
    let chars = 0;
    let tables = 0;
    let figures = 0;
    const subheadings: OnboardingSubheading[] = [];
    const referenced = new Set<string>();
    for (let index = start; index < end; index += 1) {
      const line = lines[index];
      const entry = info[index];
      if (entry.fence) {
        // 围栏行本身不算字，里面的代码读者看得到。
        if (!FENCE.test(line.trimStart())) chars += [...line.replace(/\s+/g, "")].length;
        continue;
      }
      if (footnotes.skip.has(index) || index === titleLine) continue;
      chars += visibleChars(line);
      if (entry.heading?.level === 3) subheadings.push({ id: headingAnchor(index), text: entry.heading.text, line: index });
      // 渲染器把连续的「|」行合成一张表，被空行、引用、脚注定义打断就是下一张。
      if (line.startsWith("|") && !lines[index - 1]?.startsWith("|")) tables += 1;
      else if (!line.startsWith("|") && !line.startsWith(">") && !entry.heading) {
        const lone = tokenizeInline(line.trim());
        if (lone.length === 1 && lone[0].type === "image") figures += 1;
      }
      for (const match of line.replace(/`[^`]+`/g, "").matchAll(FOOTNOTE_REFERENCE)) {
        if (footnotes.numbers.has(match[1])) referenced.add(match[1]);
      }
    }
    return {
      // 没有 H2 时题名只是显示用的，键留空：空键就是封面，地址里也不带后缀。
      key: heading >= 0 ? uniqueKey(title, used) : "",
      title,
      headingId: heading >= 0 ? headingAnchor(heading) : "",
      start, end, chars, tables, figures, subheadings,
      footnoteIds: [...referenced].sort((left, right) => footnotes.numbers.get(left)! - footnotes.numbers.get(right)!),
    };
  });
}

/**
 * 小节链接可能指向 H3、H4（例如跨册链接到某个小标题），阅读器要先知道它落在哪一页。
 * 范围比 scanReadingHeadings 宽一级：目录只列到 H3，定位要到 H4。
 */
export function locatableHeadings(content: string): OnboardingHeading[] {
  const info = classifyLines(readingDocumentLines(content));
  return info.flatMap((entry, line): OnboardingHeading[] => {
    const level = entry.heading?.level;
    if (level !== 2 && level !== 3 && level !== 4) return [];
    return [{ id: headingAnchor(line), text: entry.heading!.text, level, line }];
  });
}

/** 每页分钟＝整册分钟按可见字数分摊，至少 1 分钟：短页写 0 分钟会被读成「可以跳过」。 */
export function pageMinutes(pages: readonly Pick<OnboardingPage, "chars">[], studyMinutes: number): number[] {
  const total = pages.reduce((sum, page) => sum + page.chars, 0);
  const minutes = Number.isFinite(studyMinutes) && studyMinutes > 0 ? studyMinutes : 0;
  return pages.map((page) => Math.max(1, total ? Math.round(minutes * page.chars / total) : 0));
}

/** 行号落在哪一页；不在任何一页里时返回 -1。 */
export function pageIndexForLine(pages: readonly Pick<OnboardingPage, "start" | "end">[], line: number): number {
  return pages.findIndex((page) => line >= page.start && line < page.end);
}

/** 按小节键找页；空键是封面。 */
export function pageIndexForKey(pages: readonly Pick<OnboardingPage, "key">[], key: string | null | undefined): number {
  if (!key) return pages.length ? 0 : -1;
  return pages.findIndex((page) => page.key === key);
}

/**
 * 「短名：副题」→ 两段。左栏、总览、上下册按钮放短名，册头和主题页卡片放副题。
 * 只认全角「：」：标题里的半角冒号多半是时刻（13:45），不能从那里切开。
 */
export function shortTitle(title: string): { short: string; subtitle: string } {
  const trimmed = title.trim();
  const cut = trimmed.indexOf("：");
  if (cut <= 0) return { short: trimmed, subtitle: "" };
  return { short: trimmed.slice(0, cut).trim(), subtitle: trimmed.slice(cut + 1).trim() };
}
