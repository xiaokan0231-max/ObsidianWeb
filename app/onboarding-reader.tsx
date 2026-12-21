"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { adjacentOnboardingChapter, type OnboardingChapter, type OnboardingView } from "@/lib/interview-prep-onboarding";
import { isComposingKey, isTypingTarget } from "@/lib/keyboard";
import { findHeadingBySection } from "@/lib/memory-atlas-data";
import { formatOnboardingLocation, type OnboardingLocation } from "@/lib/onboarding-location";
import { locatableHeadings, pageIndexForKey, pageIndexForLine, pageMinutes, readingPages, type OnboardingHeading, type OnboardingPage } from "@/lib/onboarding-pages";
import { defaultVizTitle, scanVizSources, vizInlinePlan, vizPlacements, type VizCompanion, type VizInlinePlan, type VizSource } from "@/lib/onboarding-viz-spec";
import { buildViz } from "@/lib/onboarding-viz/index";
import { timelineInlineTitle } from "@/lib/onboarding-viz/timeline";
import type { Note } from "@/lib/notes";
import { headingPlainText, readingDocumentLines } from "@/lib/reading-document";
import MarkdownDocument, { type MarkdownTableRenderer } from "./markdown-document";
import { useChapterNote, type ChapterCache } from "./onboarding-chapters";
import { extendCopy, type CopyTable, type Translate } from "./onboarding-copy";
import { progressGlyph, progressText, type OnboardingProgress } from "./onboarding-progress";
import { VizBlock, vizRenderContext, type VizRenderContext } from "./onboarding-viz/index";
import "./styles/onboarding-reader.css";

export type OnboardingReaderLocation = Extract<OnboardingLocation, { kind: "chapter" }>;

export type OnboardingReaderProps = {
  chapter: OnboardingChapter;
  view: OnboardingView;
  /**
   * 当前位置；section 为 null 是封面。每次跳转都是新对象：重复点同一个小节链接也要再定位一次，
   * 所以阅读器按对象而不是按字符串判断「是不是新来的跳转」。
   */
  location: OnboardingReaderLocation;
  cache: ChapterCache;
  source: Note;
  progress: OnboardingProgress;
  /** 日本时间的今天，YYYY-MM-DD。 */
  today: string;
  /** 换页、换册都走它：小节键找不到时，阅读器用它把地址改成实际所在的页。 */
  open: (location: OnboardingLocation) => void;
  /** 正文里的双链：分册和 [[#节]] 由外壳转回 open，其余交给外壳打开原笔记。 */
  onWikiLink: (target: string, section?: string) => void;
  t: Translate;
};

/*
 * 分册阅读器。一屏只讲一个 H2：封面是「五分钟速读」，其余每个 H2 一页；也可以切成整册全文。
 * 地址只记「哪一册的哪一节」（外壳的 onboarding 值），页内位置、阅读方式都不进地址。
 */

const READER_JA: CopyTable = {
  "阅读方式": "表示方法", "分页": "ページ", "全文": "全文",
  "第 {k} / {n} 节": "{k} / {n} 節", "{n} 节": "{n} 節", "本册 {n} 节": "この分冊の {n} 節",
  "{n} 表": "表 {n}", "{n} 图": "図 {n}",
  "上一节": "前の節", "下一节": "次の節", "前后节": "前後の節", "本节小标题": "この節の小見出し",
  "下一册": "次の分冊", "进入：{group}": "次へ：{group}", "回到「{group}」": "「{group}」に戻る", "这一组读到头了": "このグループの最後です",
  "{group} · 本组分册与小节": "{group} · 分冊と節", "本册小节": "この分冊の節",
  "本册相关待问": "この分冊に関する質問", "本册相关待问 {n} 条": "この分冊に関する質問 {n} 件",
  "已读": "既読", "当前": "表示中", "（已读）": "（既読）", "（当前）": "（表示中）",
  "一图看懂": "図でつかむ", "阅读进度：{text}": "閲読状況：{text}",
  "附表": "付表", "图例": "凡例",
};

const INFER = /^推断[：（]/;

/** 推断段落：纯文本以「推断：」「推断（」开头的段落、列表项。整节 [!warning] 的沿用 callout 样式，不另加。 */
export const inferParagraphKind = (text: string) => INFER.test(text) ? "infer" : undefined;

/**
 * 表格里一列最宽不超过几个汉字时整列不折行，免得职务、人名读音折成「代表取締役社」加一个「長」。
 * 在 1280 宽下逐册量过：取 10 个字时最后一行只剩一个字的格子最少（8 个字时人名读音那列又会折开）；
 * 六列的密表（地区、频率、链接都短）放不放都会挤，那是表本身太宽，不靠这个值解决。
 */
export const TABLE_NOWRAP_WIDTH = 10;

/**
 * 图框标题是不是在重复紧挨着的那个标题：表格上面一行（中间只隔空行和标记）就是同名的 H2–H4 时，
 * 读者刚读过这几个字，图框再写一遍只是多一行。lines 是 readingDocumentLines 的行（标记已是空行），
 * 分页时页标题 H2 在正文外面单独画，行号照样对得上。
 */
export function vizTitleRepeatsHeading(lines: readonly string[], tableLine: number, title: string): boolean {
  if (!title) return false;
  for (let index = tableLine - 1; index >= 0; index -= 1) {
    const line = lines[index]?.trim() ?? "";
    if (!line) continue;
    const heading = line.match(/^#{2,4}\s+(.+)$/);
    return heading !== null && headingPlainText(heading[1]) === title.trim();
  }
  return false;
}

/**
 * 正文原位不再单独显示的附表：附表的内容已经画进主图（近路、分支、图例），主图在原位画出来了，附表又和主表在同一个 H2 里。
 * 返回「附表表头行 → 主表表头行」，主图的「表」视图按它把附表接在主表后面。
 * 自成一节的附表（整节就是这张工序表、图例）照常显示：那一节的正文就是它，分页时主图也不在那一页，「表」视图拿不到它。
 * 附表自己读不出时也照常显示：图里画不了它，原表是唯一能看到这些内容的地方。
 */
export function inlineCompanionHosts(sources: readonly VizSource[], plans: ReadonlyMap<number, Exclude<VizInlinePlan, null>>, drawn: (source: VizSource) => boolean): Map<number, number> {
  const hosts = new Map<number, number>();
  for (const source of sources) {
    const main = source.tables[0];
    if (!main || !source.companions.length) continue;
    const plan = plans.get(main.line);
    if (plan?.kind !== "draw" || plan.source.marker !== source.marker) continue;
    const near = source.companions.filter((companion) => !companion.error && companion.table.h2Line === main.h2Line);
    if (!near.length || !drawn(source)) continue;
    for (const companion of near) hosts.set(companion.table.line, main.line);
  }
  return hosts;
}

const twoDigits = (chapter: Pick<OnboardingChapter, "number">) => chapter.number === null ? "" : String(chapter.number).padStart(2, "0");
const labelOf = (chapter: OnboardingChapter) => chapter.short || chapter.title;

// ── 阅读方式：分页／全文，只存本机 ─────────────────────────────────────────

export type ReadingMode = "paged" | "full";
export const READING_MODE_KEY = "onboarding:reading-mode";

const modeListeners = new Set<() => void>();
// 写不进本机存储（无痕模式）时，本次打开里仍按选的方式显示。
let sessionMode: ReadingMode | null = null;
let watchingModeStorage = false;

function modeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readReadingMode(): ReadingMode {
  if (sessionMode) return sessionMode;
  try {
    return modeStorage()?.getItem(READING_MODE_KEY) === "full" ? "full" : "paged";
  } catch {
    return "paged";
  }
}

export function writeReadingMode(mode: ReadingMode) {
  sessionMode = mode;
  try {
    modeStorage()?.setItem(READING_MODE_KEY, mode);
  } catch {
    // 存不下就只在本次打开里生效，不打断阅读。
  }
  for (const listener of modeListeners) listener();
}

function subscribeReadingMode(listener: () => void) {
  modeListeners.add(listener);
  // 另一个标签页切了方式时跟着变；本页自己写入收不到 storage 事件，上面直接通知。
  if (!watchingModeStorage && typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", (event) => {
      if (event.key !== READING_MODE_KEY) return;
      sessionMode = event.newValue === "full" ? "full" : "paged";
      for (const item of modeListeners) item();
    });
    watchingModeStorage = true;
  }
  return () => { modeListeners.delete(listener); };
}

const serverMode = (): ReadingMode => "paged";

function useReadingMode() {
  return useSyncExternalStore(subscribeReadingMode, readReadingMode, serverMode);
}

// ── 定位：地址里的小节 → 显示哪一页 ───────────────────────────────────────

export type SectionResolution = { index: number; headingId: string | null; missing: null } | { index: -1; headingId: null; missing: string };

/**
 * 先认页键（重名的带「（2）」），再在 H2–H4 里找标题：跨册链接常指向某个 H3，节名改过的旧链接也能按前缀认回来。
 * 找到的是那一页自己的 H2 时停在页首，不必再跳。
 */
export function resolveReaderSection(pages: readonly OnboardingPage[], headings: readonly OnboardingHeading[], section: string | null): SectionResolution {
  if (!section) return { index: 0, headingId: null, missing: null };
  const exact = pageIndexForKey(pages, section);
  if (exact >= 0) return { index: exact, headingId: null, missing: null };
  const heading = findHeadingBySection(headings, section);
  const index = heading ? pageIndexForLine(pages, heading.line) : -1;
  if (!heading || index < 0) return { index: -1, headingId: null, missing: section };
  return { index, headingId: heading.id === pages[index].headingId ? null : heading.id, missing: null };
}

export type ReaderNotice = { section: string; here: boolean };

/** 阅读器处理过的最近一次跳转。 */
export type ReaderNav = {
  /** 处理过的位置对象；外壳每次跳转都新建，所以按对象比较。 */
  location: OnboardingReaderLocation | null;
  /** 换算时的页号。只在页键找不到时兜底；显示哪一页以 key 为准，见 readerPageIndex。 */
  index: number;
  /** 解析出的页键，null 是封面。后台换新正文时按它重新找页号。 */
  key: string | null;
  /** 正文到手后要跳到的页内标题（H3、H4）；null 是停在页首。 */
  headingId: string | null;
  notice: ReaderNotice | null;
  /** 地址要改成的小节键（null 是封面）；undefined 是地址不用改。 */
  redirect: string | null | undefined;
  /** 每来一次新的跳转加一。滚动和聚焦只按它做一次：后台换新正文、地址修正回来时都不再动。 */
  seq: number;
};

export const INITIAL_READER_NAV: ReaderNav = Object.freeze({ location: null, index: 0, key: null, headingId: null, notice: null, redirect: undefined, seq: 0 });

/**
 * 这一版正文里该显示第几页：按页键找。读过的分册先显示缓存里的旧稿、再在后台换成新稿，
 * 新稿可能在前面插进或删掉一节；只记页号就会显示成别的节，和地址、左栏、本机记录都对不上。
 * 页键也找不到（这一节被改名或删掉）时才沿用原来的页号。
 */
export function readerPageIndex(nav: Pick<ReaderNav, "index" | "key">, pages: readonly Pick<OnboardingPage, "key">[]): number {
  if (!pages.length) return 0;
  const found = nav.key === null ? 0 : pageIndexForKey(pages, nav.key);
  return found >= 0 ? found : Math.min(Math.max(nav.index, 0), pages.length - 1);
}

/** 不是新跳转、只是正文换了版：页号跟着页键走，seq 不变，所以不会再滚动、抢焦点。 */
function followPages(nav: ReaderNav, pages: readonly OnboardingPage[]): ReaderNav {
  const index = readerPageIndex(nav, pages);
  return index === nav.index ? nav : { ...nav, index };
}

/**
 * 新位置 → 新的阅读状态。纯函数：页面在渲染时调用，测试直接调用。
 * - 地址修正（redirect）回来的位置只换对象，不算新跳转，已经跳到的小标题不会被拉回页首；
 * - 找不到的节：跟着这一册来的回封面并提示；本册里点到的失效链接留在当前这一页，只提示。
 */
export function nextReaderNav(prev: ReaderNav, location: OnboardingReaderLocation, pages: readonly OnboardingPage[], headings: readonly OnboardingHeading[]): ReaderNav {
  if (prev.location === location) return followPages(prev, pages);
  const requested = formatOnboardingLocation(location);
  if (prev.redirect !== undefined && requested === formatOnboardingLocation({ kind: "chapter", id: location.id, section: prev.redirect })) {
    return followPages({ ...prev, location, redirect: undefined }, pages);
  }
  const seq = prev.seq + 1;
  const resolved = resolveReaderSection(pages, headings, location.section);
  if (resolved.missing === null) {
    const key = resolved.index === 0 ? null : pages[resolved.index].key;
    const canonical = formatOnboardingLocation({ kind: "chapter", id: location.id, section: key });
    return { location, index: resolved.index, key, headingId: resolved.headingId, notice: null, redirect: canonical === requested ? undefined : key, seq };
  }
  if (prev.location === null) {
    const cover = formatOnboardingLocation({ kind: "chapter", id: location.id, section: null });
    return { location, index: 0, key: null, headingId: null, notice: { section: resolved.missing, here: false }, redirect: cover === requested ? undefined : null, seq };
  }
  // 本册里点到的失效链接：读者已经在读这一册，翻回封面只会打断他；地址改回当前这一页，刷新后不会再报一次找不到。
  const index = readerPageIndex(prev, pages);
  const key = index === 0 ? null : pages[index].key;
  return { location, index, key, headingId: null, notice: { section: resolved.missing, here: true }, redirect: key, seq };
}

// ── 键盘 ─────────────────────────────────────────────────────────────────

/** 这些地方的方向键另有用途：输入框、自带方向键的控件。表格滚动区另算，见下。 */
const ARROW_OWNERS = "[role=slider], [role=listbox], [role=menu], [role=menubar], [role=tablist], [role=grid], [role=tree], [role=radiogroup], [role=spinbutton], [contenteditable]";

type ArrowTarget = { closest?: (selector: string) => unknown };
type ScrollBox = { scrollWidth?: number; clientWidth?: number };

export function arrowKeysOwnedBy(target: EventTarget | null | undefined): boolean {
  if (isTypingTarget(target)) return true;
  const element = target as ArrowTarget | null | undefined;
  if (typeof element?.closest !== "function") return false;
  if (element.closest(ARROW_OWNERS)) return true;
  // 正文每张表都是可聚焦的 role=region，点一下单元格焦点就落在表上。只有真能横向滚动的表，方向键才有滚表的用处；
  // 不能滚的表也吞掉方向键，既不滚表也不翻页，读者只会以为快捷键坏了。
  const region = element.closest("[role=region]") as ScrollBox | null | undefined;
  return Boolean(region) && (region?.scrollWidth ?? 0) > (region?.clientWidth ?? 0);
}

// ── 滚动与焦点 ───────────────────────────────────────────────────────────

/** 不用 #锚点：外壳用地址记录视图，改 hash 会被当成一次前进。焦点一起过去，键盘用户才能从那里接着往下读。 */
function showHeading(root: HTMLElement, id: string, focus: boolean) {
  const target = root.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
  if (!target) return false;
  target.scrollIntoView({ block: "start", behavior: "instant" });
  if (focus) {
    if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
  return true;
}

/** 回到这一页的开头，焦点交给页标题（外壳的焦点交接也认 data-page-title）。 */
function showPageTop(root: HTMLElement, focus: boolean) {
  root.scrollIntoView({ block: "start", behavior: "instant" });
  if (focus) root.querySelector<HTMLElement>("[data-page-title]")?.focus({ preventScroll: true });
}

function place(root: HTMLElement, headingId: string | null, focus: boolean) {
  if (!headingId || !showHeading(root, headingId, focus)) showPageTop(root, focus);
}

// ── 组件 ─────────────────────────────────────────────────────────────────

/**
 * 分册阅读器：封面（五分钟速读）、按 H2 分页的小节页、左栏、全文切换。
 * 换册时整个重建：上一册的跳转记录、页内状态不能带到下一册。
 */
export default function OnboardingReader(props: OnboardingReaderProps) {
  return <ChapterReader key={props.chapter.id} {...props} />;
}

function ChapterReader({ chapter, view, location, cache, source, progress, today, open, onWikiLink, t }: OnboardingReaderProps) {
  const tt = extendCopy(t, READER_JA);
  const { note, error, retry } = useChapterNote(chapter.path, cache, source);
  const content = note?.content ?? null;
  const pages = useMemo(() => content === null ? null : readingPages(content), [content]);
  const headings = useMemo(() => content === null ? [] : locatableHeadings(content), [content]);
  const sources = useMemo(() => content === null ? [] : scanVizSources(content), [content]);
  const minutes = useMemo(() => pages ? pageMinutes(pages, chapter.minutes) : [], [pages, chapter.minutes]);
  const pageKeys = useMemo(() => pages ? pages.map((page) => page.key) : [], [pages]);
  const mode = useReadingMode();
  const root = useRef<HTMLDivElement>(null);
  const handled = useRef(0);
  const progressRef = useRef(progress);
  useEffect(() => { progressRef.current = progress; }, [progress]);

  // 跳转在渲染时就换算好：第一帧就显示对的那一页，服务端渲染、测试里也一样。
  const [nav, setNav] = useState(INITIAL_READER_NAV);
  const settled = pages ? nextReaderNav(nav, location, pages, headings) : nav;
  if (settled !== nav) setNav(settled);
  const index = pages ? readerPageIndex(settled, pages) : 0;
  const page = pages?.[index] ?? null;

  const group = useMemo(() => view.chapterGroups.find((item) => item.name === chapter.group)?.chapters ?? [chapter], [view.chapterGroups, chapter]);
  const next = useMemo(() => adjacentOnboardingChapter(view, chapter.id, 1), [view, chapter.id]);
  const asks = Object.hasOwn(view.asksByChapter, chapter.id) ? view.asksByChapter[chapter.id] : [];
  const chapterProgress = Object.hasOwn(progress.data.chapters, chapter.id) ? progress.data.chapters[chapter.id] : null;
  const readKeys = useMemo(() => new Set(chapterProgress?.read ?? []), [chapterProgress]);

  const vizCtx = useMemo(() => vizRenderContext({ today, view, open, t }), [today, view, open, t]);

  const goTo = useCallback((target: number) => {
    if (!pages || target < 0 || target >= pages.length) return;
    open({ kind: "chapter", id: chapter.id, section: target === 0 ? null : pages[target].key });
  }, [open, chapter.id, pages]);
  const openChapter = useCallback((id: string) => open({ kind: "chapter", id, section: null }), [open]);
  const openGroup = useCallback(() => open({ kind: "group", group: chapter.group }), [open, chapter.group]);
  // 待问页按分册预选只放页内状态、不进地址：外壳记下是从哪一册点过来的，再交给待问页。
  const openAsks = useCallback(() => open({ kind: "asks" }), [open]);
  const markRead = useCallback((keys: string | readonly string[]) => {
    if (pageKeys.length) progressRef.current.markRead(chapter.id, keys, pageKeys);
  }, [chapter.id, pageKeys]);
  const forward = useCallback(() => {
    if (!pages) return;
    markRead(pages[index].key);
    if (index < pages.length - 1) goTo(index + 1);
    else if (next) openChapter(next.chapter.id);
    else openGroup();
  }, [pages, index, markRead, goTo, next, openChapter, openGroup]);
  const back = useCallback(() => goTo(index - 1), [goTo, index]);

  // 新的跳转：先把地址改成实际所在的页，再滚到页首或那个小标题。只做一次。
  useEffect(() => {
    const element = root.current;
    if (!element || !pages || nav.seq === 0 || handled.current === nav.seq) return;
    handled.current = nav.seq;
    if (nav.redirect !== undefined) open({ kind: "chapter", id: chapter.id, section: nav.redirect });
    if (nav.notice?.here) return;
    const target = nav.headingId ?? (mode === "full" && nav.index > 0 ? pages[nav.index]?.headingId ?? null : null);
    place(element, target, true);
    // 外壳换页后会在下一帧滚到布局顶部；这里排在它后面再落一次，跳到小标题的位置才不会被盖掉。
    // 不在清理时取消：地址修正回来时这个 effect 会因 nav 换对象重跑，取消掉就没有这一次补落了。
    const seq = nav.seq;
    requestAnimationFrame(() => { if (handled.current === seq && element.isConnected) place(element, target, true); });
  }, [nav, pages, mode, open, chapter.id]);

  // 切换分页／全文：停在同一节。焦点留在切换按钮上，键盘用户可以马上切回去。
  const shownMode = useRef(mode);
  useEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    const element = root.current;
    if (!element || !pages) return;
    place(element, mode === "full" && index > 0 ? pages[index].headingId : null, false);
  }, [mode, pages, index]);

  // 本机记下停在哪一页，总览和主题页的「继续读」从这里接着。
  // 只在本页自己换了位置时写：progress 经 ref 取用、不进依赖。另一个标签页写入时这里会收到 storage 事件、拿到新的
  // progress 对象；要是因此重写一遍，两个标签页停在不同的页就会你写我、我写你，没完没了，清除的记录也会被立刻写回来。
  useEffect(() => {
    if (!pages) return;
    progressRef.current.setLast(chapter.id, index === 0 ? null : pages[index].key, pageKeys);
  }, [chapter.id, pages, index, pageKeys]);

  // 「下一节」按钮（全文模式是文末）进入视口时，这一页记为读过。
  const [endNode, setEndNode] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!endNode || !pages || typeof IntersectionObserver === "undefined") return;
    const keys = mode === "full" ? pageKeys : [pages[index].key];
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      markRead(keys);
    });
    observer.observe(endNode);
    return () => observer.disconnect();
  }, [endNode, pages, index, mode, pageKeys, markRead]);

  // 本册里的失效链接：提示跟着视口走，几秒后收起，不一直压在正在读的段落上。
  useEffect(() => {
    if (!nav.notice?.here) return;
    const seq = nav.seq;
    const timer = setTimeout(() => setNav((current) => current.seq === seq ? { ...current, notice: null } : current), 6000);
    return () => clearTimeout(timer);
  }, [nav.notice, nav.seq]);

  // ←／→ 是上一节／下一节。输入框、表格滚动区这些地方的方向键另有用途，按着修饰键时也不接。
  // 全文模式不接管：滚动时地址里的小节不跟着变（不做滚动高亮），按它算前后节会把读者拉回旧位置，还会把没读的页记成已读。
  useEffect(() => {
    if (mode === "full") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isComposingKey(event)) return;
      if (arrowKeysOwnedBy(event.target) || document.querySelector("dialog[open], [aria-modal='true']")) return;
      if (!pages) return;
      event.preventDefault();
      if (event.key === "ArrowRight") forward();
      else back();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, pages, forward, back]);

  // ── 正文里的表交给可视化 ──
  // 逐张画的类型每次取用都会新建来源对象，按表头行号先算好，图才不会每次渲染都重画。
  const plans = useMemo(() => {
    const map = new Map<number, Exclude<VizInlinePlan, null>>();
    for (const item of sources) for (const table of item.tables) {
      if (map.has(table.line)) continue;
      const plan = vizInlinePlan(sources, table.line);
      if (plan) map.set(table.line, plan);
    }
    return map;
  }, [sources]);
  // join=next 的第二张表：只有上一张画成图时才不再单独显示，画不出来时两张都照原表。
  const joinedDrawn = useMemo(() => {
    const drawn = new Set<VizSource>();
    const milestones = vizCtx.milestones;
    for (const item of sources) {
      if (!item.roles.includes("joined")) continue;
      if (buildViz(item, { chapterId: chapter.id, chapterShort: chapter.short, today, milestones }).ok) drawn.add(item);
    }
    return drawn;
  }, [sources, chapter.id, chapter.short, today, vizCtx.milestones]);
  // 同一节里的附表：主图画得出时只在主图的「表」视图里出现，正文不再把画过的近路、分支原样列一遍。
  const companionHosts = useMemo(() => {
    const milestones = vizCtx.milestones;
    return inlineCompanionHosts(sources, plans, (item) => buildViz(item, { chapterId: chapter.id, chapterShort: chapter.short, today, milestones }).ok);
  }, [sources, plans, chapter.id, chapter.short, today, vizCtx.milestones]);
  const lines = useMemo(() => content === null ? [] : readingDocumentLines(content), [content]);
  const renderTable = useInlineViz({ plans, joinedDrawn, companionHosts, sources, lines, ctx: vizCtx, chapterId: chapter.id, content, t: tt });

  // 封面「一图看懂」：cover 那张表本来就在速读页里、原位画的就是这个 cover 标记时不再画第二遍。
  // 要比标记本身：标记块里第一个标记决定原位画法，cover 可以写在第二个标记上，那时原位画的是另一种图，封面照样要画。
  const coverSource = useMemo(() => {
    const cover = vizPlacements(sources).cover;
    const line = cover?.tables[0]?.line ?? -1;
    if (!cover || !pages) return null;
    const inline = plans.get(line);
    return pageIndexForLine(pages, line) === 0 && inline?.kind === "draw" && inline.source.marker === cover.marker ? null : cover;
  }, [sources, pages, plans]);

  const nn = twoDigits(chapter);
  const pageState = (at: number) => readKeys.has(pageKeys[at]) ? "read" : "unread";
  const groupMinutes = group.reduce((sum, item) => sum + item.minutes, 0);
  const modeToggle = <div className="onboarding-mode" role="group" aria-label={tt("阅读方式")}>
    <button type="button" aria-pressed={mode === "paged"} onClick={() => writeReadingMode("paged")}>{tt("分页")}</button>
    <button type="button" aria-pressed={mode === "full"} onClick={() => writeReadingMode("full")}>{tt("全文")}</button>
  </div>;
  const prose = (range: { start: number; end: number } | undefined, footnotes: "list" | "collapsed") => content !== null && <MarkdownDocument content={content} onWikiLink={onWikiLink}
    reading ruby range={range} footnotes={footnotes} renderTable={renderTable} tableRuby="below" paragraphKind={inferParagraphKind} tableNowrapWidth={TABLE_NOWRAP_WIDTH} />;
  const notice = settled.notice && <p className={settled.notice.here ? "onboarding-missing onboarding-missing--here" : "onboarding-missing"} role="status">
    {settled.notice.here ? t("没有找到「{name}」这一节。", { name: settled.notice.section }) : t("没有找到「{name}」这一节，已回到本册开头。", { name: settled.notice.section })}
  </p>;
  const nextBook = (className: string, shortcut: boolean, ref?: (node: HTMLElement | null) => void) => <NextBookCard className={className} next={next} group={chapter.group} progress={progress}
    onOpen={() => { if (pages) markRead(pages[index].key); if (next) openChapter(next.chapter.id); else openGroup(); }} buttonRef={ref} shortcut={shortcut} t={tt} />;

  let body: ReactNode;
  if (error && !pages) body = <ChapterHead chapter={chapter} meta={tt("约 {n} 分钟", { n: chapter.minutes })} onGroup={openGroup} toggle={modeToggle}>
    <p role="alert">{t("这一册读取失败。")} <button type="button" className="onboarding-retry" onClick={retry}>{t("重试")}</button></p>
  </ChapterHead>;
  else if (!pages || !page) body = <ChapterHead chapter={chapter} meta={tt("约 {n} 分钟", { n: chapter.minutes })} onGroup={openGroup} toggle={modeToggle}>
    <p role="status">{t("正在读取这一册…")}</p>
  </ChapterHead>;
  else if (mode === "full") body = <>
    <ChapterHead chapter={chapter} meta={`${tt("约 {n} 分钟", { n: chapter.minutes })} · ${tt("{n} 节", { n: pages.length })}`} onGroup={openGroup} toggle={modeToggle}>{notice}</ChapterHead>
    <div className="reader-prose onboarding-prose">{prose(undefined, "list")}</div>
    <nav className="onboarding-pagebar" aria-label={tt("下一册")}>{nextBook("onboarding-pagecard onboarding-pagecard--book", false, setEndNode)}</nav>
  </>;
  else if (index === 0) body = <>
    <ChapterHead chapter={chapter} meta={`${tt("约 {n} 分钟", { n: chapter.minutes })} · ${tt("{n} 节", { n: pages.length })}`} onGroup={openGroup} toggle={modeToggle}>{notice}</ChapterHead>
    {coverSource && <section className="onboarding-cover-viz" aria-label={tt("一图看懂")}>
      <p className="onboarding-kicker">{tt("一图看懂")}</p>
      <VizBlock source={coverSource} mode="cover" ctx={vizCtx} chapterId={chapter.id} content={content ?? undefined} />
    </section>}
    <div className="reader-prose onboarding-prose onboarding-cover">{prose({ start: page.start, end: page.end }, "collapsed")}</div>
    <SectionGrid pages={pages} minutes={minutes} state={pageState} onOpen={goTo} listRef={setEndNode} t={tt}>
      {nextBook("onboarding-sections-next", false)}
    </SectionGrid>
  </>;
  else body = <>
    <header className="onboarding-pagehead">
      <p className="onboarding-crumb">
        <button type="button" onClick={openGroup}>{chapter.group}</button><span aria-hidden="true"> › </span>
        <button type="button" onClick={() => goTo(0)} lang="zh-CN">{nn && <b>{nn}</b>} {labelOf(chapter)}</button>
        <span> · {tt("第 {k} / {n} 节", { k: index + 1, n: pages.length })} · {tt("约 {n} 分钟", { n: minutes[index] })}</span>
      </p>
      {modeToggle}
      <ol className="onboarding-progressbar" aria-hidden="true">
        {pages.map((item, at) => <li key={item.key || at} data-state={at === index ? "current" : pageState(at)} />)}
      </ol>
      <p className="sr-only">{tt("阅读进度：{text}", { text: progressText(progress.chapterState(chapter.id), t) })}</p>
    </header>
    {notice}
    <h2 id={page.headingId || undefined} className="onboarding-section-title" tabIndex={-1} data-page-title lang="zh-CN">{page.title}</h2>
    {page.subheadings.length >= 3 && <nav className="onboarding-h3chips" aria-label={tt("本节小标题")}>
      {page.subheadings.map((heading) => <button type="button" key={heading.id} lang="zh-CN" onClick={() => { if (root.current) showHeading(root.current, heading.id, true); }}>{heading.text}</button>)}
    </nav>}
    <div className="reader-prose onboarding-prose">{prose({ start: page.start + 1, end: page.end }, "collapsed")}</div>
    <nav className="onboarding-pagebar" aria-label={tt("前后节")}>
      <button type="button" className="onboarding-pagecard" onClick={back} aria-keyshortcuts="ArrowLeft">
        <small><span aria-hidden="true">← </span>{tt("上一节")}</small>
        <strong lang="zh-CN">{pages[index - 1].title}</strong>
        <small>{tt("约 {n} 分钟", { n: minutes[index - 1] })}</small>
      </button>
      {index < pages.length - 1
        ? <button type="button" ref={setEndNode} className="onboarding-pagecard onboarding-pagecard--next" onClick={forward} aria-keyshortcuts="ArrowRight">
          <small>{tt("下一节")}<span aria-hidden="true"> →</span></small>
          <strong lang="zh-CN">{pages[index + 1].title}</strong>
          <small>{tt("约 {n} 分钟", { n: minutes[index + 1] })}</small>
        </button>
        : nextBook("onboarding-pagecard onboarding-pagecard--book", true, setEndNode)}
    </nav>
  </>;

  return <div ref={root} className="onboarding-reader" data-mode={mode} data-page={!pages ? "loading" : mode === "full" ? "full" : index === 0 ? "cover" : "section"} lang="zh-CN">
    <ReaderRail chapter={chapter} group={group} groupMinutes={groupMinutes} pages={pages} index={index} pageState={pageState}
      asks={asks.map((ask) => ask.id)} progress={progress} onGroup={openGroup} onChapter={openChapter} onPage={goTo} onAsks={openAsks} t={tt} />
    <article className="onboarding-page" aria-label={labelOf(chapter)}>{body}</article>
  </div>;
}

/** 正文表格的接管钩子：标了图的表交给 VizBlock，其余照原表。返回稳定的函数，正文的 memo 才管用。 */
function useInlineViz({ plans, joinedDrawn, companionHosts, sources, lines, ctx, chapterId, content, t }: {
  plans: ReadonlyMap<number, Exclude<VizInlinePlan, null>>; joinedDrawn: ReadonlySet<VizSource>; companionHosts: ReadonlyMap<number, number>;
  sources: readonly VizSource[]; lines: readonly string[]; ctx: VizRenderContext; chapterId: string; content: string | null; t: Translate;
}): MarkdownTableRenderer {
  // join=next 第二张表、同节附表的原表：正文按顺序把这一页的表都问一遍，图的「表」视图稍后才取用，到时都已登记。
  const [joinedTables] = useState(() => new Map<number, () => ReactNode>());
  const [companionTables] = useState(() => new Map<number, () => ReactNode>());
  return useCallback<MarkdownTableRenderer>(({ line, renderDefault }) => {
    if (companionHosts.has(line)) {
      companionTables.set(line, renderDefault);
      return <></>;
    }
    const plan = plans.get(line);
    if (!plan) return null;
    if (plan.kind === "joined") {
      if (!joinedDrawn.has(plan.source)) return null;
      joinedTables.set(line, renderDefault);
      return <></>;
    }
    const joinedLine = joinedDrawn.has(plan.source) ? plan.source.tables[plan.source.roles.indexOf("joined")]?.line : undefined;
    const companions = sources.find((source) => source.marker === plan.source.marker)?.companions.filter((companion) => companionHosts.get(companion.table.line) === line) ?? [];
    // 沿革拆成几张原位图时，每张要叫所在那一节的名字；标记里的 title= 留给封面和主题页的合成图。
    const title = plan.source.marker.type === "timeline" ? timelineInlineTitle(plan.source) : undefined;
    const label = title || defaultVizTitle(plan.source);
    const original = joinedLine === undefined && !companions.length ? renderDefault : () => <>
      {renderDefault()}
      {joinedLine !== undefined && joinedTables.get(joinedLine)?.()}
      {companions.map((companion) => <CompanionTable key={companion.table.line} companion={companion} label={label} table={companionTables.get(companion.table.line)} t={t} />)}
    </>;
    const block = <VizBlock source={plan.source} mode="inline" ctx={ctx} chapterId={chapterId} content={content ?? undefined} renderDefault={original} title={title} />;
    // 和紧挨着的标题同名时，图框标题只留给读屏（figure 仍由它命名），看得见的只剩「图｜表」切换。
    return vizTitleRepeatsHeading(lines, line, label) ? <div className="onboarding-viz-untitled">{block}</div> : block;
  }, [plans, joinedDrawn, companionHosts, sources, lines, ctx, chapterId, content, t, joinedTables, companionTables]);
}

/**
 * 「表」视图里接在主表后面的附表。前面写一行「附表」「图例」，免得被当成主表的续表；
 * 附表有自己的小标题、又和图名不同时接在后面。和封面、主题页的原表视图同一个写法。
 */
function CompanionTable({ companion, label, table, t }: { companion: VizCompanion; label: string; table: (() => ReactNode) | undefined; t: Translate }) {
  if (!table) return null;
  const kind = t(companion.marker.type.endsWith("-legend") ? "图例" : "附表");
  const own = companion.marker.params.title || companion.table.h3 || companion.table.h2 || "";
  const name = own && own !== label ? own : "";
  return <>
    <div className="ob-viz-title onboarding-companion-title">{kind}{name && <>：<span lang="zh-CN">{name}</span></>}</div>
    {table()}
  </>;
}

/** 封面、全文、读取中共用的册头：组 › NN · 分钟 · 节数，[分页｜全文]，册名和副题。 */
function ChapterHead({ chapter, meta, onGroup, toggle, children }: {
  chapter: OnboardingChapter; meta: string; onGroup: () => void; toggle: ReactNode; children?: ReactNode;
}) {
  const nn = twoDigits(chapter);
  return <header className="onboarding-pagehead onboarding-pagehead--book">
    <p className="onboarding-crumb">
      <button type="button" onClick={onGroup}>{chapter.group}</button>
      {nn && <><span aria-hidden="true"> › </span><b>{nn}</b></>}
      <span> · {meta}</span>
    </p>
    {toggle}
    <h2 className="onboarding-book-title" tabIndex={-1} data-page-title lang="zh-CN">{labelOf(chapter)}</h2>
    {chapter.subtitle && <p className="onboarding-subtitle" lang="zh-CN">{chapter.subtitle}</p>}
    {children}
  </header>;
}

/** 封面的「本册 n 节」：每节一格，写节号、标题、分钟、表和图的数量、读过没有；最后一格是下一册。 */
function SectionGrid({ pages, minutes, state, onOpen, listRef, t, children }: {
  pages: readonly OnboardingPage[]; minutes: readonly number[]; state: (index: number) => "read" | "unread";
  onOpen: (index: number) => void; listRef: (node: HTMLElement | null) => void; t: Translate; children: ReactNode;
}) {
  const headingId = useId();
  return <section className="onboarding-sections" aria-labelledby={headingId}>
    <h3 id={headingId}>{t("本册 {n} 节", { n: pages.length })}</h3>
    <ol ref={listRef}>
      {pages.map((page, at) => {
        const status = at === 0 ? "current" : state(at);
        const counts = [page.tables ? t("{n} 表", { n: page.tables }) : "", page.figures ? t("{n} 图", { n: page.figures }) : ""].filter(Boolean).join(" ");
        return <li key={page.key || at}>
          <button type="button" data-state={status} aria-current={at === 0 ? "page" : undefined} aria-keyshortcuts={at === 1 ? "ArrowRight" : undefined} onClick={() => onOpen(at)}>
            <span className="onboarding-sections-num">{at + 1}</span>
            <strong lang="zh-CN">{page.title}</strong>
            <small>{t("约 {n} 分钟", { n: minutes[at] })}{counts && ` · ${counts}`}</small>
            <StateMark status={status} t={t} />
          </button>
        </li>;
      })}
      <li>{children}</li>
    </ol>
  </section>;
}

/** ✓ 读过 ● 当前 ○ 还没读：符号之外再给读屏一段文字。 */
function StateMark({ status, t }: { status: "read" | "unread" | "current"; t: Translate }) {
  return <span className="onboarding-state" data-state={status}>
    <span aria-hidden="true">{status === "read" ? "✓" : status === "current" ? "●" : "○"}</span>
    {status !== "unread" && <span className="sr-only">{status === "read" ? t("（已读）") : t("（当前）")}</span>}
  </span>;
}

/** 下一册：跨组时写「进入：组名」；整份读到头时回本组主题页。 */
function NextBookCard({ className, next, group, progress, onOpen, buttonRef, shortcut, t }: {
  className: string; next: ReturnType<typeof adjacentOnboardingChapter>; group: string; progress: OnboardingProgress;
  onOpen: () => void; buttonRef?: (node: HTMLElement | null) => void;
  /** 只有最后一节的页末是「→」的去处；封面上 → 是下一节，全文模式不接管方向键。 */
  shortcut: boolean; t: Translate;
}) {
  const keys = shortcut ? "ArrowRight" : undefined;
  if (!next) return <button type="button" ref={buttonRef} className={className} onClick={onOpen} aria-keyshortcuts={keys}>
    <small>{t("这一组读到头了")}</small>
    <strong lang="zh-CN">{t("回到「{group}」", { group })}</strong>
  </button>;
  const state = progress.chapterState(next.chapter.id);
  const nn = twoDigits(next.chapter);
  return <button type="button" ref={buttonRef} className={className} onClick={onOpen} aria-keyshortcuts={keys} data-cross={next.crossesGroup || undefined}>
    <small>{next.crossesGroup ? t("进入：{group}", { group: next.chapter.group }) : t("下一册")}<span aria-hidden="true"> →</span></small>
    <strong lang="zh-CN">{nn && <b>{nn}</b>} {labelOf(next.chapter)}</strong>
    {next.chapter.subtitle && <span lang="zh-CN">{next.chapter.subtitle}</span>}
    <small>{t("约 {n} 分钟", { n: next.chapter.minutes })} · <span aria-hidden="true">{progressGlyph(state)} </span>{progressText(state, t)}</small>
  </button>;
}

/** 左栏：回主题页、本组分册（当前册展开各节）、本册相关待问。 */
function ReaderRail({ chapter, group, groupMinutes, pages, index, pageState, asks, progress, onGroup, onChapter, onPage, onAsks, t }: {
  chapter: OnboardingChapter; group: readonly OnboardingChapter[]; groupMinutes: number;
  pages: readonly OnboardingPage[] | null; index: number; pageState: (index: number) => "read" | "unread";
  asks: readonly string[]; progress: OnboardingProgress;
  onGroup: () => void; onChapter: (id: string) => void; onPage: (index: number) => void; onAsks: () => void; t: Translate;
}) {
  return <nav className="onboarding-rail" aria-label={t("{group} · 本组分册与小节", { group: chapter.group })}>
    <button type="button" className="onboarding-rail-back" onClick={onGroup}>
      <span aria-hidden="true">← </span><span lang="zh-CN">{chapter.group}</span> · {t("{n} 册", { n: group.length })} · {t("约 {n} 分钟", { n: groupMinutes })}
    </button>
    <ol className="onboarding-rail-books">
      {group.map((item) => {
        const current = item.id === chapter.id;
        const state = progress.chapterState(item.id);
        return <li key={item.id} data-current={current || undefined}>
          <button type="button" aria-current={current ? "true" : undefined} onClick={() => onChapter(item.id)} title={progressText(state, t)}>
            <span className="onboarding-rail-num">{twoDigits(item)}</span>
            <span className="onboarding-rail-name" lang="zh-CN">{labelOf(item)}</span>
            <small>{item.minutes}′</small>
            <span className="onboarding-rail-dot" data-status={state.status} aria-hidden="true">{progressGlyph(state)}</span>
            <span className="sr-only">{t("约 {n} 分钟", { n: item.minutes })} · {progressText(state, t)}</span>
          </button>
          {current && pages && <ol className="onboarding-rail-pages" aria-label={t("本册小节")}>
            {pages.map((page, at) => {
              const status = at === index ? "current" : pageState(at);
              return <li key={page.key || at}>
                <button type="button" data-state={status} aria-current={at === index ? "page" : undefined} onClick={() => onPage(at)}>
                  <StateMark status={status} t={t} />
                  <span lang="zh-CN">{page.title}</span>
                </button>
              </li>;
            })}
          </ol>}
        </li>;
      })}
    </ol>
    {/* 文字连排：编号多了可以在编号之间换行，箭头用不换行空格粘在最后一个编号上，不会单独掉到下一行。 */}
    {asks.length > 0 && <button type="button" className="onboarding-rail-asks" onClick={onAsks} aria-label={t("本册相关待问 {n} 条", { n: asks.length })}>
      <span>{t("本册相关待问")}</span>{" "}
      <span className="onboarding-rail-asks-ids">{asks.join(" ")}</span>
      <span className="onboarding-rail-asks-go" aria-hidden="true">{"\u00a0→"}</span>
    </button>}
  </nav>;
}
