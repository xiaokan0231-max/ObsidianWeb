"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import type { WaffleCell, WaffleModel, WaffleTier } from "@/lib/onboarding-viz/waffle";
import { extendCopy, type CopyTable } from "../onboarding-copy";
import type { VizMode, VizView, VizViewContext } from "./shared";
import "../styles/onboarding-viz-waffle.css";

/*
 * 客户方阵：每个分组一行，每家一格，按证据档用 --chart-step-* 单色深浅上色，格内同时写档的符号（①②③）。
 * 颜色只是第二层：符号、顶部总计条里的数字和图例都写着档位，色弱或打印成黑白也读得出。
 * 方格是 button：悬停或聚焦看这一家的其余列，点了翻到它所在的那张表。33 格都进 Tab 顺序太长，
 * 所以只有一格可以 Tab 进来，进来以后用方向键在格子之间走（roving tabindex）。
 */

const WAFFLE_JA: CopyTable = {
  "{n} 家": "{n}社",
  "合计 {n} 家": "合計 {n}社",
  "合计 {n} 家：{tiers}": "合計 {n}社：{tiers}",
  "各家的证据档": "各社の根拠の段階",
  "证据档": "根拠の段階",
  "未分组": "見出しなし",
  "标题写 {n}": "見出しは {n}",
  "没写或不在图例里": "未記入・凡例にない",
  "依据": "根拠",
  "点了翻到这一家所在的表": "クリックでこの会社が載っている表へ移動",
};

type Copy = (label: string, values?: Readonly<Record<string, string | number>>) => string;
type Tip = { line: number; left: number; top: number; place: "above" | "below"; align: "start" | "center" | "end" };

/** 悬停里最多列几项其余列：说明框要小，全部列在原表（图｜表切换）里都看得到。 */
const TIP_FIELDS = 3;
/** 格子上方留不出说明框的高度时改放到下方，免得盖到图外。 */
const TIP_ROOM = 132;

/**
 * 第 index 档用 --chart-step 的第几级：第 1 档最深（5），最后一档最浅但不低于 1。
 * 色阶在浅色、深色两套里都是「序号越大越醒目」，所以不必分主题。
 */
export function waffleStep(index: number, count: number): number {
  if (index < 0) return -1;
  if (count <= 1) return 5;
  if (count > 5) return Math.max(0, 5 - index);
  return Math.round(5 - (index * 4) / (count - 1));
}

const Waffle: VizView<WaffleModel> = function Waffle({ model, mode, ctx }) {
  if (!model.total) return null;
  return <WaffleChart model={model} mode={mode} ctx={ctx} />;
};

export default Waffle;

function WaffleChart({ model, mode, ctx }: { model: WaffleModel; mode: VizMode; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, WAFFLE_JA);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const hintId = useId();
  const [tip, setTip] = useState<Tip | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const { tiers } = model;

  // 方向键用的格子坐标：分组是行，组内顺序是列。
  const rows = model.sections.flatMap((section) => section.groups.map((group) => group.cells));
  const flat = rows.flat();
  const position = new Map<number, { row: number; column: number; index: number }>();
  rows.forEach((cells, row) => cells.forEach((cell, column) => position.set(cell.line, { row, column, index: position.size })));
  const current = active !== null && position.has(active) ? active : flat[0]?.line;

  const show = (cell: WaffleCell, target: HTMLElement) => {
    const root = rootRef.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    const middle = rect.left - box.left + rect.width / 2;
    const align = middle < 150 ? "start" : middle > box.width - 150 ? "end" : "center";
    const place = rect.top - box.top < TIP_ROOM ? "below" : "above";
    setTip({
      line: cell.line,
      left: align === "start" ? rect.left - box.left : align === "end" ? rect.right - box.left : middle,
      top: place === "below" ? rect.bottom - box.top : rect.top - box.top,
      place, align,
    });
  };
  const hide = (line: number) => setTip((value) => value?.line === line ? null : value);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const line = Number((event.target as HTMLElement).dataset?.line);
    const at = position.get(line);
    if (!at) return;
    let next: WaffleCell | undefined;
    if (event.key === "ArrowRight") next = flat[at.index + 1];
    else if (event.key === "ArrowLeft") next = flat[at.index - 1];
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const row = rows[at.row + (event.key === "ArrowDown" ? 1 : -1)];
      next = row?.[Math.min(at.column, row.length - 1)];
    } else if (event.key === "Home") next = rows[at.row][0];
    else if (event.key === "End") next = rows[at.row].at(-1);
    else return;
    // 方向键在方阵里是移动格子；不往外传，免得阅读器把它当成「上一节／下一节」。
    event.preventDefault();
    event.stopPropagation();
    if (!next) return;
    setActive(next.line);
    buttons.current.get(next.line)?.focus();
  };

  const tipCell = tip ? flat.find((cell) => cell.line === tip.line) : undefined;
  const tierCopy = tiers.map((tier) => `${tier.name} ${t("{n} 家", { n: tier.count })}`);
  if (model.unknown) tierCopy.push(`${t("没写或不在图例里")} ${t("{n} 家", { n: model.unknown })}`);

  // 每个 H2 那一层从第几行开始（CSS grid 的行号从 1 起）：分了 H3 的那一层要跨好几行。
  const firstRows = model.sections.reduce<number[]>((list, section, index) => [...list, index ? list[index - 1] + model.sections[index - 1].groups.length : 1], []);
  return <div ref={rootRef} className="ob-waffle" data-mode={mode}>
    <div className="ob-waffle-total">
      <span className="ob-waffle-total-label">{t("合计 {n} 家", { n: model.total })}</span>
      <div className="ob-waffle-bar" role="img" aria-label={t("合计 {n} 家：{tiers}", { n: model.total, tiers: tierCopy.join("，") })}>
        {tiers.map((tier, index) => tier.count > 0 && <span key={tier.name} className="ob-waffle-seg" data-step={waffleStep(index, tiers.length)} style={{ flexGrow: tier.count }}>
          <b>{tier.mark}</b>{tier.count}
        </span>)}
        {model.unknown > 0 && <span className="ob-waffle-seg" data-step="-1" style={{ flexGrow: model.unknown }}><b>?</b>{model.unknown}</span>}
      </div>
    </div>

    {/* 方格和图例放在同一行容器里：画布够宽时图例排到方格右边，不够宽照旧排在下面（样式见 .ob-waffle-main）。 */}
    <div className="ob-waffle-main">
      <div className="ob-waffle-grid" role="group" aria-label={t("各家的证据档")} onKeyDown={onKeyDown}>
        {model.sections.flatMap((section, sectionIndex) => {
          const first = firstRows[sectionIndex];
          const items = [];
          if (section.nested) {
            items.push(<div key={section.key} className="ob-waffle-section" style={{ gridRow: `${first} / span ${section.groups.length}` }} lang="zh-CN">
              <span>{section.name || t("未分组")}</span>
              <b>{section.count}</b>
              {section.stated !== null && section.stated !== section.count && <small>{t("标题写 {n}", { n: section.stated })}</small>}
            </div>);
          }
          section.groups.forEach((group, groupIndex) => {
            const gridRow = first + groupIndex;
            const name = group.name || t("未分组");
            items.push(<div key={`${group.key}:label`} className="ob-waffle-label" data-span={section.nested ? undefined : "wide"} style={{ gridRow }} lang="zh-CN">
              {name}
              {group.stated !== null && group.stated !== group.cells.length && <small>{t("标题写 {n}", { n: group.stated })}</small>}
            </div>);
            items.push(<span key={`${group.key}:count`} className="ob-waffle-count" style={{ gridRow }} aria-hidden="true">{group.cells.length}</span>);
            items.push(<div key={`${group.key}:cells`} className="ob-waffle-cells" style={{ gridRow }} role="group" aria-label={`${name} ${t("{n} 家", { n: group.cells.length })}`}>
              {group.cells.map((cell) => {
                const tier = cell.tier >= 0 ? tiers[cell.tier] : null;
                return <button key={cell.line} type="button" className="ob-waffle-cell"
                  ref={(element) => { if (element) buttons.current.set(cell.line, element); else buttons.current.delete(cell.line); }}
                  data-line={cell.line} data-step={waffleStep(cell.tier, tiers.length)} tabIndex={cell.line === current ? 0 : -1}
                  aria-label={cellLabel(cell, tier, t)} aria-describedby={hintId}
                  onClick={() => ctx.openLine(cell.line)}
                  onMouseEnter={(event) => show(cell, event.currentTarget)} onMouseLeave={() => hide(cell.line)}
                  onFocus={(event) => { setActive(cell.line); show(cell, event.currentTarget); }} onBlur={() => hide(cell.line)}>
                  <span aria-hidden="true">{tier?.mark ?? "?"}</span>
                </button>;
              })}
            </div>);
          });
          return items;
        })}
      </div>
      <WaffleLegend tiers={tiers} unknown={model.unknown} mode={mode} t={t} />
    </div>
    <span id={hintId} hidden>{t("点了翻到这一家所在的表")}</span>

    {tip && tipCell && <WaffleTip tip={tip} cell={tipCell} tier={tipCell.tier >= 0 ? tiers[tipCell.tier] : null} step={waffleStep(tipCell.tier, tiers.length)} t={t} />}
  </div>;
}

/** 读屏念的整句：名字、档位和「能说到哪一步」、悬停里的几列。说明框本身 aria-hidden，内容要在这里给全。 */
function cellLabel(cell: WaffleCell, tier: WaffleTier | null, t: Copy) {
  const level = tier ? `${tier.name}${tier.reach ? `，${tier.reach}` : ""}` : `${cell.tierText || "?"}，${t("没写或不在图例里")}`;
  const fields = cell.fields.slice(0, TIP_FIELDS).map((field) => `${field.label}：${field.text}`);
  return [`${cell.name}：${level}`, ...fields].join("；");
}

function WaffleTip({ tip, cell, tier, step, t }: { tip: Tip; cell: WaffleCell; tier: WaffleTier | null; step: number; t: Copy }) {
  return <div className="ob-viz-tip ob-waffle-tip" data-place={tip.place} data-align={tip.align} style={{ left: tip.left, top: tip.top }} aria-hidden="true" lang="zh-CN">
    <strong>{cell.name}</strong>
    {cell.reading && <small lang="ja">{cell.reading}</small>}
    <span className="ob-waffle-tip-tier">
      <i className="ob-waffle-swatch" data-step={step}>{tier?.mark ?? "?"}</i>
      {tier ? tier.reach || tier.name : t("没写或不在图例里")}
    </span>
    {cell.fields.slice(0, TIP_FIELDS).map((field) => <span key={field.label} className="ob-waffle-tip-field"><em>{field.label}</em>{field.text}</span>)}
  </div>;
}

/** 图例（画布够宽时在方格右边，否则在底部）：档的符号（和方格同样上色）、家数、「能说到哪一步」；依据放在悬停里。 */
function WaffleLegend({ tiers, unknown, mode, t }: { tiers: readonly WaffleTier[]; unknown: number; mode: VizMode; t: Copy }) {
  return <ul className="ob-waffle-legend" data-mode={mode} aria-label={t("证据档")}>
    {tiers.map((tier, index) => <li key={tier.name} title={tier.basis ? `${t("依据")}：${tier.basis}` : undefined}>
      <span className="ob-waffle-swatch" data-step={waffleStep(index, tiers.length)} aria-hidden="true">{tier.mark}</span>
      {tier.name !== tier.mark && <span className="ob-waffle-legend-name" lang="zh-CN">{tier.name}</span>}
      {tier.name === tier.mark && <span className="sr-only">{tier.name}</span>}
      <b>{t("{n} 家", { n: tier.count })}</b>
      {tier.reach && <span className="ob-waffle-reach" lang="zh-CN">{tier.reach}</span>}
    </li>)}
    {unknown > 0 && <li>
      <span className="ob-waffle-swatch" data-step="-1" aria-hidden="true">?</span>
      <b>{t("{n} 家", { n: unknown })}</b>
      <span className="ob-waffle-reach">{t("没写或不在图例里")}</span>
    </li>}
  </ul>;
}
