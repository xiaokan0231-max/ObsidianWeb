import { useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { DAY_AXIS_END, DAY_AXIS_START, dayAxisMinute, formatDayClock, tokyoClockMinutes, type DayEvent, type DayModel } from "@/lib/onboarding-viz/day";
import { extendCopy, type CopyTable, type Translate } from "../onboarding-copy";
import { VizLegend, VizTip, vizCat, type VizMode, type VizView, type VizViewContext } from "./shared";
import "../styles/onboarding-viz-day.css";

/*
 * 一天的泳道图。横轴是 06:00 到次日 06:00：报纸的一天从凌晨开印、清晨送到收尾，按自然日从 0 点切会把一段工作劈成两半。
 * 位置全用百分比：图在正文、封面、主题页的宽度都不同，不必量尺寸再算像素。
 */

const DAY_JA: CopyTable = {
  "一天的时间带": "一日のタイムライン", "阶段": "段階", "次日": "翌日", "现在 {time}": "現在 {time}",
  "依据：{basis}": "根拠：{basis}", "没有时刻：": "時刻の記載なし：",
  "点了翻到「{section}」": "クリックで「{section}」へ移動", "点了翻到工序表": "クリックで工程表へ移動",
  "第 {n} 项": "{n}番目",
};

const SPAN = DAY_AXIS_END - DAY_AXIS_START;
const percent = (minute: number) => ((minute - DAY_AXIS_START) / SPAN) * 100;
const round = (value: number) => Math.round(value * 1000) / 1000;

// 「现在」每半分钟对一次表。服务端和首次水合时没有「现在」，不画线：两边的分钟数不一定相同。
const subscribeClock = (notify: () => void) => {
  const timer = setInterval(notify, 30_000);
  return () => clearInterval(timer);
};
const clockSnapshot = () => dayAxisMinute(tokyoClockMinutes(new Date()));
const serverClock = () => null;

type Tip = { key: string; x: number; y: number; align: "start" | "center" | "end"; content: ReactNode };

/** 悬停、聚焦时的说明框：按记号在图里的位置放在它上方，靠两边时朝里对齐，不被外框切掉。 */
function useTip() {
  const root = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const show = (key: string, element: Element, content: ReactNode) => {
    const box = root.current?.getBoundingClientRect();
    if (!box) return;
    const mark = element.getBoundingClientRect();
    const center = mark.left + mark.width / 2 - box.left;
    const align = center < 150 ? "start" : center > box.width - 150 ? "end" : "center";
    const x = align === "start" ? Math.max(0, mark.left - box.left) : align === "end" ? Math.min(box.width, mark.right - box.left) : center;
    setTip({ key, x, y: mark.top - box.top, align, content });
  };
  const hide = (key: string) => setTip((current) => current?.key === key ? null : current);
  return { root, tip, show, hide };
}

const Day: VizView<DayModel> = function Day({ model, mode, ctx }) {
  return <DayChart model={model} mode={mode} ctx={ctx} />;
};

export default Day;

function DayChart({ model, mode, ctx }: { model: DayModel; mode: VizMode; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, DAY_JA);
  const now = useSyncExternalStore(subscribeClock, clockSnapshot, serverClock);
  const { root, tip, show, hide } = useTip();
  const hasTrack = model.track !== null && model.events.some((event) => event.marks.length);
  const untimed = model.events.filter((event) => !event.marks.length);
  const lastLane = 1 + model.lanes.length + (hasTrack ? 1 : 0);
  // 行高写进模板：竖带、刻度线、「现在」线要用 grid-row: 1 / -1 跨过全部行，隐式行做不到。
  // 轴下面另留一行给「现在 HH:MM」：放在轴那一行会盖住旁边的刻度字（药丸约 64px 宽，两小时一格只有 65–80px）。
  // 服务端不画「现在」也照样留着这一行，水合后图不会往下长一截。
  const rows = ["var(--ob-day-head)", ...model.lanes.map(() => "var(--ob-day-lane)"), ...(hasTrack ? [`calc(var(--ob-day-event) * ${model.eventRows} + 8px)`] : []), "var(--ob-day-axis)", "var(--ob-day-nowrow)"];
  const midnight = 24 * 60;

  const hover = (key: string, content: ReactNode) => ({
    onMouseEnter: (event: { currentTarget: Element }) => show(key, event.currentTarget, content),
    onFocus: (event: { currentTarget: Element }) => show(key, event.currentTarget, content),
    onMouseLeave: () => hide(key),
    onBlur: () => hide(key),
  });

  return <div ref={root} className="ob-day" data-mode={mode}>
    <div className="ob-day-grid" style={{ gridTemplateRows: rows.join(" ") }}>
      {/* 底层：每 2 小时一条刻度线；0 点那条加深，标出「次日」从这里开始。 */}
      <div className="ob-day-plot ob-day-rules" aria-hidden="true" style={{ gridRow: `2 / ${lastLane + 1}` }}>
        {model.ticks.map((tick) => <span key={tick} className="ob-day-rule" data-midnight={tick === midnight || undefined} style={{ left: `${round(percent(tick))}%` }} />)}
      </div>

      {model.lanes.map((lane, laneIndex) => <LaneRow key={lane.name} row={laneIndex + 2} name={lane.name}>
        {lane.segments.flatMap((segment, index) => {
          const phase = model.phases[segment.phase];
          const label = `${lane.name} · ${phase.name} ${segment.startText}–${segment.endText}${segment.basis ? ` · ${t("依据：{basis}", { basis: segment.basis })}` : ""}`;
          const content = <>
            <strong>{phase.name} {segment.startText}–{segment.endText}</strong>
            <small>{lane.name}</small>
            {segment.basis && <small>{t("依据：{basis}", { basis: segment.basis })}</small>}
            {segment.extras.map((extra) => <small key={extra.label}>{extra.label}：{extra.value}</small>)}
          </>;
          const key = `seg-${laneIndex}-${index}`;
          return segment.pieces.map((piece, part) => <span key={`${key}-${part}`} className="ob-day-seg" data-cat={vizCat(segment.phase)}
            style={{ left: `${round(percent(piece.start))}%`, width: `${round(percent(piece.end) - percent(piece.start))}%` }}
            // 折回轴首的第二截只是同一段的延续：读屏和 Tab 只认第一截。
            {...(part === 0 ? { role: "img", tabIndex: 0, "aria-label": label } : { "aria-hidden": true })}
            {...hover(key, content)} />);
        })}
        {/*
          * 色块里的阶段名另起一层、叠在「现在」线上面：色块在线下面（线要从色块上穿过去才看得出「现在」在哪一段），
          * 字写在色块里就会被线切开。这一层和色块同位同宽、不接鼠标，悬停和焦点照旧落在下面的色块上。
          */}
        {lane.segments.flatMap((segment, index) => segment.pieces.map((piece, part) => <span key={`text-${laneIndex}-${index}-${part}`} className="ob-day-seg-text"
          data-cat={vizCat(segment.phase)} aria-hidden="true"
          style={{ left: `${round(percent(piece.start))}%`, width: `${round(percent(piece.end) - percent(piece.start))}%` }}>
          <span lang="zh-CN">{model.phases[segment.phase].name}</span>
        </span>))}
      </LaneRow>)}

      {hasTrack && <LaneRow row={model.lanes.length + 2} name={model.track ?? ""} kind="events">
        {model.events.filter((event) => event.marks.length).map((event) => <EventMark key={event.number} event={event} t={t}
          onOpen={() => ctx.openLine(event.line)} {...hover(`event-${event.number}`, <EventTip event={event} t={t} />)} />)}
      </LaneRow>}

      {/* 竖带叠在泳道上面（半透明），所以排在泳道之后。 */}
      {model.bands.map((band, index) => band.pieces.map((piece, part) => <div key={`band-${index}-${part}`} className="ob-day-plot ob-day-band-layer" aria-hidden="true" style={{ gridRow: `1 / ${lastLane + 1}` }}>
        <span className="ob-day-band" style={{ left: `${round(percent(piece.start))}%`, width: `${round(percent(piece.end) - percent(piece.start))}%` }}>
          {part === 0 && <span className="ob-day-band-label">{band.name} {band.startText}–{band.endText}</span>}
        </span>
      </div>))}

      <div className="ob-day-plot ob-day-axis" aria-hidden="true" style={{ gridRow: lastLane + 1 }}>
        {model.ticks.map((tick, index) => <span key={tick} className="ob-day-tick" data-edge={index === 0 ? "start" : index === model.ticks.length - 1 ? "end" : undefined} style={{ left: `${round(percent(tick))}%` }}>
          {formatDayClock(tick)}{tick === midnight && <small>{t("次日")}</small>}
        </span>)}
      </div>

      {now !== null && <div className="ob-day-plot ob-day-now-layer" aria-hidden="true" style={{ gridRow: `2 / ${lastLane + 3}` }}>
        <span className="ob-day-now" data-edge={percent(now) > 88 ? "end" : percent(now) < 12 ? "start" : undefined} style={{ left: `${round(percent(now))}%` }}>
          <span className="ob-day-now-label">{t("现在 {time}", { time: formatDayClock(now) })}</span>
        </span>
      </div>}
    </div>

    {/* 色块里写不下全名时写成「编辑…」或干脆不写，不再换成一个代号，所以图例只写全名。 */}
    <VizLegend label={t("阶段")} items={model.phases.map((phase, index) => ({
      key: phase.name, cat: vizCat(index), count: phase.count, label: <span lang="zh-CN">{phase.name}</span>,
    }))} />

    {untimed.length > 0 && <div className="ob-day-untimed">
      <span className="ob-day-untimed-head">{model.track ?? ""}{t("没有时刻：")}</span>
      <ul>
        {untimed.map((event) => <li key={event.number}>
          <button type="button" onClick={() => ctx.openLine(event.line)} title={sectionHint(event, t)}>
            <span className="ob-day-num" aria-hidden="true">{event.number}</span>
            <span lang="zh-CN"><b>{event.time}</b> {event.what}</span>
            <span className="sr-only">{sectionHint(event, t)}</span>
          </button>
        </li>)}
      </ul>
    </div>}

    {tip && <VizTip x={tip.x} y={tip.y} align={tip.align}>{tip.content}</VizTip>}
  </div>;
}

function LaneRow({ row, name, kind, children }: { row: number; name: string; kind?: "events"; children: ReactNode }) {
  return <>
    <span className="ob-day-lane-name" data-kind={kind} style={{ gridRow: row }} lang="zh-CN">{name}</span>
    <div className="ob-day-plot ob-day-track" data-kind={kind} style={{ gridRow: row }}>{children}</div>
  </>;
}

const sectionHint = (event: DayEvent, t: Translate) => event.section ? t("点了翻到「{section}」", { section: event.section }) : t("点了翻到工序表");

function EventTip({ event, t }: { event: DayEvent; t: Translate }) {
  return <>
    <strong lang="zh-CN">{event.time}</strong>
    <span lang="zh-CN">{event.what}</span>
    {event.extras.map((extra) => <small key={extra.label} lang="zh-CN">{extra.label}：{extra.value}</small>)}
    <small>{sectionHint(event, t)}</small>
  </>;
}

type Handlers = { onMouseEnter: (event: { currentTarget: Element }) => void; onFocus: (event: { currentTarget: Element }) => void; onMouseLeave: () => void; onBlur: () => void };

/**
 * 工序表的一行：一个时刻是一个点，「、」隔开的几个时刻是连着虚线的几个点，「–」连着的是一段条。
 * 整组是一个按钮（点了翻到工序表那一页），序号圈对应原表的第几行。
 * 组的宽度多出左右各 9px 给序号圈，组内记号按「9px + 比例 ×（宽 − 18px）」放，和轴上的时刻对齐。
 */
function EventMark({ event, t, onOpen, ...handlers }: { event: DayEvent; t: Translate; onOpen: () => void } & Handlers) {
  const from = Math.min(...event.marks.map((mark) => mark.start));
  const to = Math.max(...event.marks.map((mark) => mark.end));
  const span = to - from;
  const at = (minute: number) => round(span ? (minute - from) / span : 0);
  const kind = event.marks.some((mark) => mark.end > mark.start) ? "range" : event.marks.length > 1 ? "multi" : "point";
  const style: CSSProperties = {
    left: `calc(${round(percent(from))}% - 9px)`,
    width: `calc(${round(percent(to) - percent(from))}% + 18px)`,
    top: `calc(var(--ob-day-event) * ${event.row} + 4px)`,
  };
  const label = `${t("第 {n} 项", { n: event.number })}：${event.time} · ${event.what} · ${sectionHint(event, t)}`;
  return <button type="button" className="ob-day-event" data-kind={kind} style={style} aria-label={label} onClick={onOpen} {...handlers}>
    {kind === "multi" && <span className="ob-day-event-link" style={{ left: "9px", right: "9px" }} />}
    {event.marks.map((mark, index) => mark.end > mark.start
      ? <span key={index} className="ob-day-event-bar" style={{ left: `calc(9px + ${at(mark.start)} * (100% - 18px))`, width: `calc(${round(at(mark.end) - at(mark.start))} * (100% - 18px))` }} />
      : index > 0 && <span key={index} className="ob-day-event-dot" style={{ left: `calc(9px + ${at(mark.start)} * (100% - 18px))` }} />)}
    <span className="ob-day-num" style={{ left: `calc(9px + ${at(event.marks[0].start)} * (100% - 18px))` }}>{event.number}</span>
  </button>;
}
