import { firstChapterLink, isBlankCell, matchColumns, VIZ_TYPES, vizCell, vizSourceFailure, type VizBuild } from "../onboarding-viz-spec.ts";

/*
 * 进出图：左边是送进本册产品的对方，中间是本册，右边是它送出去的对方，线上写传的是什么。
 * 这里只把进出表读成模型（纯函数），怎么画在 app/onboarding-viz/Io.tsx。
 */

/** 表里没有固定角色的列，进节点的悬停说明。 */
export type IoField = { label: string; text: string };

/**
 * 一个对方。同一侧同名的几行合成一个节点（例如两行「读者」）：label 用「；」连起来，lines 记下全部行号。
 * chapterId 是点了要打开的分册：先取「对方」格里的分册双链，没有再取同一行其他格里的。
 */
export type IoNode = { name: string; chapterId: string | null; label: string; details: IoField[]; lines: number[] };

export type IoModel = {
  /** 中间那块写的本册短名。 */
  center: string;
  chapterId: string;
  ins: IoNode[];
  outs: IoNode[];
  /** 线上文字那一列的列名原文（「传什么」「什么时候」…），悬停说明里用；没有这一列时为空串。 */
  labelName: string;
};

const DIRECTIONS = { 进: "ins", 出: "outs" } as const;

const tooFew = (parsed: number, total: number) => parsed * 2 < total;

/** 目录里拿不到短名时（测试、目录缺这一册）用文件名去掉「入职分册_NN_」，中间那块不至于空着。 */
function fallbackCenter(chapterId: string) {
  return chapterId.replace(/^入职分册_\d*_?/, "") || chapterId;
}

function mergeText(parts: readonly string[]) {
  return [...new Set(parts.map((part) => part.trim()).filter(Boolean))].join("；");
}

export const build: VizBuild<IoModel> = (source, ctx) => {
  const failed = vizSourceFailure(source);
  if (failed) return failed;
  const table = source.tables[0];
  if (!table?.rows.length) return { ok: false, reason: "表里没有行" };
  const { at, rest } = matchColumns(table.head, VIZ_TYPES.io.columns);
  const header = (index: number) => index >= 0 ? vizCell(table.headRaw[index] ?? "").text : "";
  const warnings: string[] = [];
  const sides: Record<"ins" | "outs", IoNode[]> = { ins: [], outs: [] };
  let parsed = 0;
  table.rows.forEach((row, index) => {
    const direction = (row[at.direction]?.text ?? "").trim();
    const side = Object.hasOwn(DIRECTIONS, direction) ? DIRECTIONS[direction as keyof typeof DIRECTIONS] : null;
    if (!side) { warnings.push(`第 ${index + 1} 行的「方向」写的是「${direction}」，只能写「进」或「出」，没画`); return; }
    const peer = row[at.peer];
    const name = peer?.text.trim() ?? "";
    if (isBlankCell(name)) { warnings.push(`第 ${index + 1} 行没写「对方」，没画`); return; }
    parsed += 1;
    const link = firstChapterLink([peer, ...row.filter((_, column) => column !== at.peer)]);
    const label = at.label >= 0 ? row[at.label]?.text ?? "" : "";
    const details = rest.flatMap((column) => isBlankCell(row[column]) ? [] : [{ label: header(column), text: row[column].text }]);
    // 同一侧同名的对方是同一个去处（两行「读者」分别写画面和下载文件）：画成一个节点，线上文字合在一起，不画两个一样的框。
    const same = sides[side].find((node) => node.name === name);
    if (!same) { sides[side].push({ name, chapterId: link?.chapterId ?? null, label, details, lines: [table.rowLines[index]] }); return; }
    same.chapterId ??= link?.chapterId ?? null;
    same.label = mergeText([same.label, label]);
    same.details.push(...details.filter((detail) => !same.details.some((known) => known.label === detail.label && known.text === detail.text)));
    same.lines.push(table.rowLines[index]);
  });
  if (tooFew(parsed, table.rows.length)) return { ok: false, reason: `能读出方向和对方的行不到一半（${parsed}/${table.rows.length}）` };

  const center = ctx.chapterShort?.trim() || fallbackCenter(ctx.chapterId);
  // 名字里本身常带「、」（「文本文件、Word」），所以逐个加引号，不用顿号连。
  const list = (nodes: readonly IoNode[]) => nodes.map((node) => `「${node.name}」`).join("");
  const parts = [
    sides.ins.length ? `进来 ${sides.ins.length} 个：${list(sides.ins)}` : "",
    sides.outs.length ? `送出 ${sides.outs.length} 个：${list(sides.outs)}` : "",
  ].filter(Boolean);
  return {
    ok: true,
    model: { center, chapterId: ctx.chapterId, ins: sides.ins, outs: sides.outs, labelName: header(at.label) },
    summary: `${center}：${parts.join("，")}。`,
    warnings,
  };
};
