"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { prepInlineText } from "@/lib/interview-prep-doc";
import type { OnboardingChapter, OnboardingView } from "@/lib/interview-prep-onboarding";
import type { OnboardingLocation } from "@/lib/onboarding-location";
import { pageIndexForLine, readingPages, type OnboardingPage } from "@/lib/onboarding-pages";
import { defaultVizTitle, scanVizSources, vizPlacements, vizType, type VizSource } from "@/lib/onboarding-viz-spec";
import type { Note } from "@/lib/notes";
import { useChapterNotes, type ChapterCache, type ChapterRead } from "./onboarding-chapters";
import { extendCopy, type CopyTable, type Translate } from "./onboarding-copy";
import { progressGlyph, progressText, type ChapterReadState, type OnboardingProgress } from "./onboarding-progress";
import { VizBlock, vizRenderContext, type VizChapterSources, type VizRenderContext } from "./onboarding-viz";
import "./styles/onboarding-hub.css";

/*
 * 分组主题页：一组分册的卡片，加上从这几册里标了 hub 的表画出的主图、副图。
 * 卡片只用主笔记的分册目录，进页就画；图要等分册正文到手，后到。
 * 只读本组几册：总览和别的组的正文这里一概不碰。
 */

const HUB_JA: CopyTable = {
  "读到 {k}/{n} 册": "{k}/{n} 冊まで",
  "其中读完 {n} 册": "うち読了 {n} 冊",
  "继续读": "続きを読む",
  "开始读": "読み始める",
  "本组分册": "このグループの分冊",
  "本组主图": "このグループのメイン図",
  "本组副图": "このグループのサブ図",
  "相关待问 {n}": "関連する質問 {n}",
  "正在读取本组 {n} 册…": "このグループの {n} 冊を読み込み中…",
  "这一组没有分册。": "このグループには分冊がありません。",
  "出自": "出典",
  "本组全部词": "このグループの全語句",
};

// ── 取图与版式（纯函数，测试直接调用） ─────────────────────────────────────

/*
 * 同一份正文只扫一次：后台换新正文时，内容没变就拿回同一批来源对象，
 * VizBlock 按来源对象记忆的 build 结果不必重算。产品组六册约 150KB，留几组的量就够。
 */
const SCAN_LIMIT = 48;
const scanned = new Map<string, VizSource[]>();
const paged = new Map<string, OnboardingPage[]>();

function remember<T>(cache: Map<string, T>, content: string, compute: (content: string) => T): T {
  const hit = cache.get(content);
  if (hit) return hit;
  const value = compute(content);
  cache.set(content, value);
  // Map 按插入顺序迭代，删最早放进来的那份。
  if (cache.size > SCAN_LIMIT) cache.delete(cache.keys().next().value!);
  return value;
}

export const hubVizSources = (content: string) => remember(scanned, content, scanVizSources);
const hubPages = (content: string) => remember(paged, content, readingPages);

/** 主题页上的一册：目录里的信息、读取状态，读到了才有来源。 */
export type HubEntry = {
  chapter: OnboardingChapter;
  read: Pick<ChapterRead, "note" | "error" | "loading" | "retry">;
  /** 正文到手且没有失败时的全部可视化来源；读取中、失败时为 null（失败的册不出图）。 */
  sources: readonly VizSource[] | null;
};

export type HubFigure = { chapter: OnboardingChapter; content: string; source: VizSource };

/**
 * main：主图 8 栏，分册卡 4 栏竖排；wide：主图占满 12 栏，分册卡在下面横排；
 * none：没有主图，分册卡排成网格，各卡带本册封面图的紧凑版。
 * 主图本身要宽（词库检索）时是 wide；本组不到 3 册时也是 wide：两张卡竖排在主图旁只占右栏上半截，
 * 下面空出一大块，横排在图下反而一眼看全。
 * 还有册没读到、也还没见到主图时是骨架，得先猜一个版式，猜中了图到时就不用整页换版：
 * - pending：3 册的组按「有主图」排，主图位写明在读；
 * - pending-wide：不到 3 册的组，主图位占满 12 栏写明在读，卡在下面横排（有主图时也是这样排）；
 * - pending-grid：册多的组先排成网格、各卡写明在读。主图旁竖排四张以上的卡本来就一边高一边低，这样的组多半没有主图。
 * 第一批六组按这个猜，图到时都不换版。
 */
export type HubLayout = "pending" | "pending-wide" | "pending-grid" | "main" | "wide" | "none";

/** 主图旁竖排分册卡至少要几册；更少时卡放到图下横排。 */
const STACK_MIN = 3;
/** 骨架阶段按「有主图」排的最多册数。 */
const PENDING_STACK_MAX = 3;

/** 骨架阶段：主图位写「正在读取」，卡上不再各写一遍。 */
export const hubSkeleton = (layout: HubLayout) => layout === "pending" || layout === "pending-wide";

export type HubPlan = {
  layout: HubLayout;
  main: HubFigure | null;
  side: HubFigure[];
  /** 网格版式（none、pending-grid）下各卡嵌的封面图（按分册 id）；已经放进副图位的不再重复。 */
  covers: ReadonlyMap<string, HubFigure>;
};

/**
 * 从已读到的几册里排出主图、副图。按分册目录的顺序找：第一个 hub 是主图，hub=side 依次是副图。
 * 一组写了两个 hub 时 vault:check 会报错；页面上多出来的那个挪到副图位，不让它悄悄消失。
 * resolved 表示本组每一册都有了结果（读到或失败）：在那之前没见到主图，不能断定这一组没有主图。
 */
export function planOnboardingHub(entries: readonly HubEntry[], resolved: boolean): HubPlan {
  let main: HubFigure | null = null;
  const side: HubFigure[] = [];
  const coverOf = new Map<string, HubFigure>();
  for (const { chapter, read, sources } of entries) {
    if (!sources || !read.note) continue;
    const content = read.note.content;
    const placed = vizPlacements(sources);
    if (placed.hub && !main) main = { chapter, content, source: placed.hub };
    else if (placed.hub) side.push({ chapter, content, source: placed.hub });
    for (const source of placed.side) side.push({ chapter, content, source });
    if (placed.cover) coverOf.set(chapter.id, { chapter, content, source: placed.cover });
  }
  const few = entries.length < STACK_MIN;
  const layout: HubLayout = main ? (vizType(main.source.marker.type)?.wide || few ? "wide" : "main")
    : resolved ? "none" : entries.length > PENDING_STACK_MAX ? "pending-grid" : few ? "pending-wide" : "pending";
  const covers = new Map<string, HubFigure>();
  if (layout === "none" || layout === "pending-grid") {
    const shown = new Set(side.map((figure) => figure.source));
    for (const [id, figure] of coverOf) if (!shown.has(figure.source)) covers.set(id, figure);
  }
  return { layout, main, side, covers };
}

/**
 * n 张卡排几列、最后一张跨几列：最后一行不满时让最后一张卡补满，整行只有一两张卡、旁边空一大块的情况不出现。
 * 4 张在 3 列里会剩 1 张，改排 2×2。
 */
export function balancedGrid(count: number, max: number): { columns: number; lastSpan: number } {
  if (count <= 0) return { columns: 1, lastSpan: 1 };
  const columns = count <= max ? count : count === 4 && max === 3 ? 2 : max;
  const rest = count % columns;
  return { columns, lastSpan: rest === 0 ? 1 : columns - rest + 1 };
}

/** 本组读到几册、读完几册。「读到」包含读了一部分的：卡上的 ◐ 也算在里面。 */
export function hubReadCount(states: readonly Pick<ChapterReadState, "status">[]) {
  return {
    started: states.filter((state) => state.status !== "unread").length,
    done: states.filter((state) => state.status === "done").length,
  };
}

export type HubContinue = { chapter: OnboardingChapter; section: string | null; resume: boolean };

/**
 * 「继续读」去哪：本组最近停过的那一册的那一页。那一册已经读完时，接着本组里它后面第一册没读完的
 * （到组尾绕回组首），停过页的就从停的那页接着。本组还没开过任何一册时从第一册没读完的封面开始。全部读完时不出按钮。
 */
export function hubContinueTarget(chapters: readonly OnboardingChapter[], progress: Pick<OnboardingProgress, "data" | "chapterState" | "latest">): HubContinue | null {
  if (!chapters.length) return null;
  const latest = progress.latest(chapters.map((chapter) => chapter.id));
  const start = latest ? chapters.findIndex((chapter) => chapter.id === latest.chapterId) : -1;
  if (!latest || start < 0) {
    const first = chapters.find((chapter) => progress.chapterState(chapter.id).status !== "done");
    return first ? { chapter: first, section: null, resume: false } : null;
  }
  for (let step = 0; step < chapters.length; step += 1) {
    const chapter = chapters[(start + step) % chapters.length];
    if (progress.chapterState(chapter.id).status === "done") continue;
    const last = step === 0 ? latest.pageKey : Object.hasOwn(progress.data.chapters, chapter.id) ? progress.data.chapters[chapter.id].last : "";
    return { chapter, section: last || null, resume: true };
  }
  return null;
}

const chapterNumber = (chapter: OnboardingChapter) => chapter.number === null ? "" : String(chapter.number).padStart(2, "0");
const chapterName = (chapter: OnboardingChapter) => chapter.short || chapter.title;
const chapterLabel = (chapter: OnboardingChapter) => [chapterNumber(chapter), chapterName(chapter)].filter(Boolean).join(" ");

/** 网格列数写进 CSS 变量；最后一张跨几列只在跨列时写。 */
function gridStyle(columns: number): CSSProperties {
  return { "--ob-hub-columns": columns } as CSSProperties;
}
const spanStyle = (index: number, count: number, lastSpan: number): CSSProperties | undefined =>
  index === count - 1 && lastSpan > 1 ? { gridColumn: `span ${lastSpan}` } : undefined;

// ── 页面 ────────────────────────────────────────────────────────────────────

export type OnboardingHubProps = {
  /** 组名（分册目录「分组」列）。 */
  group: string;
  view: OnboardingView;
  /** 外壳持有的分册正文缓存，和阅读器共用：从主题页点进分册不必再等一次。 */
  cache: ChapterCache;
  /** 主笔记；重新读取资料后换成新对象，本组分册跟着重取。 */
  source: Note;
  progress: OnboardingProgress;
  /** 日本时间的今天，YYYY-MM-DD。 */
  today: string;
  open: (location: OnboardingLocation) => void;
  t: Translate;
};

const NO_CHAPTERS: readonly OnboardingChapter[] = [];

export default function OnboardingHub({ group, view, cache, source, progress, today, open, t: baseT }: OnboardingHubProps) {
  const t = extendCopy(baseT, HUB_JA);
  const chapters = view.chapterGroups.find((item) => item.name === group)?.chapters ?? NO_CHAPTERS;
  const paths = useMemo(() => chapters.map((chapter) => chapter.path), [chapters]);
  const reads = useChapterNotes(paths, cache, source);
  const ctx = useMemo(() => vizRenderContext({ today, view, open, t }), [today, view, open, t]);

  const entries = useMemo(() => chapters.map((chapter, index): HubEntry => {
    const read = reads[index];
    return { chapter, read, sources: read?.note && !read.error ? hubVizSources(read.note.content) : null };
  }), [chapters, reads]);
  // 每册都有了结果（正文或失败）就记下：之后点「重试」让某一册回到读取中，版式也不退回骨架、来回跳。
  const known = entries.every((entry) => entry.read?.note || entry.read?.error);
  const groupKey = `${source.path}\n${group}`;
  const [settled, setSettled] = useState<string | null>(null);
  if (known && settled !== groupKey) setSettled(groupKey);
  const plan = useMemo(() => planOnboardingHub(entries, known || settled === groupKey), [entries, known, settled, groupKey]);
  // 词库检索要把本组几册的词表合起来；失败、读取中的册不在里面。
  const groupSources = useMemo((): VizChapterSources[] => entries.flatMap((entry) => entry.sources && entry.read.note
    ? [{ chapterId: entry.chapter.id, content: entry.read.note.content, sources: entry.sources }] : []), [entries]);

  const states = chapters.map((chapter) => progress.chapterState(chapter.id));
  const count = hubReadCount(states);
  const minutes = chapters.reduce((sum, chapter) => sum + chapter.minutes, 0);
  const next = hubContinueTarget(chapters, progress);
  const openChapter = (chapter: OnboardingChapter, section: string | null = null) => open({ kind: "chapter", id: chapter.id, section });

  const cards = <HubCards entries={entries} states={states} layout={plan.layout} covers={plan.covers} view={view} ctx={ctx} groupSources={groupSources} onOpen={openChapter} t={t} />;
  // 词库检索在主题页上把本组几册的词表拼在一起：借某一册表上方的小标题当图名，会让人以为只有那一张表。笔记写了 title= 时照用。
  const merged = (item: HubFigure) => item.source.marker.type === "words";
  const mergedTitle = (item: HubFigure) => merged(item) && !item.source.marker.params.title ? t("本组全部词") : undefined;
  const figure = (item: HubFigure) => <div className="ob-hub-figure" key={`${item.chapter.id}:${item.source.marker.line}`}>
    <VizBlock source={item.source} mode="hub" ctx={ctx} chapterId={item.chapter.id} content={item.content} group={groupSources} title={mergedTitle(item)} />
    {/* 拼了几册的检索工具不属于某一册，不写出处。 */}
    {!merged(item) && <FigureOrigin figure={item} onOpen={openChapter} t={t} />}
  </div>;
  const sideGrid = balancedGrid(plan.side.length, 2);

  return <section className="ob-hub" data-layout={plan.layout} aria-labelledby="ob-hub-title">
    <header className="ob-hub-head">
      <h2 id="ob-hub-title" tabIndex={-1} data-page-title lang="zh-CN">{group}</h2>
      {chapters.length > 0 && <p className="ob-hub-facts">
        <span>{t("{n} 册", { n: chapters.length })}</span>
        <span>{t("约 {n} 分钟", { n: minutes })}</span>
        <span title={t("其中读完 {n} 册", { n: count.done })}>{t("读到 {k}/{n} 册", { k: count.started, n: chapters.length })}</span>
      </p>}
      {next && <button type="button" className="ob-hub-continue" onClick={() => openChapter(next.chapter, next.section)}>
        <span>{t(next.resume ? "继续读" : "开始读")}：</span>
        <span className="ob-hub-continue-target" lang="zh-CN">{chapterLabel(next.chapter)}{next.section && <> › {next.section}</>}</span>
        <span className="ob-hub-arrow" aria-hidden="true">→</span>
      </button>}
    </header>

    {chapters.length === 0 ? <p className="ob-hub-empty" role="status">{t("这一组没有分册。")}</p> : <div className="ob-hub-grid">
      {plan.main && <section className="ob-hub-main" aria-label={t("本组主图")}>{figure(plan.main)}</section>}
      {hubSkeleton(plan.layout) && <div className="ob-hub-main ob-hub-skeleton" role="status" aria-busy="true">
        <span>{t("正在读取本组 {n} 册…", { n: chapters.length })}</span>
      </div>}
      {cards}
      {plan.side.length > 0 && <section className="ob-hub-side" aria-label={t("本组副图")} style={gridStyle(sideGrid.columns)}>
        {plan.side.map((item, index) => <div key={`${item.chapter.id}:${item.source.marker.line}`} className="ob-hub-side-cell" style={spanStyle(index, plan.side.length, sideGrid.lastSpan)}>
          {figure(item)}
        </div>)}
      </section>}
    </div>}
  </section>;
}

/** 本组分册卡。卡头整块是一个按钮（进封面）；重试和嵌入的图在按钮外面，按钮里不能再套按钮。 */
function HubCards({ entries, states, layout, covers, view, ctx, groupSources, onOpen, t }: {
  entries: readonly HubEntry[]; states: readonly ChapterReadState[]; layout: HubLayout; covers: ReadonlyMap<string, HubFigure>;
  view: Pick<OnboardingView, "asksByChapter">; ctx: VizRenderContext; groupSources: readonly VizChapterSources[];
  onOpen: (chapter: OnboardingChapter) => void; t: Translate;
}) {
  // 竖排时一列；横排时按张数均分，最后一行不留空格。
  const stacked = layout === "main" || layout === "pending";
  const grid = stacked ? { columns: 1, lastSpan: 1 } : balancedGrid(entries.length, 3);
  return <section className="ob-hub-cards" aria-labelledby="ob-hub-cards-title" data-arrange={stacked ? "stack" : "grid"}>
    <h3 id="ob-hub-cards-title" className="ob-hub-cards-title">{t("本组分册")}</h3>
    <ol style={gridStyle(grid.columns)}>
      {entries.map(({ chapter, read }, index) => {
        const state = states[index];
        const asks = view.asksByChapter[chapter.id] ?? [];
        const summary = prepInlineText(chapter.summary).trim();
        const cover = covers.get(chapter.id);
        // 骨架阶段读取中的提示由主图位统一给；之后（重试、网格里等封面图）才在卡上写。
        const waiting = !read.note && !read.error && !hubSkeleton(layout);
        return <li key={chapter.id} className="ob-hub-card" data-status={state.status} data-error={read.error || undefined} style={spanStyle(index, entries.length, grid.lastSpan)}>
          <button type="button" className="ob-hub-card-open" onClick={() => onOpen(chapter)}>
            <span className="ob-hub-card-top">
              {chapterNumber(chapter) && <span className="ob-hub-card-number">{chapterNumber(chapter)}</span>}
              <strong className="ob-hub-card-name" lang="zh-CN">{chapterName(chapter)}</strong>
              <span className="ob-hub-card-minutes">{chapter.minutes} {t("分钟")}</span>
              <span className="ob-hub-card-dot" aria-hidden="true" title={progressText(state, t)}>{progressGlyph(state)}</span>
              <span className="sr-only">{progressText(state, t)}</span>
            </span>
            {(summary || asks.length > 0) && <span className="ob-hub-card-line">
              {summary && <span className="ob-hub-card-summary" lang="zh-CN" title={summary}>{summary}</span>}
              {asks.length > 0 && <span className="ob-hub-card-asks" title={asks.map((ask) => ask.id).join(" ")}>{t("相关待问 {n}", { n: asks.length })}</span>}
            </span>}
          </button>
          {read.error && <p className="ob-hub-card-error" role="alert">
            <span>{t("读取失败")}</span><span aria-hidden="true"> · </span><button type="button" onClick={read.retry}>{t("重试")}</button>
          </p>}
          {waiting && <p className="ob-hub-card-loading" role="status">{t("正在读取…")}</p>}
          {cover && <div className="ob-hub-card-cover">
            <VizBlock source={cover.source} mode="cover" ctx={ctx} chapterId={chapter.id} content={cover.content} group={groupSources} />
          </div>}
        </li>;
      })}
    </ol>
  </section>;
}

/**
 * 图下出处要翻到哪一页：图的几张表都在同一页时是那一页，第 0 页（封面）和跨页时为 null，只写到分册、从封面开始读。
 * scope=chapter 吸收了几节的表时，写第一张表那一节会让人以为整张图只来自那一张表。
 */
export function figureOriginPage(pages: readonly OnboardingPage[], source: Pick<VizSource, "tables">): OnboardingPage | null {
  const indexes = new Set(source.tables.map((table) => pageIndexForLine(pages, table.line)));
  if (indexes.size !== 1) return null;
  const [index] = indexes;
  return index > 0 ? pages[index] : null;
}

/** 图下的出处：点了翻到这张表所在的那一页，接着读原文。 */
function FigureOrigin({ figure, onOpen, t }: { figure: HubFigure; onOpen: (chapter: OnboardingChapter, section: string | null) => void; t: Translate }) {
  const page = figureOriginPage(hubPages(figure.content), figure.source);
  // 图名常常就是这一节的标题，那样只写册名，不把同一句话在图上下各写一遍。
  const pageTitle = page && page.title !== defaultVizTitle(figure.source) ? page.title : null;
  return <p className="ob-hub-origin">
    <button type="button" onClick={() => onOpen(figure.chapter, page?.key ?? null)}>
      <span>{t("出自")}</span>
      <span lang="zh-CN">{chapterLabel(figure.chapter)}{pageTitle && <> › {pageTitle}</>}</span>
      <span aria-hidden="true">→</span>
    </button>
  </p>;
}
