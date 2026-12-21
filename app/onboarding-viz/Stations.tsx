import { useId, useState, type CSSProperties } from "react";
import type { Station, StationExtra, StationSegment, StationsModel } from "@/lib/onboarding-viz/stations";
import { extendCopy, type CopyTable, type Translate } from "../onboarding-copy";
import type { VizMode, VizView, VizViewContext } from "./shared";
import "../styles/onboarding-viz-stations.css";

/*
 * 七站图：上面一排站盒（序号圈加站名），站盒上方是近路的虚线弧，下方是分出去的支线和灰色去向，最底下是产品带。
 * 整张图是一个按站分栏的 CSS grid：弧、支线、产品段都按「从第几站到第几站」占栏，宽度跟着容器走，不必量像素。
 * 站盒是按钮，点开在图下展开这一站的「谁在操作／产出什么」和词；产品段点了进对应分册。
 */

const STATIONS_JA: CopyTable = {
  "第 {no} 站：{name}": "工程{no}：{name}",
  "打开分册：{name}（第 {range} 站）": "分冊を開く：{name}（工程{range}）",
  "打开分册：{name}": "分冊を開く：{name}",
  "{name}：从第 {from} 站直接到第 {to} 站": "{name}：工程{from}から工程{to}へ直行",
  "{name}：从第 {from} 站分出，去往{to}": "{name}：工程{from}から分岐して{to}へ",
  "近路和分支": "近道と分岐",
  "收起": "閉じる",
};

type ExtraWithTo<T> = StationExtra & { to: T };
const isArc = (extra: StationExtra): extra is ExtraWithTo<number> => typeof extra.to === "number";
const isBranch = (extra: StationExtra): extra is ExtraWithTo<string> => typeof extra.to === "string";
const laneCount = (items: readonly { lane: number }[]) => items.reduce((count, item) => Math.max(count, item.lane + 1), 0);

/** VizBlock 直接调用画法；模型不像七站（例如测试里的空模型）就返回 null，让外框退回原表。 */
function isStationsModel(model: unknown): model is StationsModel {
  const value = model as Partial<StationsModel> | null;
  return Boolean(value && Array.isArray(value.stations) && value.stations.length && Array.isArray(value.segments) && Array.isArray(value.extras));
}

const Stations: VizView<StationsModel> = function Stations({ model, mode, ctx }) {
  if (!isStationsModel(model)) return null;
  return <StationsChart model={model} mode={mode} ctx={ctx} />;
};

export default Stations;

function rangeText(stations: readonly Station[], start: number, end: number) {
  return end > start ? `${stations[start].no}–${stations[end].no}` : String(stations[start].no);
}

function StationsChart({ model, mode, ctx }: { model: StationsModel; mode: VizMode; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, STATIONS_JA);
  const [open, setOpen] = useState<number | null>(null);
  const panelId = useId();
  const { stations, segments, extras } = model;
  const arcs = extras.filter(isArc);
  const branches = extras.filter(isBranch);
  // 行号：弧在站盒上方，第 0 层贴着站盒、往上一层层叠；支线在站盒下方；产品带在最底下。
  const arcRows = laneCount(arcs);
  const boxRow = arcRows + 1;
  const branchRows = laneCount(branches);
  const bandRow = (lane: number) => boxRow + branchRows + 1 + lane;
  const current = open !== null && open < stations.length ? stations[open] : null;

  return <div className="ob-st" data-mode={mode}>
    <div className="ob-st-grid" style={{ gridTemplateColumns: `repeat(${stations.length}, minmax(0, 1fr))` }}>
      {arcs.map((arc) => {
        const span = arc.end - arc.start + 1;
        const text = t("{name}：从第 {from} 站直接到第 {to} 站", { name: arc.name, from: arc.from, to: arc.to });
        // 弧的两脚落在起止两站的中线上：左右各缩进半栏（栏间没有间距，半栏＝跨度的 1/(2×栏数)）。
        return <div key={`arc-${arc.line}`} className="ob-st-arc" data-dir={arc.to > arc.from ? "forward" : "back"}
          style={{ gridColumn: `${arc.start + 1} / ${arc.end + 2}`, gridRow: `${arcRows - arc.lane} / ${boxRow}`, "--span": span } as CSSProperties}
          title={arc.note ? `${text}\n${arc.note}` : text}>
          <span className="ob-st-arc-label"><b lang="zh-CN">{arc.name}</b><small>{arc.from}→{arc.to}</small></span>
          <span className="ob-st-arc-line" aria-hidden="true" />
          <span className="sr-only">{text}</span>
        </div>;
      })}

      {stations.map((station, index) => {
        const expanded = open === index;
        // 站和站之间的「→」由格子画；最后一站后面没有下一站。格子后面还排着弧、支线和产品段，不能靠 :last-child 判断。
        return <div key={station.line} className="ob-st-cell" data-next={index < stations.length - 1 ? "" : undefined} style={{ gridColumn: index + 1, gridRow: boxRow }}>
          <button type="button" className="ob-st-box" aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
            aria-label={t("第 {no} 站：{name}", { no: station.no, name: station.name })}
            title={[station.who, station.output].filter(Boolean).join("\n") || undefined}
            onClick={() => setOpen(expanded ? null : index)}>
            <span className="ob-st-no" aria-hidden="true">{station.no}</span>
            <span className="ob-st-name" lang="zh-CN">{station.name}</span>
          </button>
        </div>;
      })}

      {branches.map((branch) => {
        const text = t("{name}：从第 {from} 站分出，去往{to}", { name: branch.name, from: branch.from, to: branch.to });
        return <div key={`branch-${branch.line}`} className="ob-st-branch"
          style={{ gridColumn: branch.start + 1, gridRow: `${boxRow + 1} / ${boxRow + 2 + branch.lane}` }}
          title={branch.note ? `${text}\n${branch.note}` : text}>
          <span className="ob-st-branch-line" aria-hidden="true" />
          <span className="ob-st-branch-to" aria-hidden="true"><small lang="zh-CN">{branch.name}</small><span lang="zh-CN">{branch.to}</span></span>
          <span className="sr-only">{text}</span>
        </div>;
      })}

      {segments.map((segment) => <SegmentButton key={`${segment.chapterId}-${segment.start}`} segment={segment} stations={stations} row={bandRow(segment.lane)} ctx={ctx} t={t} />)}
    </div>
    {current && <StationPanel id={panelId} station={current} model={model} mode={mode} ctx={ctx} t={t} onClose={() => setOpen(null)} />}
  </div>;
}

function SegmentButton({ segment, stations, row, ctx, t }: { segment: StationSegment; stations: readonly Station[]; row: number; ctx: VizViewContext; t: Translate }) {
  const range = rangeText(stations, segment.start, segment.end);
  const label = t("打开分册：{name}（第 {range} 站）", { name: segment.label, range });
  return <button type="button" className="ob-st-seg" style={{ gridColumn: `${segment.start + 1} / ${segment.end + 2}`, gridRow: row }}
    title={label} aria-label={label} onClick={() => ctx.openChapter(segment.chapterId)}>
    <span>{segment.label}</span>
  </button>;
}

/** 双链之外还写了说明（「组版与某某的交界」「登招标信息的报社还在…」）时才把全文列出来；只是产品名就不重复。 */
function productRemark(station: Station) {
  const rest = station.products.reduce((text, product) => text.split(product.label).join(""), station.productText);
  return /[\p{L}\p{N}]/u.test(rest) ? station.productText : "";
}

/** 站盒展开的详情。单独导出给测试：服务端渲染点不了按钮，直接渲染这一块来核对词和产品。 */
export function StationPanel({ id, station, model, mode, ctx, t, onClose }: {
  id: string; station: Station; model: StationsModel; mode: VizMode; ctx: VizViewContext; t: Translate; onClose: () => void;
}) {
  const { labels } = model;
  const routes = model.extras.filter((extra) => extra.from === station.no || extra.to === station.no);
  const remark = productRemark(station);
  // 封面是紧凑版：只留「谁在操作／产出什么」和产品，词要进本册正文看。
  const words = mode === "cover" ? [] : station.words;
  return <section id={id} className="ob-st-panel" aria-label={t("第 {no} 站：{name}", { no: station.no, name: station.name })}>
    <header className="ob-st-panel-head">
      <span className="ob-st-no" aria-hidden="true">{station.no}</span>
      <strong lang="zh-CN">{station.name}</strong>
      <button type="button" className="ob-st-close" onClick={onClose}>{t("收起")}</button>
    </header>
    <dl className="ob-st-facts">
      {station.who && <div><dt lang="zh-CN">{labels.who}</dt><dd lang="zh-CN">{station.who}</dd></div>}
      {station.output && <div><dt lang="zh-CN">{labels.output}</dt><dd lang="zh-CN">{station.output}</dd></div>}
      {(station.products.length > 0 || remark) && <div>
        <dt lang="zh-CN">{labels.products}</dt>
        <dd>
          {station.products.length > 0 && <span className="ob-st-chips">
            {station.products.map((product) => <button key={product.chapterId} type="button" className="ob-viz-chip"
              aria-label={t("打开分册：{name}", { name: product.label })} onClick={() => ctx.openChapter(product.chapterId)}>{product.label}</button>)}
          </span>}
          {remark && <span className="ob-st-remark" lang="zh-CN">{remark}</span>}
        </dd>
      </div>}
      {words.length > 0 && <div>
        <dt lang="zh-CN">{labels.words}</dt>
        <dd>
          <ul className="ob-st-words">
            {words.map((word, index) => <li key={index} className="ob-viz-chip ob-st-word" title={word.reading || undefined}>
              <span className="ob-st-term" lang="ja">{word.term}</span>
              {word.reading && <span className="sr-only" lang="ja">（{word.reading}）</span>}
              {word.meaning && <span className="ob-st-meaning" lang="zh-CN">{word.meaning}</span>}
            </li>)}
          </ul>
        </dd>
      </div>}
      {routes.length > 0 && <div>
        <dt>{t("近路和分支")}</dt>
        <dd>
          <ul className="ob-st-routes">
            {routes.map((route) => <li key={route.line}>
              {isArc(route)
                ? t("{name}：从第 {from} 站直接到第 {to} 站", { name: route.name, from: route.from, to: route.to })
                : t("{name}：从第 {from} 站分出，去往{to}", { name: route.name, from: route.from, to: route.to })}
              {route.note && <span className="ob-st-remark" lang="zh-CN">{route.note}</span>}
            </li>)}
          </ul>
        </dd>
      </div>}
      {station.detail.map((field, index) => <div key={`detail-${index}`}><dt lang="zh-CN">{field.label}</dt><dd lang="zh-CN">{field.text}</dd></div>)}
    </dl>
  </section>;
}
