"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type MouseEvent, type RefObject } from "react";
import { formatTimelineDate, type TimelineModel, type TimelinePoint } from "@/lib/onboarding-viz/timeline";
import { extendCopy, type CopyTable, type Translate } from "../onboarding-copy";
import { VizLegend, VizTip, vizCat, type VizLegendItem, type VizMode, type VizView, type VizViewContext } from "./shared";
import "../styles/onboarding-viz-timeline.css";

/*
 * 年表：横轴是年份，每张来源表一条泳道，点按类型分色。
 * 横坐标用百分比写进样式，宽度变了点照样对；只有「撞点往上叠」要知道像素宽，所以量一下画布宽度。
 * 颜色之外：类型另有形状（见 timelineMark），两说是空心点加虚线圈，能进分册的点多一圈外环，图例和泳道上都直接写类型名和条数。
 */

const TIMELINE_JA: CopyTable = {
  "类型": "種類", "{n} 条": "{n} 件", "两说／另一说": "諸説あり", "能点进分册": "分冊へ移動できる点",
  "年份没写": "年の記載なし", "两说": "諸説あり", "点了打开{label}": "クリックで{label}を開く",
  "点了翻到表所在的一节": "クリックで表のある節へ", "沿革时间轴": "沿革の年表",
  "{from}–{to} 年": "{from}–{to}年", "共 {n} 条": "全 {n} 件",
};

/**
 * 撞点：中心相距 6px 以内一定算撞上（规格的下限）；带外环、虚线圈或较宽的形状按画出来的外缘算，
 * 两个标记外缘之间不到 2px 也算撞上——只按中心距 6px 判断时，带圈的点和旁边的点隔着七八像素照样压在一起。
 * 撞上就往上叠 8px 一层；泳道 48px 高，最多叠到第 4 层，五层都占着时放在叠得最浅的那层。
 */
const COLLIDE = 6;
const CLEARANCE = 2;
const LEVEL_STEP = 8;
/**
 * 上下相邻两层的外框最多重叠 1.5px：9px 的圆点隔 8px 叠一层本来就重 1px，看得出是两个点；
 * 比 9px 高的（竖条、菱形、带外环或虚线圈的）一层不够，要再往上一层，免得叠成一根长条或钻进别人的圈里。
 */
const STACK_OVERLAP = 1.5;
const MAX_LEVEL = 4;
/** 轴两端各留的边距，首尾的点不会一半露在泳道外。与样式里的 --ob-tl-pad 一致。 */
const PAD = 10;
/** 量到宽度之前（服务端渲染、面板隐藏）按内容栏的常见宽度先算一次。 */
const NOMINAL_WIDTH: Record<VizMode, number> = { inline: 846, cover: 846, hub: 710 };

/**
 * 类型的形状，和分类色同一个序号：只靠颜色时，红色弱的人在深色主题下几乎分不出第 1 类和第 4 类的点。
 * 前四个最常用，挑占地和圆点差不多的（竖条只窄不宽，横向不比圆点更占地；它高出的那截由撞点的竖向判断让开）。
 * 第 7 类起颜色归成灰色的「其他」，形状也一样归成小圆点；没写类型的点仍是圆点。
 * 只用宽高、圆角和旋转画（样式见 onboarding-viz-timeline.css）：能点的外环和两说的虚线圈要叠在上面，clip-path 会把它们裁掉。
 */
const TIMELINE_MARKS = ["circle", "square", "diamond", "vbar", "hbar", "slash"] as const;
export function timelineMark(kind: number): string {
  if (kind < 0) return "circle";
  return TIMELINE_MARKS[kind] ?? "dot";
}

/**
 * 各形状画出来的宽、高（px）和旋转角，和 onboarding-viz-timeline.css 里 data-mark 的 --ob-tl-w／--ob-tl-h、rotate 一一对应（测试会比对）。
 * 能点的外环是 box-shadow 往外扩 3px，两说的虚线圈是直径 16px 的圆：撞点按加上它们之后的外缘算。
 */
export const TIMELINE_MARK_BOX: Readonly<Record<string, readonly [width: number, height: number, rotate: number]>> = {
  circle: [9, 9, 0], square: [8, 8, 0], diamond: [8, 8, 45], vbar: [6, 11, 0], hbar: [13, 6, 0], slash: [13, 5, -45], dot: [6, 6, 0],
};
export const TIMELINE_LINK_RING = 3;
export const TIMELINE_HALO = 16;

/** 一个点画出来的外缘离中心多远（横、竖各一半）：转过的形状取外接框，外环跟着形状转，虚线圈固定是圆。 */
export function timelineMarkExtent(point: Pick<TimelinePoint, "kind" | "uncertain" | "link">): { halfWidth: number; halfHeight: number } {
  const [baseWidth, baseHeight, rotate] = TIMELINE_MARK_BOX[timelineMark(point.kind)] ?? TIMELINE_MARK_BOX.circle;
  const ring = point.link?.chapterId ? TIMELINE_LINK_RING * 2 : 0;
  const radians = (rotate * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  let width = (baseWidth + ring) * cos + (baseHeight + ring) * sin;
  let height = (baseWidth + ring) * sin + (baseHeight + ring) * cos;
  if (point.uncertain) {
    width = Math.max(width, TIMELINE_HALO);
    height = Math.max(height, TIMELINE_HALO);
  }
  return { halfWidth: width / 2, halfHeight: height / 2 };
}

const Timeline: VizView<TimelineModel> = function Timeline({ model, mode, ctx }) {
  if (!model.points.length && !model.tray.length) return null;
  return <TimelineChart model={model} mode={mode} ctx={ctx} />;
};

export default Timeline;

type Tip = { id: string; x: number; y: number; align: "start" | "center" | "end" };

function TimelineChart({ model, mode, ctx }: { model: TimelineModel; mode: VizMode; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, TIMELINE_JA);
  const rootRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(plotRef, NOMINAL_WIDTH[mode]);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set());
  const [tip, setTip] = useState<Tip | null>(null);
  const [pinned, setPinned] = useState<Tip | null>(null);

  const span = model.to + 1 - model.from;
  const visible = useMemo(() => model.points.filter((point) => point.kind < 0 || !hidden.has(point.kind)), [model.points, hidden]);
  const levels = useMemo(() => stackLevels(visible, width, model.from, span), [visible, width, model.from, span]);
  const byId = useMemo(() => new Map([...model.points, ...model.tray].map((point) => [point.id, point])), [model.points, model.tray]);
  const shownTip = tip ?? pinned;
  const shownPoint = shownTip ? byId.get(shownTip.id) ?? null : null;
  const multiLane = model.lanes.length > 1;
  const labelPoints = model.points.length <= 3;
  const uncertain = [...model.points, ...model.tray].some((point) => point.uncertain);
  const linked = [...model.points, ...model.tray].some((point) => point.link);

  const place = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>, id: string): Tip | null => {
    const root = rootRef.current;
    if (!root) return null;
    const box = event.currentTarget.getBoundingClientRect();
    const frame = root.getBoundingClientRect();
    const x = box.left + box.width / 2 - frame.left;
    // 靠近两端时说明框往里靠，不伸出图外。
    const align = x < 140 ? "start" : x > frame.width - 140 ? "end" : "center";
    return { id, x, y: box.top - frame.top, align };
  };
  const show = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>, id: string) => setTip(place(event, id));
  const hide = () => setTip(null);
  const activate = (event: MouseEvent<HTMLElement>, point: TimelinePoint) => {
    if (point.link?.chapterId) return ctx.openChapter(point.link.chapterId, point.link.section);
    // 封面、主题页上点开的是表所在的那一节；正文里表就在旁边（图｜表切换），点一下只把说明钉住。
    if (mode !== "inline") return ctx.openLine(point.line);
    setPinned((current) => current?.id === point.id ? null : place(event, point.id));
  };

  const total = model.points.length + model.tray.length;
  const legend: VizLegendItem[] = [
    // 只有一条泳道时不画泳道头：条数放进图例最前面，各类型的条数图例里已经有。
    ...(multiLane ? [] : [{ key: "total", label: t("共 {n} 条", { n: total }) }]),
    // 色块换成和图上同形状的记号（不传 cat，图例就不另画方色块）。
    ...model.kinds.map((kind, index) => ({
      key: `kind-${index}`, label: <><Glyph kind={index} />{kind.name}</>, count: kind.count, pressed: !hidden.has(index),
      onToggle: () => setHidden((current) => {
        const next = new Set(current);
        if (next.has(index)) next.delete(index);
        else next.add(index);
        return next;
      }),
    })),
    ...(uncertain ? [{ key: "uncertain", label: <><i className="ob-tl-glyph" data-shape="hollow" aria-hidden="true" />{t("两说／另一说")}</> }] : []),
    ...(linked ? [{ key: "link", label: <><i className="ob-tl-glyph" data-link="" aria-hidden="true" />{t("能点进分册")}</> }] : []),
  ];

  const pointProps = (point: TimelinePoint) => ({
    type: "button" as const,
    "data-cat": point.kind >= 0 ? vizCat(point.kind) : undefined,
    "data-mark": timelineMark(point.kind),
    "data-shape": point.uncertain ? "hollow" : undefined,
    "data-link": point.link?.chapterId ? "" : undefined,
    "aria-label": pointLabel(point, model, t),
    "aria-pressed": mode === "inline" && !point.link?.chapterId ? pinned?.id === point.id : undefined,
    onMouseEnter: (event: MouseEvent<HTMLElement>) => show(event, point.id),
    onMouseLeave: hide,
    onFocus: (event: FocusEvent<HTMLElement>) => show(event, point.id),
    onBlur: hide,
    onClick: (event: MouseEvent<HTMLElement>) => activate(event, point),
  });

  const frac = (at: number) => (at - model.from) / span;
  return <div ref={rootRef} className="ob-tl" data-mode={mode} lang="zh-CN">
    {legend.length > 0 && <VizLegend items={legend} label={t("类型")} />}
    <div ref={plotRef} className="ob-tl-plot">
      {model.lanes.map((lane, laneIndex) => {
        const points = visible.filter((point) => point.lane === laneIndex);
        const tally = lane.tally.flatMap((count, index) => count ? [{ index, count }] : []);
        return <section key={lane.tableLine} className="ob-tl-lane" aria-label={`${lane.name} ${t("{n} 条", { n: lane.rows })}`}>
          {/* 只有一条泳道时，图就在那张表所在的一节里，泳道名就是上面的节标题，不再写一遍。 */}
          {multiLane && <div className="ob-tl-lane-head">
            <strong className="ob-tl-lane-name">{lane.name}</strong>
            <span className="ob-tl-lane-count">{t("{n} 条", { n: lane.rows })}</span>
            {tally.length > 0 && <span className="ob-tl-tally">
              {tally.map(({ index, count }) => <span key={index}><Glyph kind={index} />{model.kinds[index].name} <b>{count}</b></span>)}
            </span>}
          </div>}
          <div className="ob-tl-track">
            {model.ticks.map((year) => <span key={year} className="ob-tl-gridline" aria-hidden="true" style={xStyle(frac(year))} />)}
            {points.map((point) => <button key={point.id} className="ob-tl-dot" {...pointProps(point)}
              style={{ ...xStyle(frac(point.date!.at)), "--lv": levels.get(point.id) ?? 0 } as CSSProperties} />)}
            {/* 点很少时（例如只有一条的表）直接在点上写年月：轴上只有一两个刻度，光看位置读不出是哪一年哪一月。 */}
            {labelPoints && points.map((point) => <span key={`label-${point.id}`} className="ob-tl-dot-label" aria-hidden="true"
              style={{ ...xStyle(frac(point.date!.at)), "--lv": levels.get(point.id) ?? 0 } as CSSProperties}>{formatTimelineDate(point.date, point.time)}</span>)}
          </div>
        </section>;
      })}
      <div className="ob-tl-axis" aria-hidden="true">
        {model.ticks.map((year) => <span key={year} style={xStyle(frac(year))} data-edge={year === model.from ? "start" : year === model.to ? "end" : undefined}>{year}</span>)}
      </div>
    </div>
    {model.tray.length > 0 && <div className="ob-tl-tray">
      <span className="ob-tl-tray-label">{t("年份没写")}</span>
      <ul>
        {model.tray.map((point) => <li key={point.id}>
          <button className="ob-tl-tray-item" {...pointProps(point)}>
            <Glyph kind={point.kind} hollow={point.uncertain} />
            <span>{point.event || point.time}</span>
          </button>
        </li>)}
      </ul>
    </div>}
    {shownTip && shownPoint && <VizTip x={shownTip.x} y={shownTip.y} align={shownTip.align}>
      <TipBody point={shownPoint} model={model} mode={mode} t={t} />
    </VizTip>}
  </div>;
}

/** 图例、泳道头、托盘里的小记号：和图上的点同色同形。 */
function Glyph({ kind, hollow = false }: { kind: number; hollow?: boolean }) {
  return <i className="ob-tl-glyph" data-cat={kind >= 0 ? vizCat(kind) : undefined} data-mark={timelineMark(kind)} data-shape={hollow ? "hollow" : undefined} aria-hidden="true" />;
}

function TipBody({ point, model, mode, t }: { point: TimelinePoint; model: TimelineModel; mode: VizMode; t: Translate }) {
  const head = [formatTimelineDate(point.date, point.time), point.kind >= 0 ? model.kinds[point.kind].name : "", point.uncertain ? t("两说") : ""].filter(Boolean).join(" · ");
  return <>
    <strong>{head}</strong>
    <span className="ob-tl-tip-event">{point.event}</span>
    {point.note && <small>{point.noteLabel}：{point.note}</small>}
    {point.next && <small>{point.nextLabel}：{point.next}</small>}
    {point.extra.map((item) => <small key={item.label}>{item.label}：{item.text}</small>)}
    {point.link?.chapterId
      ? <small className="ob-tl-tip-action">{t("点了打开{label}", { label: point.link.label })}</small>
      : mode !== "inline" && <small className="ob-tl-tip-action">{t("点了翻到表所在的一节")}</small>}
  </>;
}

/** 读屏念的一句：说明框是 aria-hidden，同样的内容放进按钮的名字里。 */
function pointLabel(point: TimelinePoint, model: TimelineModel, t: Translate) {
  const kind = point.kind >= 0 ? `，${model.kinds[point.kind].name}` : "";
  const parts = [`${formatTimelineDate(point.date, point.time)}${kind}：${point.event}`];
  if (point.note) parts.push(`${point.noteLabel}：${point.note}`);
  if (point.next) parts.push(`${point.nextLabel}：${point.next}`);
  if (point.uncertain) parts.push(t("两说"));
  if (point.link?.chapterId) parts.push(t("点了打开{label}", { label: point.link.label }));
  return parts.join("。");
}

const xStyle = (fraction: number) => ({ "--x": Math.min(1, Math.max(0, fraction)) }) as CSSProperties;

/**
 * 每条泳道按时间从左往右放：从底线那层起往上试，某一层上这个点的外缘（含外环、虚线圈）和泳道里已放的任何一个点
 * 横向撞上（见 COLLIDE、CLEARANCE），竖向又叠得超过 STACK_OVERLAP，就再试上一层。所有泳道同一套规则。
 * 竖向也要比：高的标记一层盖不住，邻点得跳过它占着的那几层，不然会钻进别人的圈里、点不着。
 * 只算看得见的点（图例关掉的类别不占位置），所以关掉一类后其余的点会落回底线。
 */
export function stackLevels(points: readonly TimelinePoint[], width: number, from: number, span: number): Map<string, number> {
  const levels = new Map<string, number>();
  const usable = Math.max(1, width - PAD * 2);
  const placed = new Map<number, { x: number; level: number; halfWidth: number; halfHeight: number }[]>();
  for (const point of points) {
    if (!point.date) continue;
    const x = PAD + usable * ((point.date.at - from) / span);
    const { halfWidth, halfHeight } = timelineMarkExtent(point);
    const lane = placed.get(point.lane) ?? [];
    placed.set(point.lane, lane);
    // 在某一层上和已放的点叠得有多深：横、竖两个方向都越界才算撞上，取较浅的那个方向。0 表示这一层放得下。
    const depth = (level: number) => Math.max(0, ...lane.map((other) => Math.min(
      Math.max(COLLIDE, other.halfWidth + halfWidth + CLEARANCE) - Math.abs(other.x - x),
      other.halfHeight + halfHeight - STACK_OVERLAP - Math.abs(other.level - level) * LEVEL_STEP,
    )));
    let level = 0;
    while (level <= MAX_LEVEL && depth(level) > 0) level += 1;
    // 五层都占着（很挤的一小段）：挑叠得最浅的一层；一样深时放高的那层，和原来「压在最上层」一致。
    if (level > MAX_LEVEL) {
      level = MAX_LEVEL;
      for (let candidate = MAX_LEVEL - 1; candidate >= 0; candidate -= 1) if (depth(candidate) < depth(level)) level = candidate;
    }
    lane.push({ x, level, halfWidth, halfHeight });
    levels.set(point.id, level);
  }
  return levels;
}

/** 画布的像素宽：只用来判断撞点。ResizeObserver 不可用或还没量到时用给定的估计值。 */
function useElementWidth(ref: RefObject<HTMLElement | null>, fallback: number) {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
