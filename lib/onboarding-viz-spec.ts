import { inlinePlainText, tokenizeInline, type InlineToken } from "./markdown-inline.ts";
import { tableCells } from "./markdown-table.ts";
import { stripFrontmatter } from "./notes.ts";
import { headingPlainText, readingDocumentLines } from "./reading-document.ts";

/*
 * 入职分册里的可视化标记：表格上方一行 Obsidian 里看不见的 `<!-- viz:类型 参数 -->`。
 * 标记只写「怎么画」，事实全部在可见的表格里；页面从表格派生图，认不出就退回原表。
 *
 * 这里只做三件事：扫出标记和它管的表、按列名认列、查结构。具体怎么画由 lib/onboarding-viz/<类型>.ts 的 build 决定。
 * 页面（阅读器、主题页）和 vault:check 用的是同一份扫描结果：两边各写一套，迟早一边认、一边不认。
 */

// ── 类型 ────────────────────────────────────────────────────────────────

/** 单元格里的双链。chapterId 只在指向入职分册时有值，可以直接交给阅读器打开。 */
export type VizLink = { target: string; section: string | null; label: string; chapterId: string | null };
/** raw 是原文（去掉首尾空白），text 是读者看到的纯文字（脚注号、加粗记号已去掉）。 */
export type VizCell = { raw: string; text: string; links: VizLink[] };

export type VizTable = {
  /** 表头所在行（readingDocumentLines 的行号，和正文渲染的 tableStart 相同）。 */
  line: number;
  /** 表格之后的第一行。 */
  end: number;
  /** 规范化后的表头，用来认列；headRaw 是原文，显示用。 */
  head: string[];
  headRaw: string[];
  /** 数据行，已补齐到表头的列数；不含分隔行。 */
  rows: VizCell[][];
  rowLines: number[];
  /** 表格上方最近的 H2、H3 的纯文字；H3 只认同一个 H2 里的。没有就是 null，行号为 -1。 */
  h2: string | null;
  h3: string | null;
  h2Line: number;
  h3Line: number;
  /** 第二行是不是分隔行。不是时渲染器仍把第一行当表头，但 Obsidian 不认它是表。 */
  separator: boolean;
};

export type VizMarker = {
  type: string;
  /** 单词形式的参数，例如 cover、hub、infer。 */
  flags: string[];
  /** key=value 形式的参数，引号已去掉。hub=side 在这里（params.hub），单写的 hub 在 flags。 */
  params: Record<string, string>;
  line: number;
  /** 管的那张表的表头行；后面不是表时为 -1。 */
  tableLine: number;
  /** 标记原文，报错时引用。 */
  text: string;
  /** 标记块里排第一的标记决定原位怎么画，其余的只用于封面和主题页。 */
  inline: boolean;
};

/** marked：标记下面那张；absorbed：scope=chapter 吸收的；joined：join=next 拼进来的。 */
export type VizTableRole = "marked" | "absorbed" | "joined";
export type VizCompanion = { marker: VizMarker; table: VizTable; error: string | null };
/** join=next 拼好的整张表；unmatched 是两边对不上、单独成行的行名。 */
export type VizJoin = { table: VizTable; unmatched: string[] };

export type VizSource = {
  marker: VizMarker;
  /** 第一张是标记下面的表；吸收的、拼进来的依次在后。 */
  tables: VizTable[];
  /** 与 tables 一一对应。 */
  roles: VizTableRole[];
  companions: VizCompanion[];
  joined: VizJoin | null;
  /** 结构上就画不了时的原因（类型、参数、缺列、重复 cover、找不到主表…）。页面显示原表加这一句。 */
  error: string | null;
};

export type VizBuildContext = {
  chapterId: string;
  /** 本册短名；io 中间那块的名字。 */
  chapterShort?: string;
  /** 日本时间的今天，YYYY-MM-DD。 */
  today: string;
  /** 主笔记「时间节点」，标题已是纯文字。 */
  milestones: readonly { date: string; title: string }[];
};

export type VizBuildFailure = { ok: false; reason: string };
export type VizBuildResult<M> = { ok: true; model: M; summary: string; warnings: string[] } | VizBuildFailure;
export type VizBuild<M> = (source: VizSource, ctx: VizBuildContext) => VizBuildResult<M>;

// ── 类型注册表 ──────────────────────────────────────────────────────────

export type VizColumnSpec = { names: readonly string[]; required: boolean };

export type VizTypeSpec = {
  /** 角色 → 可用的列名（规范化后全等比较）。matrix 这类按位置认列的写 null。 */
  columns: Readonly<Record<string, VizColumnSpec>> | null;
  /** 按位置认列时至少要几列。 */
  minColumns?: number;
  /** 附表（companion）绑定的主表类型。 */
  companionOf?: string;
  /**
   * 正文原位怎么画：draw＝标记下面那张换成图（吸收的表跟着进图）；
   * each＝标记的和吸收的每张表各画一张；table＝照原表显示（图只在封面和主题页）。
   */
  inline: "draw" | "each" | "table";
  /** 主题页主图占满 12 栏。 */
  wide?: boolean;
  /** 能不能用 scope=chapter、join=next。 */
  scope?: boolean;
  join?: boolean;
  /** 类型专用的 key=value 参数，以及其中必填的。 */
  params?: readonly string[];
  requiredParams?: readonly string[];
};

const col = (names: readonly string[], required = false): VizColumnSpec => ({ names, required });

/**
 * 第一批 8 种主图和 4 种附表。列名以标记契约为准；新增类型照同一机制往后加。
 * io 的线上文字多认一个「是什么」：已有分册的进出表用的就是这个列名，契约列的几个名字它都没用。
 */
export const VIZ_TYPES = {
  stations: { columns: { station: col(["站"], true), products: col(["对应产品"], true), who: col(["谁在操作"]), output: col(["产出什么"]), words: col(["可能听到的词"]) }, inline: "draw" },
  "stations-extra": { columns: { route: col(["路线"], true), from: col(["从"], true), to: col(["到"], true), note: col(["说明"]) }, inline: "table", companionOf: "stations" },
  io: { columns: { direction: col(["方向"], true), peer: col(["对方"], true), label: col(["传什么", "内容", "送的是什么", "送来什么", "什么时候", "是什么"]) }, inline: "draw" },
  day: { columns: { who: col(["对象"], true), phase: col(["阶段"], true), start: col(["开始"], true), end: col(["结束"], true), basis: col(["依据"]) }, inline: "draw", params: ["me"] },
  "day-events": { columns: { time: col(["时刻"], true), what: col(["在做什么"], true) }, inline: "table", companionOf: "day" },
  waffle: { columns: { name: col(["报社", "报纸"], true), tier: col(["证据档"], true) }, inline: "table", scope: true },
  "waffle-legend": { columns: { tier: col(["档"], true), basis: col(["依据"]), count: col(["家数"]), reach: col(["能说到哪一步"]) }, inline: "table", companionOf: "waffle" },
  calendar: { columns: { date: col(["日期"], true), paper: col(["报纸"], true), kind: col(["类型"], true), note: col(["说明"]) }, inline: "draw", params: ["from", "to"], requiredParams: ["from", "to"] },
  timeline: {
    columns: { time: col(["年月", "时间", "年"], true), event: col(["事件", "事情", "经历", "公开的经历", "发生了什么"], true), kind: col(["类型"]), note: col(["备注", "补充", "记在哪里"]), next: col(["接着读"]) },
    inline: "each", scope: true,
  },
  words: {
    columns: {
      term: col(["語句", "词", "名称", "部位", "听到的词"], true), meaning: col(["中文意思", "意思", "是什么", "是谁", "在报社里是", "是谁的什么"], true),
      reading: col(["読み", "读法"]), example: col(["同事可能这样说", "例子"]), stage: col(["在哪一环"]), refs: col(["详见", "出处", "对应自家"]),
      misread: col(["容易想成"]), tell: col(["怎么分辨", "和系统的关系"]),
    },
    inline: "each", scope: true, wide: true, params: ["preset"],
  },
  matrix: { columns: null, minColumns: 2, inline: "draw", join: true },
  "matrix-legend": { columns: null, minColumns: 1, inline: "table", companionOf: "matrix" },
} as const satisfies Record<string, VizTypeSpec>;

export type VizTypeName = keyof typeof VIZ_TYPES;
export const VIZ_TYPE_NAMES = Object.keys(VIZ_TYPES) as VizTypeName[];
/** 有自己 build 的主图类型；附表只作为主图的输入。 */
export const VIZ_MAIN_TYPES = ["stations", "io", "day", "waffle", "calendar", "timeline", "words", "matrix"] as const satisfies readonly VizTypeName[];
export type VizMainType = typeof VIZ_MAIN_TYPES[number];

const COMMON_FLAGS = ["cover", "hub", "infer"];
const COMMON_PARAMS = ["hub", "scope", "join", "title"];
const COMPANION_FLAGS = ["infer"];
const COMPANION_PARAMS = ["title"];

export function vizType(type: string): VizTypeSpec | null {
  return Object.hasOwn(VIZ_TYPES, type) ? (VIZ_TYPES as Record<string, VizTypeSpec>)[type] : null;
}

// ── 列名与单元格 ────────────────────────────────────────────────────────

const KANA_NOTE = /（[ぁ-んァ-ヶーゝゞ・]+）/g;
const TRAILING_NOTE = /\s*（[^（）]*）\s*$/;

/**
 * 表头 → 用来比对的列名：去掉脚注号、加粗和反引号，去掉读音括注，再去掉末尾的全角括注。
 * 「可能听到的词（推断）」「时刻（示意）」这类括注是写给读者的提醒，不该让列认不出来。
 */
export function normalizeHeader(raw: string): string {
  let text = raw.replace(/\[\^[^\]\s]+\]/g, "").replace(/\*\*/g, "").replace(/`/g, "").replace(KANA_NOTE, "").trim();
  while (TRAILING_NOTE.test(text)) text = text.replace(TRAILING_NOTE, "").trim();
  return text;
}

/**
 * 按角色认列：每个角色取表头里最靠左、名字在名单里的一列，一列只归一个角色。
 * 没认到的角色是 -1；必需角色没认到时，missing 里写它的第一个列名（给读者看的原因）。
 */
export function matchColumns<R extends string>(head: readonly string[], columns: Readonly<Record<R, VizColumnSpec>>) {
  const normalized = head.map(normalizeHeader);
  const taken = new Set<number>();
  const at = {} as Record<R, number>;
  const missing: string[] = [];
  for (const role of Object.keys(columns) as R[]) {
    const spec = columns[role];
    const index = normalized.findIndex((name, position) => !taken.has(position) && spec.names.includes(name));
    at[role] = index;
    if (index >= 0) taken.add(index);
    else if (spec.required) missing.push(spec.names[0]);
  }
  const rest = normalized.flatMap((_, position) => taken.has(position) ? [] : [position]);
  return { at, missing, rest };
}

/** 这张表能不能当作该类型的输入：必需列都在，按位置认列的列数够。 */
export function tableFits(table: Pick<VizTable, "head">, type: string): boolean {
  return columnProblem(table, type) === null;
}

function columnProblem(table: Pick<VizTable, "head">, type: string): string | null {
  const spec = vizType(type);
  if (!spec) return null;
  if (!spec.columns) {
    const min = spec.minColumns ?? 1;
    return table.head.length >= min ? null : `至少要 ${min} 列`;
  }
  const { missing } = matchColumns(table.head, spec.columns);
  return missing.length ? `缺${missing.map((name) => `「${name}」`).join("")}列` : null;
}

/**
 * 没被吸收的表是不是「差一点就合」：认到了至少一个必需列，却没认全。返回缺列说明，否则 null。
 * 这种表多半是表头写错了一个字（「年月」写成「年份」、「語句」写成简体）；不报的话它会悄悄从合成图里掉出去，
 * 它所在标题写的条数也不再比对。一个必需列都没认到的表是别的表，不报，免得把正文里的普通表格都拦下来。
 */
function nearMissProblem(table: Pick<VizTable, "head">, type: string): string | null {
  const columns = vizType(type)?.columns;
  if (!columns) return null;
  const { at, missing } = matchColumns(table.head, columns);
  const hit = Object.entries(columns).some(([role, column]) => column.required && at[role] >= 0);
  return hit && missing.length ? `缺${missing.map((name) => `「${name}」`).join("")}列` : null;
}

/** 双链文件名以「入职分册_」开头的就是分册：文件名在一套入职准备里唯一，目录可能会挪。 */
export function chapterIdOfTarget(target: string): string | null {
  const name = (target.split("/").at(-1) ?? "").replace(/\.md$/, "").trim();
  return /^入职分册_/.test(name) ? name : null;
}

function wikiLinks(tokens: InlineToken[]): VizLink[] {
  return tokens.flatMap((token): VizLink[] => {
    if (token.type === "wiki") return [{ target: token.target.trim(), section: token.section?.trim() || null, label: token.label, chapterId: chapterIdOfTarget(token.target) }];
    if (token.type === "strong" || token.type === "em" || token.type === "del" || token.type === "mark") return wikiLinks(token.children);
    return [];
  });
}

export function vizCell(raw: string): VizCell {
  const trimmed = raw.trim();
  return { raw: trimmed, text: inlinePlainText(trimmed).trim(), links: wikiLinks(tokenizeInline(trimmed)) };
}

/** 一组格子里第一个指向分册的双链（io 的节点、matrix 的行头都按这个找可点的目标）。 */
export function firstChapterLink(cells: readonly (VizCell | undefined)[]): VizLink | null {
  for (const cell of cells) {
    const link = cell?.links.find((item) => item.chapterId);
    if (link) return link;
  }
  return null;
}

/** 「—」和空格子是「没有」，不是 0，也不是一个叫「—」的值。 */
export function isBlankCell(cell: VizCell | string | undefined): boolean {
  const text = typeof cell === "string" ? cell : cell?.text ?? "";
  return /^[\s—–―\-－]*$/.test(text);
}

const OPENERS = "（(「『【〔";
const CLOSERS = "）)」』】〕";

/** 按分隔符切，括号和引号里的分隔符不算：「标签（AWS、GCP）、实测」是两段，不是三段。 */
export function splitTopLevel(text: string, separator = "、"): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (OPENERS.includes(char)) depth += 1;
    else if (CLOSERS.includes(char) && depth > 0) depth -= 1;
    if (char === separator && depth === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** 「推断（AWS）」→ 正文和末尾括注。括注是悬停里的附注。 */
export function splitTrailingNote(text: string): { main: string; note: string } {
  const match = text.trim().match(/^(.*?)\s*[（(]([^（）()]*)[）)]$/);
  return match && match[1] ? { main: match[1].trim(), note: match[2].trim() } : { main: text.trim(), note: "" };
}

/** 文字开头匹配的是哪一档：取最长的那个名字，「标签」和「标签外」不会互相吃掉。没有匹配时 -1。 */
export function prefixTier(text: string, names: readonly string[]): number {
  const value = text.trim();
  let best = -1;
  names.forEach((name, index) => {
    const candidate = name.trim();
    if (candidate && value.startsWith(candidate) && (best < 0 || candidate.length > names[best].trim().length)) best = index;
  });
  return best;
}

/**
 * 标题末尾手写的数：「建设、住宅：7 家」「テスト社的 24 条」。
 * 派生的数由图来算，标题里已经写了的拿来比对，对不上就提示，不再相信手写的那个。
 */
export function statedCount(title: string, unit: "家" | "条"): { name: string; count: number | null } {
  const pattern = unit === "家" ? /[：:]?\s*(\d+)\s*家\s*$/ : /的?\s*(\d+)\s*条\s*$/;
  const match = title.match(pattern);
  return match ? { name: title.slice(0, match.index).trim(), count: Number(match[1]) } : { name: title.trim(), count: null };
}

// ── 标记 ────────────────────────────────────────────────────────────────

const MARKER = /^<!--\s*viz:([a-z][a-z-]*)((?:\s+\S+)*)\s*-->$/;
const LOOKS_LIKE_MARKER = /^<!--\s*viz\b/i;
const FENCE = /^(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.+)/;
const SEPARATOR_CELL = /^:?-+:?$/;

export function isCoverMarker(marker: Pick<VizMarker, "flags">) {
  return marker.flags.includes("cover");
}

/** main＝主题页主图位，side＝副图位。 */
export function hubSlot(marker: Pick<VizMarker, "flags" | "params">): "main" | "side" | null {
  if (marker.params.hub === "side") return "side";
  return marker.flags.includes("hub") ? "main" : null;
}

function paramTokens(source: string): string[] | null {
  const tokens: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of source) {
    if (char === "\"") quoted = !quoted;
    if (!quoted && /\s/.test(char)) {
      if (current) tokens.push(current);
      current = "";
    } else current += char;
  }
  if (current) tokens.push(current);
  return quoted ? null : tokens;
}

function realDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  // 2 月 30 日这类日期会被顺延成 3 月，按回写的字符串比对才认得出来。
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** 一行标记 → 类型和参数。只解析写法；参数合不合这个类型由 markerProblems 查。不是标记时返回 null。 */
export function parseVizMarker(line: string): { type: string; flags: string[]; params: Record<string, string>; problems: string[] } | null {
  const match = line.trim().match(MARKER);
  if (!match) return null;
  const problems: string[] = [];
  const flags: string[] = [];
  const params: Record<string, string> = {};
  const tokens = paramTokens(match[2]);
  if (!tokens) problems.push("引号没有配对");
  for (const token of tokens ?? []) {
    const pair = token.match(/^([a-z][a-z-]*)=(.*)$/);
    if (pair) {
      const quoted = pair[2].match(/^"([^"]*)"$/);
      if (!quoted && pair[2].includes("\"")) { problems.push(`看不懂「${token}」`); continue; }
      if (Object.hasOwn(params, pair[1])) problems.push(`「${pair[1]}」写了两次`);
      params[pair[1]] = quoted ? quoted[1] : pair[2];
    } else if (/^[a-z][a-z-]*$/.test(token)) {
      if (flags.includes(token)) problems.push(`「${token}」写了两次`);
      else flags.push(token);
    } else problems.push(`看不懂「${token}」`);
  }
  return { type: match[1], flags, params, problems };
}

/** 参数是否合这个类型。附表只能写 title、infer：封面、主题页和吸收都是主图的事。 */
function markerProblems(marker: Pick<VizMarker, "type" | "flags" | "params">, spec: VizTypeSpec): string[] {
  const problems: string[] = [];
  const companion = Boolean(spec.companionOf);
  const flags = companion ? COMPANION_FLAGS : COMMON_FLAGS;
  const keys = [...(companion ? COMPANION_PARAMS : COMMON_PARAMS), ...(spec.params ?? [])];
  for (const flag of marker.flags) {
    if (!flags.includes(flag)) problems.push(companion && COMMON_FLAGS.includes(flag) ? `${marker.type} 是附表，不能写 ${flag}` : `不认识的参数「${flag}」`);
  }
  for (const [key, value] of Object.entries(marker.params)) {
    if (!keys.includes(key)) { problems.push(companion && COMMON_PARAMS.includes(key) ? `${marker.type} 是附表，不能写 ${key}=` : `不认识的参数「${key}=」`); continue; }
    if (!value) { problems.push(`${key}= 后面没有写值`); continue; }
    if (key === "hub" && value !== "side") problems.push("hub 只能单写，或写成 hub=side");
    if (key === "scope" && value !== "chapter") problems.push("scope 只能写成 scope=chapter");
    if (key === "join" && value !== "next") problems.push("join 只能写成 join=next");
    if (key === "scope" && !spec.scope) problems.push(`${marker.type} 不能用 scope=chapter`);
    if (key === "join" && !spec.join) problems.push(`${marker.type} 不能用 join=next`);
    if ((key === "from" || key === "to") && !realDate(value)) problems.push(`${key}= 要写成真实存在的 YYYY-MM-DD`);
  }
  if (marker.flags.includes("hub") && Object.hasOwn(marker.params, "hub")) problems.push("hub 和 hub=side 只能写一个");
  for (const key of spec.requiredParams ?? []) if (!marker.params[key]) problems.push(`${marker.type} 要写 ${key}=`);
  const { from, to } = marker.params;
  if (from && to && realDate(from) && realDate(to) && from > to) problems.push("from= 不能晚于 to=");
  return problems;
}

// ── 扫描 ────────────────────────────────────────────────────────────────

type Scan = { sources: VizSource[]; companions: VizCompanion[]; issues: string[] };

const markerIssue = (marker: Pick<VizMarker, "text">, problem: string) => `可视化标记 \`${marker.text}\`：${problem}`;

function buildTable(lines: string[], start: number, end: number, heading: Pick<VizTable, "h2" | "h3" | "h2Line" | "h3Line">): VizTable {
  const headRaw = tableCells(lines[start]).map((cell) => cell.trim());
  const rows: VizCell[][] = [];
  const rowLines: number[] = [];
  let separator = false;
  for (let index = start + 1; index < end; index += 1) {
    const cells = tableCells(lines[index]);
    // 与渲染器同一条规则：只有紧跟表头、列数相同、每格都是横线的那一行才是分隔行。
    if (!separator && index === start + 1 && cells.length === headRaw.length && cells.every((cell) => SEPARATOR_CELL.test(cell.trim()))) {
      separator = true;
      continue;
    }
    rows.push(Array.from({ length: Math.max(headRaw.length, cells.length) }, (_, position) => vizCell(cells[position] ?? "")));
    rowLines.push(index);
  }
  return { line: start, end, head: headRaw.map(normalizeHeader), headRaw, rows, rowLines, separator, ...heading };
}

/** 按第一列的纯文字横向拼两张表；对不上的行单独成一行，另一边留空。 */
export function joinTables(left: VizTable, right: VizTable): VizJoin {
  const blank = (count: number) => Array.from({ length: Math.max(0, count) }, () => vizCell(""));
  const leftWidth = left.head.length;
  const rightWidth = right.head.length;
  const name = (row: VizCell[]) => row[0]?.text ?? "";
  // 同名的行按出现顺序一一配对，右边多出来的同名行也要留下，不能被前一个吞掉。
  const used = new Set<number>();
  const unmatched: string[] = [];
  const rows: VizCell[][] = [];
  const rowLines: number[] = [];
  left.rows.forEach((row, index) => {
    const partner = right.rows.findIndex((candidate, position) => !used.has(position) && name(candidate) === name(row));
    if (partner < 0) unmatched.push(name(row));
    else used.add(partner);
    rows.push([...row.slice(0, leftWidth), ...(partner < 0 ? blank(rightWidth - 1) : right.rows[partner].slice(1, rightWidth))]);
    rowLines.push(left.rowLines[index]);
  });
  right.rows.forEach((row, index) => {
    if (used.has(index)) return;
    unmatched.push(name(row));
    rows.push([row[0] ?? vizCell(""), ...blank(leftWidth - 1), ...row.slice(1, rightWidth)]);
    rowLines.push(right.rowLines[index]);
  });
  return {
    table: { ...left, end: right.end, head: [...left.head, ...right.head.slice(1)], headRaw: [...left.headRaw, ...right.headRaw.slice(1)], rows, rowLines },
    unmatched,
  };
}

function scanDocument(content: string): Scan {
  const raw = stripFrontmatter(content).split("\n");
  const lines = readingDocumentLines(content);
  const issues: string[] = [];
  const tables: VizTable[] = [];
  const markers: { line: number; text: string }[] = [];
  const heading: Pick<VizTable, "h2" | "h3" | "h2Line" | "h3Line"> = { h2: null, h3: null, h2Line: -1, h3Line: -1 };
  let fence = "";
  let seenTitle = false;
  let tableStart = -1;
  let tableHeading = heading;
  const flushTable = (end: number) => {
    if (tableStart >= 0) tables.push(buildTable(lines, tableStart, end, tableHeading));
    tableStart = -1;
  };
  lines.forEach((line, index) => {
    const fenceMarker = line.trimStart().match(FENCE)?.[1];
    if (fenceMarker) {
      flushTable(index);
      if (!fence) fence = fenceMarker;
      else if (fenceMarker[0] === fence[0] && fenceMarker.length >= fence.length) fence = "";
      return;
    }
    if (fence) return;
    // 和渲染器一样：连续的「|」行是一张表，被别的行打断就结束。
    if (line.startsWith("|")) {
      if (tableStart < 0) { tableStart = index; tableHeading = { ...heading }; }
      return;
    }
    flushTable(index);
    const source = raw[index].trim();
    if (LOOKS_LIKE_MARKER.test(source)) {
      if (line.trim()) issues.push(`可视化标记要独占一行：${source.slice(0, 40)}`);
      else if (!MARKER.test(source)) issues.push(`可视化标记写法不对，要写成 <!-- viz:类型 参数 -->：${source.slice(0, 40)}`);
      else markers.push({ line: index, text: source });
      return;
    }
    if (line.startsWith(">")) return;
    const match = line.match(HEADING);
    if (!match) return;
    const level = match[1].length;
    if (level === 1 && !seenTitle) { seenTitle = true; return; }
    if (level <= 2) Object.assign(heading, { h2: headingPlainText(match[2]), h2Line: index, h3: null, h3Line: -1 });
    else if (level === 3) Object.assign(heading, { h3: headingPlainText(match[2]), h3Line: index });
  });
  flushTable(lines.length);
  const tableAt = new Map(tables.map((table) => [table.line, table]));

  // 连续的标记行组成一个标记块；块后最多空一行，下一行必须是表头。
  type Entry = { marker: VizMarker; table: VizTable; spec: VizTypeSpec | null; problems: string[] };
  const entries: Entry[] = [];
  for (let first = 0; first < markers.length;) {
    let last = first;
    while (markers[last + 1]?.line === markers[last].line + 1) last += 1;
    const block = markers.slice(first, last + 1);
    first = last + 1;
    const begin = block[0].line;
    const after = block.at(-1)!.line + 1;
    const table = tableAt.get(raw[after]?.trim() ? after : after + 1) ?? null;
    if (begin > 0 && raw[begin - 1].trim()) issues.push(markerIssue(block[0], "标记块前面要空一行"));
    block.forEach((item, order) => {
      const parsed = parseVizMarker(item.text)!;
      const marker: VizMarker = { type: parsed.type, flags: parsed.flags, params: parsed.params, line: item.line, tableLine: table?.line ?? -1, text: item.text, inline: order === 0 };
      if (!table) { issues.push(markerIssue(marker, "下面不是表格（标记和表头之间最多空一行）")); return; }
      if (order === 0 && !table.separator) issues.push(markerIssue(marker, "下面那张表的第二行要是分隔行 |---|"));
      const spec = vizType(marker.type);
      const problems = [...parsed.problems];
      if (!spec) problems.push(`不认识的图种「${marker.type}」`);
      else {
        problems.push(...markerProblems(marker, spec));
        const missing = columnProblem(table, marker.type);
        if (missing) problems.push(missing);
      }
      entries.push({ marker, table, spec, problems });
    });
  }

  const marked = new Set(entries.map((entry) => entry.table.line));
  const mains = entries.filter((entry) => !entry.spec?.companionOf);
  const sources = mains.map((entry): VizSource => ({ marker: entry.marker, tables: [entry.table], roles: ["marked"], companions: [], joined: null, error: null }));
  const problemsOf = new Map(sources.map((source, index) => [source, mains[index].problems]));

  // 一册只有一个封面位；主题页主图按组唯一，同一册里重复必然也重复。
  for (const [test, label] of [[isCoverMarker, "一册只能有一张封面图（cover）"], [(marker: VizMarker) => hubSlot(marker) === "main", "一册只能有一张主题页主图（hub）"]] as const) {
    sources.filter((source) => test(source.marker)).slice(1).forEach((source) => problemsOf.get(source)!.push(label));
  }

  // me= 只能写表里已有的名字：标记不写事实。
  for (const source of sources) {
    const me = source.marker.type === "day" ? source.marker.params.me : undefined;
    if (!me) continue;
    const who = matchColumns(source.tables[0].head, VIZ_TYPES.day.columns).at.who;
    if (who >= 0 && !source.tables[0].rows.some((row) => row[who]?.text === me)) problemsOf.get(source)!.push(`me=「${me}」在「对象」列里找不到`);
  }

  // join=next：同一个 H2 里紧接着的下一张表，它自己不能带标记，两张表之间也只能是空行。
  const taken = new Set<number>();
  for (const source of sources) {
    if (source.marker.params.join !== "next" || !vizType(source.marker.type)?.join) continue;
    const own = source.tables[0];
    const next = tables.find((table) => table.line > own.line);
    if (!next || next.h2Line !== own.h2Line) { problemsOf.get(source)!.push("join=next 在同一节里找不到下一张表"); continue; }
    if (marked.has(next.line)) { problemsOf.get(source)!.push("join=next 的下一张表自己带了标记"); continue; }
    // 两张表拼成一张图后，夹在中间的文字（例如给第二张表起的小标题）没有地方放：
    // 图视图里它孤零零挂在合成图下面，表视图里又跑到它要标注的那张表后面。lines 里注释已是空行，看不见的不算。
    const between = lines.slice(own.end, next.line).find((line) => line.trim());
    if (between !== undefined) {
      problemsOf.get(source)!.push(`join=next 的两张表之间不能有正文（「${inlinePlainText(between.trim()).slice(0, 20)}」）；要说明就写进表头，或挪到第一张表前面`);
      continue;
    }
    source.tables.push(next);
    source.roles.push("joined");
    source.joined = joinTables(own, next);
    taken.add(next.line);
  }

  // scope=chapter：没有标记、合这个类型列约定的表，归到它前面最近的那个吸收标记。
  // 主表自己缺列的标记不吸收：逐张画时吸收的表会带上来源的 error，列名写对的表下面也会显示主表的缺列原因，
  // 读者和作者都会去错的地方找。不吸收时那些表照普通表显示，错只挂在标记那张表上。
  const scopeMarkers = sources.filter((source) => source.marker.params.scope === "chapter" && vizType(source.marker.type)?.scope);
  const scopes = scopeMarkers.filter((source) => tableFits(source.tables[0], source.marker.type));
  for (const table of tables) {
    if (marked.has(table.line) || taken.has(table.line)) continue;
    const owner = scopes.filter((source) => source.tables[0].line < table.line && tableFits(table, source.marker.type)).at(-1);
    if (owner) {
      owner.tables.push(table);
      owner.roles.push("absorbed");
      continue;
    }
    // 只记进 issues（vault:check 报），不写进来源的 error：一张表写错不该让整张合成图失败。
    const near = scopeMarkers.filter((source) => source.tables[0].line < table.line).reverse()
      .map((source) => ({ source, problem: nearMissProblem(table, source.marker.type) })).find((item) => item.problem);
    if (near) {
      const where = table.h3 ?? table.h2;
      const label = `${where ? `「${where}」下` : ""}那张表（${table.headRaw.join("｜")}）`;
      issues.push(markerIssue(near.source.marker, `${label}像是这张图的一部分，但${near.problem}，没有并进图里`));
    }
  }

  // 附表绑定同一册里前面最近的主表；前面没有就绑后面第一个（图例常写在主表之前）。
  const companions: VizCompanion[] = [];
  for (const entry of entries.filter((item) => item.spec?.companionOf)) {
    const candidates = sources.filter((source) => source.marker.type === entry.spec!.companionOf);
    const owner = candidates.filter((source) => source.marker.line < entry.marker.line).at(-1) ?? candidates.find((source) => source.marker.line > entry.marker.line);
    const companion: VizCompanion = { marker: entry.marker, table: entry.table, error: entry.problems.join("；") || null };
    companions.push(companion);
    if (owner) { owner.companions.push(companion); continue; }
    // 找不到主表的附表也交给页面：照原表显示并说明原因，不悄悄吞掉。
    const orphan: VizSource = { marker: entry.marker, tables: [entry.table], roles: ["marked"], companions: [], joined: null, error: null };
    sources.push(orphan);
    problemsOf.set(orphan, [...entry.problems, `找不到它的主表（${entry.spec!.companionOf}）`]);
  }

  for (const source of sources) {
    const problems = problemsOf.get(source)!;
    source.error = problems.join("；") || null;
    if (source.error) issues.push(markerIssue(source.marker, source.error));
  }
  for (const companion of companions) if (companion.error && sources.every((source) => source.marker !== companion.marker)) issues.push(markerIssue(companion.marker, companion.error));
  sources.sort((left, right) => left.marker.line - right.marker.line);
  return { sources, companions, issues };
}

/** 一册里的全部可视化来源（含结构有问题的，error 里写着原因），按标记行排序。 */
export function scanVizSources(content: string): VizSource[] {
  return scanDocument(content).sources;
}

// ── 页面用的取用 ─────────────────────────────────────────────────────────

/** 封面图、主题页主图和副图。有问题的也照样返回：页面在那个位置显示原表和原因，作者才看得到。 */
export function vizPlacements(sources: readonly VizSource[]) {
  return {
    cover: sources.find((source) => isCoverMarker(source.marker)) ?? null,
    hub: sources.find((source) => hubSlot(source.marker) === "main") ?? null,
    side: sources.filter((source) => hubSlot(source.marker) === "side"),
  };
}

/** 只留第 index 张表的来源：逐张画的类型（words、timeline）在原位用它。 */
export function vizSingleTable(source: VizSource, index: number): VizSource {
  return { ...source, tables: [source.tables[index]], roles: [source.roles[index]], joined: null };
}

/**
 * 正文里某张表（按表头行号）在原位怎么处理：
 * - draw：交给可视化，用给出的 source（逐张画的类型已经只含这一张表）；
 * - joined：已经拼进上一张表的图里，上一张画成功就不再显示，画不出时照原表；
 * - null：照原表显示（没标记的表、附表、waffle 这类原位不画的）。
 */
export type VizInlinePlan = { kind: "draw"; source: VizSource } | { kind: "joined"; source: VizSource } | null;

export function vizInlinePlan(sources: readonly VizSource[], line: number): VizInlinePlan {
  const own = sources.find((source) => source.marker.inline && source.tables[0]?.line === line);
  if (own) {
    if (own.error) return { kind: "draw", source: own };
    const inline = vizType(own.marker.type)?.inline;
    if (inline === "draw") return { kind: "draw", source: own };
    if (inline === "each") return { kind: "draw", source: vizSingleTable(own, 0) };
    return null;
  }
  for (const source of sources) {
    const index = source.tables.findIndex((table, position) => position > 0 && table.line === line);
    if (index < 0) continue;
    if (source.roles[index] === "joined") return { kind: "joined", source };
    return vizType(source.marker.type)?.inline === "each" ? { kind: "draw", source: vizSingleTable(source, index) } : null;
  }
  return null;
}

/** 图标题：title= 优先，其次表格上方最近的 H3，再次 H2。 */
export function defaultVizTitle(source: Pick<VizSource, "marker" | "tables">): string {
  const table = source.tables[0];
  return source.marker.params.title || table?.h3 || table?.h2 || "";
}

/** build 的第一步：结构上就画不了的来源直接失败，原因原样给页面。 */
export function vizSourceFailure(source: Pick<VizSource, "error">): VizBuildFailure | null {
  return source.error ? { ok: false, reason: source.error } : null;
}

// ── 校验 ────────────────────────────────────────────────────────────────

/** 标题里写的家数、条数和图例里的家数，与表格实际行数比对。派生的数以表格为准。 */
function countIssues(sources: readonly VizSource[]): string[] {
  const issues: string[] = [];
  const compare = (groups: Map<string, { title: string; rows: number }>, unit: "家" | "条") => {
    for (const { title, rows } of groups.values()) {
      const stated = statedCount(title, unit).count;
      if (stated !== null && stated !== rows) issues.push(`标题「${title}」写的是 ${stated} ${unit}，表格里有 ${rows} 行`);
    }
  };
  const tally = (map: Map<string, { title: string; rows: number }>, key: string, title: string | null, rows: number) => {
    if (!title) return;
    const entry = map.get(key) ?? { title, rows: 0 };
    entry.rows += rows;
    map.set(key, entry);
  };
  for (const source of sources) {
    if (source.marker.type === "waffle") {
      // 每个分组（H3，没有就 H2）的家数；H2 下分了几个 H3 时，H2 写的是它们的合计。
      const byH2 = new Map<string, { title: string; rows: number }>();
      const byH3 = new Map<string, { title: string; rows: number }>();
      for (const table of source.tables) {
        tally(byH2, String(table.h2Line), table.h2, table.rows.length);
        tally(byH3, String(table.h3Line), table.h3, table.rows.length);
      }
      compare(byH2, "家");
      compare(byH3, "家");
      const legend = source.companions.find((companion) => companion.marker.type === "waffle-legend" && !companion.error);
      if (!legend) continue;
      const legendColumns = matchColumns(legend.table.head, VIZ_TYPES["waffle-legend"].columns).at;
      const names = legend.table.rows.map((row) => row[legendColumns.tier]?.text ?? "");
      const counts = names.map(() => 0);
      for (const table of source.tables) {
        const tier = matchColumns(table.head, VIZ_TYPES.waffle.columns).at.tier;
        for (const row of table.rows) {
          const index = prefixTier(row[tier]?.text ?? "", names);
          if (index >= 0) counts[index] += 1;
        }
      }
      if (legendColumns.count < 0) continue;
      legend.table.rows.forEach((row, index) => {
        const written = row[legendColumns.count]?.text.match(/\d+/)?.[0];
        if (written !== undefined && Number(written) !== counts[index]) issues.push(`图例「${names[index]}」写的是 ${written} 家，表格里算出 ${counts[index]} 家`);
      });
    }
    if (source.marker.type === "timeline") {
      // 每张表一条泳道，泳道名取 H2；同一个 H2 下有几张表时合起来比。
      const byH2 = new Map<string, { title: string; rows: number }>();
      for (const table of source.tables) tally(byH2, String(table.h2Line), table.h2, table.rows.length);
      compare(byH2, "条");
    }
  }
  return issues;
}

/**
 * 分册里可视化标记的问题，vault:check 和页面用同一套判定。只查结构与写明的数：
 * 写法、类型、参数、标记后是不是表、必需列、重复 cover/hub、附表的主表、join=next、scope=chapter 因缺列没吸收的表，
 * 以及标题和图例里的家数、条数。
 * 行能不能解析由各类型的 build 判定。
 */
export function onboardingVizIssues(content: string): string[] {
  const { sources, issues } = scanDocument(content);
  return [...issues, ...countIssues(sources)];
}
