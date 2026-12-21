import {
  firstChapterLink,
  isBlankCell,
  prefixTier,
  splitTopLevel,
  splitTrailingNote,
  vizCell,
  vizSourceFailure,
  type VizBuild,
  type VizCell,
  type VizSource,
} from "../onboarding-viz-spec.ts";

/*
 * 对照矩阵（matrix）：第一列是行名，其余列是维度；join=next 拼好的两张表当一张画。
 * 格里按「、」切成几段（token），每段开头匹配上哪个图例名就是哪一档，末尾（…）是附注。
 * 档位顺序以图例（matrix-legend）的行序为准：图上的样式依次是实心、斜纹、点、虚线空心，再加档名首字，不只靠颜色。
 */

export type MatrixTier = {
  /** 图例第一列的纯文字，例如「标签」。 */
  name: string;
  /** 格里写的字：档名的第一个字。 */
  mark: string;
  description: string;
  caution: string;
  /** 全表里这一档出现了几次（一格里写了两段就算两次）。 */
  count: number;
};

export type MatrixToken = {
  /** 这一段的原文，例如「标签（テスト云）」。 */
  text: string;
  /** 去掉末尾括注后的部分和括注本身（悬停里显示）。 */
  main: string;
  note: string;
  /** 在 tiers 里的序号；-1 是不在图例里的写法。 */
  tier: number;
};

export type MatrixCell = {
  /** 格子的纯文字原文（悬停「原文」）。 */
  text: string;
  /** 「—」或空格：画成浅色空格，不是 0 档。 */
  blank: boolean;
  tokens: MatrixToken[];
};

export type MatrixRow = {
  /** 第一列数据行的行号：React key，也用来翻到表所在的页。 */
  line: number;
  /** 第一列的纯文字原文。 */
  name: string;
  /** 「X：…」里的 X；没有分组为 null。 */
  group: string | null;
  /** 去掉分组前缀和末尾括注后的行名，以及那段括注。 */
  label: string;
  note: string;
  /** 行名格里的分册双链：行头点了进那一册。 */
  link: { chapterId: string; section: string | null } | null;
  cells: MatrixCell[];
};

export type MatrixColumn = {
  name: string;
  /** 来自第几张表：join=next 拼进来的列是 1，图上在两段之间画分隔线。 */
  part: number;
};

export type MatrixModel = {
  /** 第一列的表头（行名那一列叫什么）。 */
  corner: string;
  columns: MatrixColumn[];
  rows: MatrixRow[];
  tiers: MatrixTier[];
  /** 「—」和空格的格数。 */
  blank: number;
  /** 不在图例里的段数。 */
  unknown: number;
  legend: boolean;
};

// 「案例：テスト新聞社…」按「案例」分组。冒号前太长或带括号的不算分组名，多半是一句话里本来就有冒号。
const GROUP_PREFIX = /^([^：:（()\s][^：:（()]{0,15})[：:]\s*(.+)$/;

const firstChar = (text: string) => Array.from(text.trim())[0] ?? "";

/** 行名「X：名字（附注）」→ 分组、名字、附注。 */
export function splitRowName(text: string): { group: string | null; label: string; note: string } {
  const match = text.trim().match(GROUP_PREFIX);
  const group = match ? match[1].trim() : null;
  const { main, note } = splitTrailingNote(match ? match[2] : text);
  return { group, label: main, note };
}

/** 图例的档位：第一列档名，第二列说明，第三列注意点。图例本身有结构问题时不用它，并说明原因。 */
function legendTiers(source: VizSource, warnings: string[]): MatrixTier[] | null {
  const legends = source.companions.filter((companion) => companion.marker.type === "matrix-legend");
  if (!legends.length) return null;
  if (legends.length > 1) warnings.push(`有 ${legends.length} 张图例，只用第一张`);
  const legend = legends[0];
  if (legend.error) {
    warnings.push(`图例读不出：${legend.error}`);
    return null;
  }
  const tiers = legend.table.rows.filter((row) => !isBlankCell(row[0])).map((row): MatrixTier => ({
    name: row[0].text,
    mark: firstChar(row[0].text),
    description: row[1]?.text ?? "",
    caution: row[2]?.text ?? "",
    count: 0,
  }));
  if (!tiers.length) {
    warnings.push("图例里没有写档位");
    return null;
  }
  return tiers;
}

function cellTokens(cell: VizCell | undefined): { blank: boolean; parts: string[] } {
  if (isBlankCell(cell)) return { blank: true, parts: [] };
  return { blank: false, parts: splitTopLevel(cell!.text, "、").filter((part) => !isBlankCell(part)) };
}

export const build: VizBuild<MatrixModel> = (source) => {
  const failed = vizSourceFailure(source);
  if (failed) return failed;
  const warnings: string[] = [];
  const table = source.joined?.table ?? source.tables[0];
  if (!table || table.head.length < 2) return { ok: false, reason: "至少要 2 列：第一列是行名，其余是维度" };
  if (!table.rows.length) return { ok: false, reason: "表格里没有数据行" };
  if (source.joined?.unmatched.length) warnings.push(`两张表第一列对不上、单独成行的：${source.joined.unmatched.map((name) => `「${name}」`).join("")}`);

  // 拼进来的第二张表从第几列开始：图上在那里画分隔线，读者看得出是两张表。
  const boundary = source.joined ? source.tables[0].head.length : table.head.length;
  // 显示用表头的纯文字（保留「（推断）」这类括注）；认列用的规范化表头会把它去掉。
  const columns = table.headRaw.slice(1).map((raw, index): MatrixColumn => ({ name: vizCell(raw).text, part: index + 1 >= boundary ? 1 : 0 }));

  // 档位：有图例按图例；没有就按各段第一次出现的顺序（只有样式先后，没有强弱的意思）。
  const fromLegend = legendTiers(source, warnings);
  let tiers: MatrixTier[] = fromLegend ?? [];
  if (!fromLegend) {
    const seen: string[] = [];
    for (const row of table.rows) for (const cell of row.slice(1)) for (const part of cellTokens(cell).parts) {
      const { main } = splitTrailingNote(part);
      if (main && !seen.includes(main)) seen.push(main);
    }
    tiers = seen.map((name) => ({ name, mark: firstChar(name), description: "", caution: "", count: 0 }));
    if (tiers.length) warnings.push("没有图例（matrix-legend），档位按第一次出现的顺序");
  }
  const names = tiers.map((tier) => tier.name);

  let blank = 0;
  const unknown: string[] = [];
  let parsed = 0;
  const rows = table.rows.map((row, index): MatrixRow => {
    const name = row[0]?.text ?? "";
    const { group, label, note } = splitRowName(name);
    const link = firstChapterLink([row[0]]);
    let clean = !isBlankCell(name);
    const cells = columns.map((_, column): MatrixCell => {
      const cell = row[column + 1];
      const { blank: empty, parts } = cellTokens(cell);
      if (empty) blank += 1;
      const tokens = parts.map((part): MatrixToken => {
        const tier = prefixTier(part, names);
        if (tier >= 0) tiers[tier].count += 1;
        else {
          clean = false;
          if (!unknown.includes(part)) unknown.push(part);
        }
        const { main, note: aside } = splitTrailingNote(part);
        return { text: part, main, note: aside, tier };
      });
      return { text: cell?.text ?? "", blank: empty, tokens };
    });
    if (clean) parsed += 1;
    return {
      line: table.rowLines[index],
      name, group, label: label || name, note,
      link: link?.chapterId ? { chapterId: link.chapterId, section: link.section } : null,
      cells,
    };
  });

  if (parsed * 2 < rows.length) return { ok: false, reason: `能按图例读出的行只有 ${parsed}/${rows.length} 行` };
  if (unknown.length) {
    const listed = unknown.slice(0, 5).map((text) => `「${text}」`).join("");
    warnings.push(`${unknown.length} 种写法不在图例里：${listed}${unknown.length > 5 ? " 等" : ""}`);
  }

  const tierText = tiers.map((tier) => `${tier.name} ${tier.count} 处`).join("，");
  const summary = `${rows.length} 行 × ${columns.length} 个维度（${columns.map((column) => column.name).join("、")}）。${tierText}${blank ? `；${blank} 格是「—」` : ""}。`;
  return {
    ok: true,
    model: { corner: vizCell(table.headRaw[0] ?? "").text, columns, rows, tiers, blank, unknown: unknown.length, legend: Boolean(fromLegend) },
    summary,
    warnings,
  };
};
