"use client";

import { Fragment, useId, useMemo, useState, type ReactNode } from "react";
import { prepInlineText } from "@/lib/interview-prep-doc";
import type { OnboardingView } from "@/lib/interview-prep-onboarding";
import type { OnboardingLocation } from "@/lib/onboarding-location";
import { pageIndexForLine, readingPages } from "@/lib/onboarding-pages";
import { defaultVizTitle, vizCell, type VizCompanion, type VizMainType, type VizSource, type VizTable } from "@/lib/onboarding-viz-spec";
import { buildViz } from "@/lib/onboarding-viz/index";
import type { CalendarModel } from "@/lib/onboarding-viz/calendar";
import type { DayModel } from "@/lib/onboarding-viz/day";
import type { IoModel } from "@/lib/onboarding-viz/io";
import type { MatrixModel } from "@/lib/onboarding-viz/matrix";
import type { StationsModel } from "@/lib/onboarding-viz/stations";
import type { TimelineModel } from "@/lib/onboarding-viz/timeline";
import type { WaffleModel } from "@/lib/onboarding-viz/waffle";
import type { WordsModel } from "@/lib/onboarding-viz/words";
import { extendCopy, type CopyTable, type Translate } from "../onboarding-copy";
import Calendar from "./Calendar";
import Day from "./Day";
import Io from "./Io";
import Matrix from "./Matrix";
import Stations from "./Stations";
import Timeline from "./Timeline";
import Waffle from "./Waffle";
import Words, { wordsDrawnSources, wordsOwnSummary } from "./Words";
import type { VizChapterSources, VizMode, VizRenderContext, VizView, VizViewContext } from "./shared";
import "../styles/onboarding-viz.css";

export { VizLegend, VizTip, vizCat } from "./shared";
export type { VizChapterSources, VizLegendItem, VizMode, VizRenderContext, VizView, VizViewContext, VizViewProps } from "./shared";

/*
 * 笔记里标了 <!-- viz:… --> 的表在页面上画成图。这里只管外框：取数（lib 的 build）、成败、图｜表切换、读屏说明；
 * 具体怎么画在各图组件里。任何一步不成都退回原表并说清原因：图是原表的另一种看法，不能让内容消失。
 */

type VizModels = {
  stations: StationsModel; io: IoModel; day: DayModel; waffle: WaffleModel;
  calendar: CalendarModel; timeline: TimelineModel; words: WordsModel; matrix: MatrixModel;
};

/** 图种 → 画法。与 lib/onboarding-viz/index.ts 的 VIZ_BUILDERS 一一对应。 */
export const VIZ_VIEWS: { readonly [T in VizMainType]: VizView<VizModels[T]> } = { stations: Stations, io: Io, day: Day, waffle: Waffle, calendar: Calendar, timeline: Timeline, words: Words, matrix: Matrix };

const isViewType = (type: string): type is VizMainType => Object.hasOwn(VIZ_VIEWS, type);

// build 和画法按同一个图种配对，model 的具体类型由各图种自己保证；外框只是转手。
const viewFor = (type: VizMainType) => VIZ_VIEWS[type] as unknown as VizView<unknown>;

/*
 * 外框默认「图画的就是这一份来源，读屏说明就是 build 的摘要」。不合这个默认的图种在这里写明，由画法自己给答案：
 * - drawn：这个场合图实际画了哪几册的哪些来源。「表」照这一批列，否则图里有的词在表里找不到；返回 null 就是只画这一份。
 * - ownSummary：这个场合画的卡和 build 数的不是同一批（封面只摆 preset、主题页随筛选变），说明由画法自己写，外框不挂摘要。
 */
type VizFrameRule = {
  drawn?: (mode: VizMode, group: readonly VizChapterSources[]) => readonly VizChapterSources[] | null;
  ownSummary?: (mode: VizMode) => boolean;
};
const VIZ_FRAME_RULES: { readonly [T in VizMainType]?: VizFrameRule } = {
  words: { drawn: wordsDrawnSources, ownSummary: wordsOwnSummary },
};

const FRAME_JA: CopyTable = { "图例": "凡例", "附表": "付表", "第 {n} 册": "第{n}分冊" };

/** 页面建一份给全部图共用；调用方用 useMemo 包住，换页时图不必重算。 */
export function vizRenderContext({ today, view, open, t }: {
  today: string;
  view: Pick<OnboardingView, "milestones" | "chapterGroups">;
  open: (location: OnboardingLocation) => void;
  t: Translate;
}): VizRenderContext {
  return {
    today,
    milestones: view.milestones.map((milestone) => ({ date: milestone.date, title: prepInlineText(milestone.title).trim() })),
    chapters: view.chapterGroups.flatMap((group) => group.chapters),
    open, t,
  };
}

export type VizBlockProps = {
  source: VizSource;
  mode: VizMode;
  ctx: VizRenderContext;
  /** 来源所在的分册。主题页同时画几册的图，所以按图给，不放进页面环境。 */
  chapterId: string;
  /** 这一册的正文（和 scanVizSources 用的同一份）：点图翻到「表所在的页」时拆页用。不给时按表上方的 H2 找。 */
  content?: string;
  /** 原表。正文原位由 MarkdownDocument 的 renderTable 给（脚注照常可点）；封面、主题页不给时画一张纯文字表。 */
  renderDefault?: () => ReactNode;
  /** 主题页给的本组各册来源。 */
  group?: readonly VizChapterSources[];
  /** 覆盖默认标题（title= 参数、表上方的 H3／H2）。 */
  title?: string;
};

const NO_GROUP: readonly VizChapterSources[] = [];

export function VizBlock({ source, mode, ctx, chapterId, content, renderDefault, group = NO_GROUP, title }: VizBlockProps) {
  const chapter = useMemo(() => ctx.chapters.find((item) => item.id === chapterId) ?? null, [ctx.chapters, chapterId]);
  const short = chapter?.short;
  const { today, milestones } = ctx;
  const result = useMemo(() => buildViz(source, { chapterId, chapterShort: short, today, milestones }), [source, chapterId, short, today, milestones]);
  const viewCtx = useMemo((): VizViewContext => {
    const chapterOf = (id: string) => ctx.chapters.find((item) => item.id === id) ?? null;
    const openChapter = (id: string, section: string | null = null) => ctx.open({ kind: "chapter", id, section: section || null });
    const openLine = (line: number) => {
      // 只在点击时拆页：一页上可能有好几张图，没人点就不必每张都拆一遍。
      if (content) {
        const pages = readingPages(content);
        const index = pageIndexForLine(pages, line);
        if (index >= 0) return openChapter(chapterId, index === 0 ? null : pages[index].key);
      }
      const tables = [...source.tables, ...source.companions.map((companion) => companion.table)];
      const table = tables.find((item) => line >= item.line && line < item.end) ?? tables[0];
      openChapter(chapterId, table?.h2 ?? null);
    };
    return { ...ctx, chapterId, chapter, source, group, chapterOf, openChapter, openLine };
  }, [ctx, chapterId, chapter, source, group, content]);
  const type = source.marker.type;
  const rule = isViewType(type) ? VIZ_FRAME_RULES[type] : undefined;
  const label = title || defaultVizTitle(source);
  // 只在切到「表」、画不出时才排：图画了哪几册，表就按册分组列哪几册。
  const original = renderDefault ?? (() => <VizSourceTables groups={vizTableGroups(source, rule?.drawn?.(mode, group) ?? null, ctx.chapters)} label={label} t={ctx.t} />);

  if (!result.ok) return <VizFallback type={type} mode={mode} reason={result.reason} t={ctx.t} original={original} />;
  if (!isViewType(type)) return <VizFallback type={type} mode={mode} reason="这种图还没有画法" t={ctx.t} original={original} />;
  // 按图种加 key：画法函数在 VizFrame 里直接调用，换了图种就整个重建，里面的 hook 顺序才不会乱。
  return <VizFrame key={type} type={type} mode={mode} model={result.model} summary={rule?.ownSummary?.(mode) ? "" : result.summary} warnings={result.warnings}
    ctx={viewCtx} title={label} infer={source.marker.flags.includes("infer")} original={original} />;
}

/** summary 为空时不挂读屏说明（图种自己在图里写了，见 VIZ_FRAME_RULES）。 */
function VizFrame({ type, mode, model, summary, warnings, ctx, title, infer, original }: {
  type: VizMainType; mode: VizMode; model: unknown; summary: string; warnings: readonly string[];
  ctx: VizViewContext; title: string; infer: boolean; original: () => ReactNode;
}) {
  const [shown, setShown] = useState<"chart" | "table">("chart");
  const titleId = useId();
  const summaryId = useId();
  const { t } = ctx;
  // 切到「表」时也照样调用：画法里若有 hook，每次渲染都得走到。
  const body = viewFor(type)({ model, mode, ctx });
  if (body === null || body === undefined || typeof body === "boolean") return <VizFallback type={type} mode={mode} reason="这种图还没有画法" t={t} original={original} />;
  return <figure className="ob-viz" data-viz={type} data-mode={mode} data-shown={shown} aria-labelledby={title ? titleId : undefined} aria-describedby={summary ? summaryId : undefined}>
    <div className="ob-viz-head">
      {/* 封面版、主题页的图标题只写一行、放不下就省略（「图｜表」留在同一行，同排卡片的图顶部才齐），悬停看全文。 */}
      {title && <strong id={titleId} className="ob-viz-title" lang="zh-CN" title={mode === "inline" ? undefined : title}>{title}</strong>}
      {infer && <span className="ob-viz-badge" data-kind="infer">{t("含推断")}</span>}
      <div className="ob-viz-toggle" role="group" aria-label={t("图和原表")}>
        <button type="button" aria-pressed={shown === "chart"} onClick={() => setShown("chart")}>{t("图")}</button>
        <button type="button" aria-pressed={shown === "table"} onClick={() => setShown("table")}>{t("表")}</button>
      </div>
    </div>
    {/* 标题、图例里写的数和表格算出来的对不上：图照画，但要让人看见，去改笔记。 */}
    {warnings.length > 0 && <ul className="ob-viz-warnings" aria-label={t("图里的数和笔记对不上")} lang="zh-CN">
      {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
    </ul>}
    <div className="ob-viz-body">{shown === "chart" ? body : original()}</div>
    {summary && <figcaption id={summaryId} className="sr-only" lang="zh-CN">{summary}</figcaption>}
  </figure>;
}

/** 画不出来：原表照常显示，上面一行说明原因。原因来自笔记的结构检查，是中文。 */
function VizFallback({ type, mode, reason, t, original }: { type: string; mode: VizMode; reason: string; t: Translate; original: () => ReactNode }) {
  return <div className="ob-viz-fallback" data-viz={type} data-mode={mode}>
    <p className="ob-viz-unreadable">{t("这张图读不出：{reason}", { reason: t(reason) })}</p>
    {original()}
  </div>;
}

/** 原表视图里的一组：拼了几册的图一册一组，组名是册名；只画这一份来源时只有一组，不写组名。 */
type VizTableGroup = { name: string | null; number: number | null; sources: readonly VizSource[] };

function vizTableGroups(source: VizSource, drawn: readonly VizChapterSources[] | null, chapters: VizRenderContext["chapters"]): VizTableGroup[] {
  if (!drawn) return [{ name: null, number: null, sources: [source] }];
  return drawn.map((item) => {
    const chapter = chapters.find((entry) => entry.id === item.chapterId);
    return { name: chapter ? chapter.short || chapter.title : item.chapterId, number: chapter?.number ?? null, sources: item.sources };
  });
}

/**
 * 封面、主题页没有正文渲染器可借时的原表：只有纯文字，链接和脚注要回正文里看。
 * 附表（图例、近路、工序）跟在主表后面一起列：图里画了它们的内容，表里不列就找不到。
 * 读不出的附表也列：图上「××读不出」的提示说的就是它，切到表要能看到原样。
 * 册名、附表名这类小标题借用图名的字样（.ob-viz-title）：它们和图名同一级，不另起一套样式。
 * 小标题用 div 不用 p：正文样式（.markdown-document p 之类）比单个类名具体，会把字号和上下边距换掉。
 */
function VizSourceTables({ groups, label, t: baseT }: { groups: readonly VizTableGroup[]; label: string; t: Translate }) {
  const t = extendCopy(baseT, FRAME_JA);
  return <div className="ob-viz-tables">
    {groups.map((group, index) => {
      const number = group.number === null ? "" : `（${t("第 {n} 册", { n: group.number })}）`;
      // 几册的表排在一起时，每张表的读屏名带上册名和它自己的小节，不然几十张表都叫同一个图名。
      const tableLabel = (table: VizTable) => group.name ? `${group.name}${number} · ${table.h3 || table.h2 || label}` : label;
      return <Fragment key={index}>
        {group.name && <div className="ob-viz-title"><span lang="zh-CN">{group.name}</span>{number}</div>}
        {group.sources.map((source) => <Fragment key={source.marker.line}>
          {source.tables.map((table) => <VizPlainTable key={table.line} table={table} label={tableLabel(table)} />)}
          {source.companions.map((companion) => <VizCompanionTable key={companion.table.line} companion={companion} label={label} t={t} />)}
        </Fragment>)}
      </Fragment>;
    })}
  </div>;
}

/**
 * 附表前面写一行小标题，免得被当成主表的续表：图例写「图例」，近路、工序这类写「附表」，后面接它自己的标题或小节；
 * 和图名同名（同一节里）时只写这两个字。图例类附表的类型名都以 -legend 结尾。
 */
function VizCompanionTable({ companion, label, t }: { companion: VizCompanion; label: string; t: Translate }) {
  const kind = t(companion.marker.type.endsWith("-legend") ? "图例" : "附表");
  const own = companion.marker.params.title || companion.table.h3 || companion.table.h2 || "";
  const name = own && own !== label ? own : "";
  return <>
    <div className="ob-viz-title">{kind}{name && <>：<span lang="zh-CN">{name}</span></>}</div>
    <VizPlainTable table={companion.table} label={name ? `${kind}：${name}` : kind} />
  </>;
}

function VizPlainTable({ table, label }: { table: VizTable; label: string }) {
  return <div className="ob-viz-table-scroll" role="region" tabIndex={0} aria-label={label || undefined} lang="zh-CN">
    <table className="ob-viz-table">
      <thead><tr>{table.headRaw.map((cell, index) => <th key={index} scope="col">{vizCell(cell).text}</th>)}</tr></thead>
      <tbody>{table.rows.map((row, index) => <tr key={table.rowLines[index]}>{row.map((cell, column) => <td key={column}>{cell.text}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
