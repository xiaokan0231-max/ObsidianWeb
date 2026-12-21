import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { calendarDayNumber, calendarLanes, calendarWeekday, type CalendarEvent, type CalendarModel, type CalendarRow } from "@/lib/onboarding-viz/calendar";
import { extendCopy, type CopyTable, type Translate } from "../onboarding-copy";
import { VizLegend, VizTip, vizCat, type VizMode, type VizView, type VizViewContext } from "./shared";
import "../styles/onboarding-viz-calendar.css";

/*
 * 日历：列是窗口里的每一天，行是有安排的报纸。用 CSS grid 排：一天一列，跨天的条直接跨列，
 * 周末底色、今天外框、时间节点虚线都是跨全部行的叠层，所以行高写进 grid-template-rows。
 * 列宽 clamp(20px, (宽 − 140px) / 天数, 32px)：天数多时缩到 20px，放不下就在框里横向滚动。
 */

const CALENDAR_JA: CopyTable = {
  "日历": "カレンダー", "类型": "種類", "今天": "今日", "{m} 月": "{m}月", "{y} 年 {m} 月": "{y}年{m}月",
  "{date}（周{w}）": "{date}（{w}）", "点了翻到「{section}」": "クリックで「{section}」へ移動", "点了翻到原表": "クリックで元の表へ移動",
  "从窗口之前开始": "表示期間より前から", "到窗口之后才结束": "表示期間の後まで続く",
  "另有 {n} 条在 {from}～{to} 之外，切到「表」可以看到。": "ほかに {from}～{to} の範囲外が {n} 件あります。「表」で確認できます。",
  "类型都关掉了，按上面的类型可以再打开。": "すべての種類を非表示にしています。種類のボタンで再表示できます。",
};

const WEEKDAYS: Record<"zh" | "ja", readonly string[]> = { zh: ["日", "一", "二", "三", "四", "五", "六"], ja: ["日", "月", "火", "水", "木", "金", "土"] };
const weekdayName = (weekday: number, t: Translate) => WEEKDAYS[t.locale === "ja" ? "ja" : "zh"][weekday];

/** 「2027-01-05」→「01/05（周二）」。星期由日期字符串算，不经过本机时区。 */
function dayText(date: string, t: Translate): string {
  const number = calendarDayNumber(date);
  const short = date.slice(5).replace("-", "/");
  return number === null ? date : t("{date}（周{w}）", { date: short, w: weekdayName(calendarWeekday(number), t) });
}

function spanText(event: CalendarEvent, t: Translate): string {
  return event.startDate === event.endDate ? dayText(event.startDate, t) : `${dayText(event.startDate, t)}～${dayText(event.endDate, t)}`;
}

/**
 * 单日 chip 放不下全名时写的一个字；只给画成单日 chip 的类型（single）配，跨天的条总写得下全名。
 * 首字和窗口里其他类型（shown，含只画成跨天条的）的首字都不撞就用首字（「合併号」写「合」）；
 * 撞了的（「休刊」和跨天条上写着的「休業」）取名字里第一个还没被占的字（「刊」），不靠颜色也分得开；
 * 名字里的字都被占了才写序号。
 * 不用两字简写：三个字的类型名截成两字（「合併号」→「合併」）读起来像另一个词，图例里也对不上。
 */
export function calendarChipLetters(names: readonly string[], single: readonly boolean[], shown: readonly boolean[]): string[] {
  const chars = names.map((name) => Array.from(name.trim()));
  const firsts = chars.map((list, index) => shown[index] || single[index] ? list[0] ?? "" : "");
  const letters = chars.map((list, index) => single[index] && firsts.indexOf(list[0]) === firsts.lastIndexOf(list[0]) ? list[0] : "");
  // 首字被别的类型用着（写在跨天条上，或是别类的代号）就不能再当代号。
  const taken = new Set([...letters.filter(Boolean), ...firsts.filter((first, index) => first && !single[index])]);
  chars.forEach((list, index) => {
    if (!single[index] || letters[index]) return;
    const letter = [...list.slice(1), ...list.slice(0, 1)].find((char) => /[\p{L}\p{N}]/u.test(char) && !taken.has(char)) ?? String(index + 1);
    letters[index] = letter;
    taken.add(letter);
  });
  return letters;
}

type Tip = { key: string; x: number; y: number; align: "start" | "center" | "end"; content: ReactNode };

/** 说明框放在 chip 上方；靠左右两边时朝里对齐。坐标相对整张日历（滚动框外层），横向滚动后也对得上。 */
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

const Calendar: VizView<CalendarModel> = function Calendar({ model, mode, ctx }) {
  return <CalendarChart model={model} mode={mode} ctx={ctx} />;
};

export default Calendar;

function CalendarChart({ model, mode, ctx }: { model: CalendarModel; mode: VizMode; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, CALENDAR_JA);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set());
  const { root, tip, show, hide } = useTip();
  const section = ctx.source.tables[0]?.h2 ?? null;
  const hint = section ? t("点了翻到「{section}」", { section }) : t("点了翻到原表");
  const days = model.days.length;
  const letters = calendarChipLetters(
    model.kinds.map((kind) => kind.name),
    model.kinds.map((_, index) => model.rows.some((row) => row.events.some((event) => event.kind === index && event.end === event.start))),
    model.kinds.map((kind) => kind.count > 0),
  );

  // 关掉某些类型后，剩下的安排重新错行，免得留出空行；一个都不剩的报纸整行不画。
  const rows = model.rows
    .map((row) => {
      const events = row.events.filter((event) => !hidden.has(event.kind));
      return { row, events, ...calendarLanes(events) };
    })
    .filter((item) => item.events.length);
  // 行线：标签行若干、月份行、日期行，然后每家报纸按它错开的行数占高。
  const labelRows = model.labelRows;
  const monthRow = labelRows + 1;
  const dayRow = labelRows + 2;
  const firstPaper = labelRows + 3;
  const template = [
    ...Array.from({ length: labelRows }, () => "var(--ob-cal-label)"), "var(--ob-cal-month)", "var(--ob-cal-day)",
    ...rows.map((item) => `calc(var(--ob-cal-lane) * ${item.count})`),
  ].join(" ");
  const gridStyle: CSSProperties = {
    gridTemplateColumns: `minmax(96px, 140px) repeat(${days}, clamp(20px, calc((100% - 140px) / ${days}), 32px))`,
    gridTemplateRows: template,
  };
  const column = (index: number) => index + 2;
  const bodyRows = `${dayRow} / -1`;

  const months = monthSpans(model);

  return <div ref={root} className="ob-cal" data-mode={mode}>
    <div className="ob-cal-scroll" role="region" tabIndex={0} aria-label={t("日历")}>
      <div className="ob-cal-grid" style={gridStyle}>
        {/* 叠层：周末底色、时间节点的虚线、今天的外框。排在最前，chip 画在它们上面。 */}
        {model.days.map((day, index) => day.weekend && <span key={`weekend-${index}`} className="ob-cal-weekend" aria-hidden="true" style={{ gridColumn: column(index), gridRow: bodyRows }} />)}
        {model.days.map((day, index) => day.milestones.length > 0 && <span key={`milestone-${index}`} className="ob-cal-milestone-col" aria-hidden="true" style={{ gridColumn: column(index), gridRow: bodyRows }} />)}

        {model.labels.map((label, index) => <span key={`label-${index}`} className="ob-cal-label" data-kind={label.kind} data-align={label.align}
          style={{ gridColumn: column(label.index), gridRow: label.lane + 1 }} lang={label.kind === "today" ? undefined : "zh-CN"}>
          {label.kind === "today" ? `▼ ${t("今天")}` : `◆ ${label.text}`}
        </span>)}

        {months.map((month) => <span key={`${month.year}-${month.month}`} className="ob-cal-month" aria-hidden="true" style={{ gridColumn: `${column(month.start)} / ${column(month.end) + 1}`, gridRow: monthRow }}>
          {month.withYear ? t("{y} 年 {m} 月", { y: month.year, m: month.month }) : t("{m} 月", { m: month.month })}
        </span>)}

        {model.days.map((day, index) => <span key={day.date} className="ob-cal-day" data-weekend={day.weekend || undefined} data-today={day.today || undefined}
          data-milestone={day.milestones.length > 0 || undefined} style={{ gridColumn: column(index), gridRow: dayRow }} title={dayText(day.date, t)} aria-hidden="true">
          <b>{day.day}</b>
          <small>{weekdayName(day.weekday, t)}</small>
        </span>)}

        {rows.map(({ row, events, lanes }, position) => {
          const gridRow = firstPaper + position;
          return <PaperRow key={row.paper} row={row} gridRow={gridRow}>
            {events.map((event, index) => {
              const kind = model.kinds[event.kind];
              const multi = event.end > event.start;
              const key = `${row.paper}-${index}`;
              const clipped = [event.clipStart && t("从窗口之前开始"), event.clipEnd && t("到窗口之后才结束")].filter(Boolean).join("，");
              const label = [row.paper, kind.name, spanText(event, t), event.note, clipped, hint].filter(Boolean).join(" · ");
              const content = <>
                <strong lang="zh-CN">{row.paper}</strong>
                <span><span lang="zh-CN">{kind.name}</span> · {spanText(event, t)}</span>
                {event.note && <small lang="zh-CN">{event.note}</small>}
                {event.extras.map((extra) => <small key={extra.label} lang="zh-CN">{extra.label}：{extra.value}</small>)}
                <small>{hint}</small>
              </>;
              const style: CSSProperties = { gridColumn: `${column(event.start)} / ${column(event.end) + 1}`, gridRow, marginTop: `calc(var(--ob-cal-lane) * ${lanes[index]} + 3px)` };
              const letter = letters[event.kind];
              return <button key={key} type="button" className="ob-cal-event" data-cat={vizCat(event.kind)} data-span={multi ? "multi" : "single"} data-len={multi ? undefined : Math.min(7, Array.from(kind.name).length)}
                data-clip-start={event.clipStart || undefined} data-clip-end={event.clipEnd || undefined} style={style} aria-label={label}
                onClick={() => ctx.openLine(event.line)}
                onMouseEnter={(mouse) => show(key, mouse.currentTarget, content)} onMouseLeave={() => hide(key)}
                onFocus={(focus) => show(key, focus.currentTarget, content)} onBlur={() => hide(key)}>
                {event.clipStart && <span className="ob-cal-clip" aria-hidden="true">◂</span>}
                <span className="ob-cal-event-text" lang="zh-CN">{kind.name}</span>
                {!multi && letter && letter !== kind.name && <span className="ob-cal-event-short" lang="zh-CN" aria-hidden="true">{letter}</span>}
                {event.clipEnd && <span className="ob-cal-clip" aria-hidden="true">▸</span>}
              </button>;
            })}
          </PaperRow>;
        })}

        {/* 今天：accent 外框圈住整列（形状本身就是区分，不只靠颜色），列头另写「今天」。 */}
        {model.today >= 0 && <span className="ob-cal-today" aria-hidden="true" style={{ gridColumn: column(model.today), gridRow: bodyRows }} />}
      </div>
    </div>

    {!rows.length && <p className="ob-cal-note">{t("类型都关掉了，按上面的类型可以再打开。")}</p>}

    {/* 单日 chip 的代号不是首字时（撞了首字的「刊」「業」），图例里把代号写在名字前面，读者才对得上。 */}
    <VizLegend label={t("类型")} items={model.kinds.flatMap((kind, index) => kind.count ? [{
      key: kind.name, cat: vizCat(index), count: kind.count,
      label: letters[index] && letters[index] !== Array.from(kind.name)[0]
        ? <><span className="ob-cal-key-letter" lang="zh-CN" aria-hidden="true">{letters[index]}</span><span lang="zh-CN">{kind.name}</span></>
        : <span lang="zh-CN">{kind.name}</span>,
      pressed: !hidden.has(index),
      onToggle: () => setHidden((current) => {
        const next = new Set(current);
        if (next.has(index)) next.delete(index);
        else next.add(index);
        return next;
      }),
    }] : [])} />

    {model.outside > 0 && <p className="ob-cal-note">{t("另有 {n} 条在 {from}～{to} 之外，切到「表」可以看到。", { n: model.outside, from: model.from, to: model.to })}</p>}

    {tip && <VizTip x={tip.x} y={tip.y} align={tip.align}>{tip.content}</VizTip>}
  </div>;
}

function PaperRow({ row, gridRow, children }: { row: CalendarRow; gridRow: number; children: ReactNode }) {
  return <>
    <span className="ob-cal-paper" style={{ gridRow }} lang="zh-CN" title={row.paper}><span>{row.paper}</span></span>
    <span className="ob-cal-row-rule" aria-hidden="true" style={{ gridRow }} />
    {children}
  </>;
}

/** 月份行：连续同月的日子合成一格。跨年时，或是窗口第一个月，写上年份；只有一两天的月份只写月。 */
function monthSpans(model: CalendarModel) {
  const spans: { year: number; month: number; start: number; end: number; withYear: boolean }[] = [];
  model.days.forEach((day, index) => {
    const last = spans.at(-1);
    if (last && last.year === day.year && last.month === day.month) last.end = index;
    else spans.push({ year: day.year, month: day.month, start: index, end: index, withYear: false });
  });
  spans.forEach((span, index) => {
    const yearChanged = index === 0 || spans[index - 1].year !== span.year;
    span.withYear = yearChanged && span.end - span.start >= 4;
  });
  return spans;
}
