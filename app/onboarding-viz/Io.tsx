import { Fragment, useId, type ReactNode } from "react";
import type { IoModel, IoNode } from "@/lib/onboarding-viz/io";
import { extendCopy, type CopyTable, type Translate } from "../onboarding-copy";
import type { VizMode, VizView, VizViewContext } from "./shared";
import "../styles/onboarding-viz-io.css";

/*
 * 进出图：左「进」、中间本册、右「出」，三栏之间是带箭头的连线，线上写传的是什么。
 * 节点按固定行高排，连线的纵坐标按「第几个半行」写成百分比（SVG 的 x 写 0／100%），宽度交给 grid。
 * 行高和列宽是 CSS 变量：紧凑版放在多宽的框里（封面整栏，还是主题页的三列卡片），由样式按图框宽度决定。
 * 某一侧没有行（只有「出」）时只画存在的那一侧，不留空栏。
 */

const IO_JA: CopyTable = {
  "进": "入",
  "出": "出",
  "本册": "この分冊",
  "{side}：{name}（打开分册）": "{side}：{name}（分冊を開く）",
  "还有 {n} 个：{names}": "ほか{n}件：{names}",
};

/** 表头那一行的高。节点行的高在样式里（--ob-io-row）：正文版 44，紧凑版窄时 36、宽到写得下线上文字时也是 44。 */
const HEAD = 24;
/** 紧凑版每侧最多占 4 格：超出时前 3 个照画，第 4 格写「+n」。 */
const COMPACT_SLOTS = 4;
/** 线上文字最多 18 个字，多的用「…」，悬停看全文。 */
export const IO_LABEL_MAX = 18;

type Slot = { kind: "node"; node: IoNode } | { kind: "more"; nodes: IoNode[] };
type Side = "in" | "out";

export function truncateLabel(text: string, max = IO_LABEL_MAX) {
  const chars = [...text.trim()];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

/**
 * 本册名按文字种类切段，段与段之间可以折：4 字以内的汉字串（組版、受付票）当一个词，不在中间折；
 * 片假名串照常可折，交给样式里的 text-wrap: balance 挑两行等长的断点（「テスト／サイト」）。
 * 只靠 balance 时「受付票DB」会被折成「受付／票DB」：它只看两行等不等长，不认词。
 */
const NAME_RUNS = /\p{Script=Han}+|[\p{Script=Hiragana}\p{Script=Katakana}ー]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu;
export function centerNameParts(text: string): { text: string; word: boolean }[] {
  return (text.match(NAME_RUNS) ?? [text]).map((run) => ({ text: run, word: /^\p{Script=Han}{1,4}$/u.test(run) }));
}

function slotsFor(nodes: readonly IoNode[], compact: boolean): Slot[] {
  if (!compact || nodes.length <= COMPACT_SLOTS) return nodes.map((node) => ({ kind: "node", node }));
  return [...nodes.slice(0, COMPACT_SLOTS - 1).map((node): Slot => ({ kind: "node", node })), { kind: "more", nodes: nodes.slice(COMPACT_SLOTS - 1) }];
}

function isIoModel(model: unknown): model is IoModel {
  const value = model as Partial<IoModel> | null;
  return Boolean(value && typeof value.center === "string" && Array.isArray(value.ins) && Array.isArray(value.outs) && value.ins.length + value.outs.length > 0);
}

const Io: VizView<IoModel> = function Io({ model, mode, ctx }) {
  if (!isIoModel(model)) return null;
  return <IoChart model={model} mode={mode} ctx={ctx} />;
};

export default Io;

/** 悬停说明：对方名、线上文字全文、其余列。 */
function nodeTip(node: IoNode, labelName: string) {
  return [node.name, node.label && (labelName ? `${labelName}：${node.label}` : node.label), ...node.details.map((field) => `${field.label}：${field.text}`)].filter(Boolean).join("\n");
}

function IoChart({ model, mode, ctx }: { model: IoModel; mode: VizMode; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, IO_JA);
  // useId 带冒号等字符，直接放进 url(#…) 会失效；只留字母数字。
  const markerId = `ob-io-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const compact = mode === "cover";
  const ins = slotsFor(model.ins, compact);
  const outs = slotsFor(model.outs, compact);
  const rows = Math.max(ins.length, outs.length);
  // 以半行为单位排：较短的一侧上下各让出 (rows−n)/2 行，正好居中；整行排会偏到上面。
  const halfRows = rows * 2;
  const columns: string[] = [];
  const at = { in: 0, inWire: 0, center: 0, outWire: 0, out: 0 };
  // 列宽交给样式：紧凑版在三列卡片里（不到 300px）连线不写字、按比例收窄，宽度尽量留给对方的名字；
  // 放在封面这种整栏宽的框里时，三栏照正文版的比例伸满图框，连线上写出传的是什么，不在右边空出一大片。
  if (ins.length) { at.in = columns.push("var(--ob-io-node)"); at.inWire = columns.push("var(--ob-io-wire)"); }
  at.center = columns.push("var(--ob-io-center)");
  if (outs.length) { at.outWire = columns.push("var(--ob-io-wire)"); at.out = columns.push("var(--ob-io-node)"); }
  const number = ctx.chapter?.number;

  const side = (key: Side, slots: readonly Slot[]) => {
    const offset = rows - slots.length;
    const nodeCol = key === "in" ? at.in : at.out;
    const wireCol = key === "in" ? at.inWire : at.outWire;
    const sideName = t(key === "in" ? "进" : "出");
    const total = key === "in" ? model.ins.length : model.outs.length;
    const items: ReactNode[] = [
      <div key={`${key}-head`} className="ob-io-head" data-side={key} style={{ gridColumn: nodeCol, gridRow: 1 }}>
        <b>{sideName}</b><span>{total}</span>
      </div>,
      <svg key={`${key}-wire`} className="ob-io-wire" style={{ gridColumn: wireCol, gridRow: `2 / ${2 + halfRows}` }} width="100%" height="100%" aria-hidden="true" focusable="false">
        {slots.map((slot, index) => {
          // 行高随图框宽度变（样式里的 --ob-io-row），纵坐标写成占整列高的百分比：第 k 个半行的中线。
          const y = `${Math.round((offset + index * 2 + 1) / halfRows * 100_000) / 1000}%`;
          return <line key={index} x1="0" y1={y} x2="100%" y2={y} markerEnd={`url(#${markerId})`} data-more={slot.kind === "more" ? "" : undefined} />;
        })}
      </svg>,
    ];
    slots.forEach((slot, index) => {
      const rowStart = 2 + offset + index * 2;
      const gridRow = `${rowStart} / span 2`;
      const node = <IoSlot key={`${key}-node-${index}`} slot={slot} side={key} sideName={sideName} gridColumn={nodeCol} gridRow={gridRow} labelName={model.labelName} compact={compact} ctx={ctx} t={t} />;
      // 紧凑版也照样写出线上文字：图框窄时样式把它收起来（卡片里放不下），宽到放得下时（封面）才显示。
      const label = slot.kind === "node" && slot.node.label
        ? <span key={`${key}-label-${index}`} className="ob-io-label" style={{ gridColumn: wireCol, gridRow }} title={slot.node.label}>
          <span aria-hidden="true" lang="zh-CN">{truncateLabel(slot.node.label)}</span>
          <span className="sr-only" lang="zh-CN">{slot.node.label}</span>
        </span>
        : null;
      // 读屏顺序跟着箭头走：进来的先读对方再读传什么，送出去的先读传什么再读对方。
      items.push(...(key === "in" ? [node, label] : [label, node]));
    });
    return items;
  };

  // 外面包一层当容器：紧凑版按图框宽度换排法（容器查询量的是祖先的宽，不能量自己）。
  return <div className="ob-io-frame"><div className="ob-io" data-mode={mode} data-compact={compact ? "" : undefined}
    style={{ gridTemplateColumns: columns.join(" "), gridTemplateRows: `${HEAD}px repeat(${halfRows}, calc(var(--ob-io-row) / 2))` }}>
    {/* 箭头定义放在一张不占位的 SVG 里，两侧的连线共用。 */}
    <svg className="ob-io-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <marker id={markerId} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
        </marker>
      </defs>
    </svg>
    {ins.length > 0 && side("in", ins)}
    <div className="ob-io-head" data-side="center" style={{ gridColumn: at.center, gridRow: 1 }}>{t("本册")}</div>
    <div className="ob-io-center" style={{ gridColumn: at.center, gridRow: `2 / ${2 + halfRows}` }}>
      {number !== null && number !== undefined && <small>{String(number).padStart(2, "0")}</small>}
      <strong>{centerNameParts(model.center).map((part, index) => <Fragment key={index}>
        {index > 0 && <wbr />}
        {part.word ? <span className="ob-io-word">{part.text}</span> : part.text}
      </Fragment>)}</strong>
    </div>
    {outs.length > 0 && side("out", outs)}
  </div></div>;
}

function IoSlot({ slot, side, sideName, gridColumn, gridRow, labelName, compact, ctx, t }: {
  slot: Slot; side: Side; sideName: string; gridColumn: number; gridRow: string; labelName: string; compact: boolean; ctx: VizViewContext; t: Translate;
}) {
  const style = { gridColumn, gridRow };
  if (slot.kind === "more") {
    const names = slot.nodes.map((node) => node.name).join("；");
    return <div className="ob-io-node" data-side={side} data-more="" style={style} title={names}>
      <span aria-hidden="true">+{slot.nodes.length}</span>
      <span className="sr-only">{t("还有 {n} 个：{names}", { n: slot.nodes.length, names })}</span>
    </div>;
  }
  const { node } = slot;
  const tip = nodeTip(node, labelName);
  const chapterId = node.chapterId;
  if (!chapterId) {
    return <div className="ob-io-node" data-side={side} style={style} title={tip}>
      <span className="ob-io-name" lang="zh-CN">{node.name}</span>
    </div>;
  }
  return <button type="button" className="ob-io-node" data-side={side} style={style} title={tip}
    aria-label={t("{side}：{name}（打开分册）", { side: sideName, name: node.name })}
    onClick={() => ctx.openChapter(chapterId)}>
    <span className="ob-io-name" lang="zh-CN">{node.name}</span>
    {!compact && <span className="ob-io-go" aria-hidden="true">›</span>}
  </button>;
}
