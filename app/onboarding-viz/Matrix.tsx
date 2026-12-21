"use client";

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { MatrixCell, MatrixModel, MatrixRow, MatrixTier, MatrixToken } from "@/lib/onboarding-viz/matrix";
import { extendCopy, type CopyTable } from "../onboarding-copy";
import type { VizMode, VizView, VizViewContext } from "./shared";
import "../styles/onboarding-viz-matrix.css";

/*
 * 对照矩阵：行头吸在左边，列是各个维度。格里每一段画成一个小块，档位按图例的行序依次是
 * 实心、斜纹、深色圆点、虚线空心，块里写档名的首字（标／旧／实／推）——形状和字都在，不只靠颜色。
 * 「—」画成浅色空格。附注（云厂商名这类括注）用块右上角的小点提示（图例里有一项说明这个点），悬停看原文和附注；读屏直接念每一段的原文。
 * 行名带分册双链的，行头是按钮，点了进那一册。
 */

const MATRIX_JA: CopyTable = {
  "对照表": "対照表",
  "图例": "凡例",
  "空": "空欄",
  "{n} 处": "{n}件",
  "「—」：表里留空": "「—」：表では空欄",
  "不在图例里": "凡例にない",
  "打开第 {n} 册「{name}」": "第{n}分冊「{name}」を開く",
  "打开「{name}」": "「{name}」を開く",
  "有补充说明（悬停看）": "補足あり（ホバーで表示）",
};

type Copy = (label: string, values?: Readonly<Record<string, string | number>>) => string;
type Tip = { row: number; column: number; left: number; top: number; place: "above" | "below"; align: "start" | "center" | "end" };

/** 单元格上方留不出说明框时改放下方。 */
const TIP_ROOM = 96;

/** 档位 → 样式：前四档各有一种画法，再往后一律描边；不在图例里的另成一类。 */
export function matrixTierStyle(tier: number): string {
  if (tier < 0) return "unknown";
  return tier < 4 ? String(tier) : "other";
}

const Matrix: VizView<MatrixModel> = function Matrix({ model, mode, ctx }) {
  if (!model.rows.length || !model.columns.length) return null;
  return <MatrixChart model={model} mode={mode} ctx={ctx} />;
};

export default Matrix;

/** 连续同组的行归成一段：组名只在段首写一次。 */
function rowRuns(rows: readonly MatrixRow[]) {
  const runs: { group: string | null; rows: { row: MatrixRow; index: number }[] }[] = [];
  rows.forEach((row, index) => {
    const last = runs.at(-1);
    if (last && last.group === row.group) last.rows.push({ row, index });
    else runs.push({ group: row.group, rows: [{ row, index }] });
  });
  return runs;
}

function MatrixChart({ model, mode, ctx }: { model: MatrixModel; mode: VizMode; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, MATRIX_JA);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const tight = useTightFit(scrollRef, model);
  const [tip, setTip] = useState<Tip | null>(null);
  const { columns, tiers } = model;
  const runs = rowRuns(model.rows);
  const noted = model.rows.some((row) => row.cells.some((cell) => cell.tokens.some((token) => token.note)));
  const partStart = (column: number) => column > 0 && columns[column].part !== columns[column - 1].part ? "" : undefined;

  const show = (row: number, column: number, target: HTMLElement) => {
    const root = rootRef.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    const middle = rect.left - box.left + rect.width / 2;
    const align = middle < 140 ? "start" : middle > box.width - 140 ? "end" : "center";
    const place = rect.top - box.top < TIP_ROOM ? "below" : "above";
    setTip({
      row, column, place, align,
      left: align === "start" ? rect.left - box.left : align === "end" ? rect.right - box.left : middle,
      top: place === "below" ? rect.bottom - box.top : rect.top - box.top,
    });
  };

  const tipRow = tip ? model.rows[tip.row] : undefined;
  const tipCell = tipRow && tip ? tipRow.cells[tip.column] : undefined;

  return <div ref={rootRef} className="ob-matrix" data-mode={mode} data-fit={tight ? "tight" : undefined} onMouseLeave={() => setTip(null)}>
    <div ref={scrollRef} className="ob-matrix-scroll" role="region" tabIndex={0} aria-label={t("对照表")}>
      <table className="ob-matrix-table" style={{ "--mx-cols": columns.length } as CSSProperties} lang="zh-CN">
        <thead>
          <tr>
            <th scope="col" className="ob-matrix-corner">{model.corner}</th>
            {columns.map((column, index) => <th key={index} scope="col" data-part-start={partStart(index)}>{column.name}</th>)}
          </tr>
        </thead>
        {runs.map((run, runIndex) => <tbody key={run.rows[0].row.line} data-group={run.group === null ? undefined : ""} data-break={runIndex > 0 ? "" : undefined}>
          {run.group !== null && <tr className="ob-matrix-group">
            <th scope="rowgroup" colSpan={columns.length + 1}><span className="ob-matrix-group-name">{run.group}<small>{run.rows.length}</small></span></th>
          </tr>}
          {run.rows.map(({ row, index }) => <tr key={row.line}>
            <th scope="row" className="ob-matrix-row" title={row.name}>
              <RowHead row={row} ctx={ctx} t={t} />
            </th>
            {row.cells.map((cell, column) => <td key={column} data-part-start={partStart(column)} data-blank={cell.blank ? "" : undefined}
              onMouseEnter={(event) => cell.blank ? setTip(null) : show(index, column, event.currentTarget)}>
              <CellTokens cell={cell} tiers={tiers} t={t} />
            </td>)}
          </tr>)}
        </tbody>)}
      </table>
    </div>

    <ul className="ob-matrix-legend" data-mode={mode} aria-label={t("图例")}>
      {tiers.map((tier, index) => <li key={tier.name} title={[tier.description, tier.caution].filter(Boolean).join("；") || undefined}>
        <span className="ob-mx-token" data-tier={matrixTierStyle(index)} aria-hidden="true"><span>{tier.mark}</span></span>
        <span className="ob-matrix-legend-head">
          <span className="ob-matrix-legend-name" lang="zh-CN">{tier.name}</span>
          <b>{t("{n} 处", { n: tier.count })}</b>
        </span>
        {tier.description && mode !== "cover" && <span className="ob-matrix-legend-desc" lang="zh-CN">{tier.description}</span>}
      </li>)}
      {/* 档位以外的记号（data-extra）：只有一行字，样式里让它们另起一行并排。 */}
      {model.unknown > 0 && <li data-extra="">
        <span className="ob-mx-token" data-tier="unknown" aria-hidden="true"><span>?</span></span>
        <span className="ob-matrix-legend-head"><span className="ob-matrix-legend-name">{t("不在图例里")}</span></span>
      </li>}
      {model.blank > 0 && <li data-extra="">
        <span className="ob-mx-blank" aria-hidden="true" />
        <span className="ob-matrix-legend-head"><span className="ob-matrix-legend-name">{t("「—」：表里留空")}</span></span>
      </li>}
      {/* 小块右上角的点：只有带括注（云厂商名这类）的段才有，不说明的话读者猜不出它的意思。 */}
      {noted && <li data-extra="">
        <span className="ob-mx-note-key" aria-hidden="true" />
        <span className="ob-matrix-legend-head"><span className="ob-matrix-legend-name">{t("有补充说明（悬停看）")}</span></span>
      </li>}
    </ul>

    {tip && tipRow && tipCell && <MatrixTip tip={tip} row={tipRow} column={columns[tip.column]?.name ?? ""} cell={tipCell} tiers={tiers} t={t} />}
  </div>;
}

/** 行头：分组前缀已经写在段首，这里只写名字和括注；有分册双链时整块是按钮。 */
function RowHead({ row, ctx, t }: { row: MatrixRow; ctx: VizViewContext; t: Copy }) {
  const body = <>
    <span className="ob-matrix-row-label">{row.label}</span>
    {row.note && <small className="ob-matrix-row-note">{row.note}</small>}
  </>;
  if (!row.link) return <span className="ob-matrix-row-text">{body}</span>;
  const { chapterId, section } = row.link;
  const chapter = ctx.chapterOf(chapterId);
  const number = chapter?.number ?? null;
  const label = number === null ? t("打开「{name}」", { name: row.label }) : t("打开第 {n} 册「{name}」", { n: number, name: row.label });
  return <button type="button" className="ob-matrix-link" title={label} onClick={() => ctx.openChapter(chapterId, section)}>
    {number !== null && <span className="ob-matrix-num" aria-hidden="true">{String(number).padStart(2, "0")}</span>}
    {body}
  </button>;
}

/** 格里的几段。小块只写首字（aria-hidden），读屏念 sr-only 的原文，例如「标签（テスト云）」。 */
function CellTokens({ cell, tiers, t }: { cell: MatrixCell; tiers: readonly MatrixTier[]; t: Copy }) {
  if (cell.blank) return <span className="sr-only">{t("空")}</span>;
  return <span className="ob-mx-tokens">
    {cell.tokens.map((token, index) => <span key={index} className="ob-mx-token" data-tier={matrixTierStyle(token.tier)} data-note={token.note ? "" : undefined}>
      <span aria-hidden="true">{tokenMark(token, tiers)}</span>
      <span className="sr-only">{token.text}</span>
    </span>)}
  </span>;
}

/** 图例里的档写首字；不在图例里的写法照抄前两个字，不硬套任何一档。 */
function tokenMark(token: MatrixToken, tiers: readonly MatrixTier[]) {
  if (token.tier >= 0) return tiers[token.tier].mark;
  const chars = Array.from(token.main);
  return chars.length > 2 ? `${chars.slice(0, 2).join("")}…` : token.main;
}

/**
 * 表头、格里的小块默认都不折行，行头在 --mx-head 和 --mx-head-max 之间吃剩下的宽度（样式见 onboarding-viz-matrix.css）。
 * 容器窄到连这样都放不下、表要横向滚动时，换成「紧凑」排法：行头回到最窄、表头可以折行、小块略缩小。
 * 记下默认排法需要的宽度，容器宽回到这个数再换回去：只看「现在有没有溢出」会在两种排法之间来回跳。
 */
function useTightFit(scrollRef: RefObject<HTMLDivElement | null>, model: MatrixModel) {
  const [tight, setTight] = useState(false);
  const need = useRef(0);
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || typeof ResizeObserver === "undefined") return;
    // 开始观察时 ResizeObserver 会先报一次当前尺寸，首次判断也在回调里做。
    const observer = new ResizeObserver(() => {
      if (!tight && scroll.scrollWidth > scroll.clientWidth + 1) {
        need.current = scroll.scrollWidth;
        setTight(true);
      } else if (tight && scroll.clientWidth >= need.current) setTight(false);
    });
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [scrollRef, tight, model]);
  return tight;
}

function MatrixTip({ tip, row, column, cell, tiers, t }: { tip: Tip; row: MatrixRow; column: string; cell: MatrixCell; tiers: readonly MatrixTier[]; t: Copy }) {
  return <div className="ob-viz-tip ob-matrix-tip" data-place={tip.place} data-align={tip.align} style={{ left: tip.left, top: tip.top }} aria-hidden="true" lang="zh-CN">
    <strong>{cell.text}</strong>
    <small>{row.label} × {column}</small>
    {cell.tokens.map((token, index) => <span key={index} className="ob-matrix-tip-token">
      <span className="ob-mx-token" data-tier={matrixTierStyle(token.tier)}><span>{tokenMark(token, tiers)}</span></span>
      <span>{token.tier >= 0 ? tiers[token.tier].name : t("不在图例里")}</span>
      {token.note && <em>{token.note}</em>}
    </span>)}
  </div>;
}
