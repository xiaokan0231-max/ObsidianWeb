"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { InterviewPrepDoc } from "@/lib/interview-prep-doc";
import { milestoneTrack, prepOnboardingView } from "@/lib/interview-prep-onboarding";
import { formatOnboardingLocation, parseOnboardingLocation, type OnboardingLocation } from "@/lib/onboarding-location";
import type { Note } from "@/lib/notes";
import OnboardingAsks from "./onboarding-asks";
import type { ChapterCache } from "./onboarding-chapters";
import { onboardingCopy, type Translate } from "./onboarding-copy";
import OnboardingHome from "./onboarding-home";
import OnboardingHub from "./onboarding-hub";
import { useOnboardingProgress } from "./onboarding-progress";
import OnboardingReader from "./onboarding-reader";
import OnboardingTabs from "./onboarding-tabs";
import { Blocks, Inlines } from "./prep-doc-render";
import { useUiLocale } from "./ui-locale";
import { textCodec, useUrlState } from "./use-url-state";
import "./styles/onboarding-session.css";

// 面试作战的指路卡、一级页的读取状态都用这一份文言；正本搬到了 onboarding-copy，这里照旧导出，调用方不用改。
export { onboardingCopy } from "./onboarding-copy";

/**
 * 一次 open 留下的位置。每次都是新对象：重复点同一个小节链接也要让阅读器再定位一次。
 * value 是写进地址的值；地址被别处换掉（前进后退、外壳清参数）时它对不上，就改按地址解析。
 */
type Arrival = { value: string; location: OnboardingLocation; askChapter: string | null };

/** 页头倒计时的轻重，门槛与面试页的 prepCountdown 相同：当天和明天最醒目，三天内描边，再远只是一枚标签。 */
const countdownTone = (days: number) => days <= 1 ? "hot" : days <= 3 ? "near" : "later";

/**
 * 正文和主笔记里的双链落到哪：指向某一册（文件名或带路径）就在入职页里打开那一册的那一节；
 * [[#节]] 留在当前这一册。其余（案件、回答库、别的笔记）返回 null，交给外壳打开原笔记。
 */
export function onboardingWikiLocation(target: string, section: string | undefined, { chapterIds, here }: { chapterIds: readonly string[]; here: string | null }): OnboardingLocation | null {
  const key = section?.trim() || null;
  if (!target.trim()) return here && key ? { kind: "chapter", id: here, section: key } : null;
  const id = target.split("/").at(-1)?.replace(/\.md$/, "") ?? "";
  return chapterIds.includes(id) ? { kind: "chapter", id, section: key } : null;
}

/**
 * 换页之后滚回内容顶部、焦点交给新页标题。换了页，点过的按钮随旧页一起卸掉，焦点落回 body，这时由这里接手。两种情况不动：
 * - 焦点还在内容区里：页面没换（阅读器里翻节、点左栏），或页面已经自己定位过（跳到小节后把焦点交给了那个标题）。
 *   定位归页面自己管，这里再拉回页顶就把它刚跳好的位置盖掉了。
 * - 焦点在标签栏、页头这些常驻的控件上：键盘用户正沿着标签走，不把他拽进正文，只把内容滚回来。
 */
function settlePage(layout: HTMLElement | null) {
  if (!layout?.isConnected) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && layout.contains(active)) return;
  // 内容顶已经露在标签栏下面时不滚：在页首切标签，不该把页头推出视口。
  const bar = layout.parentElement?.querySelector(".onboarding-tabs")?.getBoundingClientRect().bottom ?? 0;
  if (layout.getBoundingClientRect().top < bar) layout.scrollIntoView({ block: "start", behavior: "instant" });
  const onChrome = active instanceof HTMLElement && active !== document.body;
  if (!onChrome) layout.querySelector<HTMLElement>("[data-page-title]")?.focus({ preventScroll: true });
}

export type OnboardingSessionProps = {
  doc: InterviewPrepDoc;
  today: string;
  onOpen: (note: Note) => void;
  onOpenWiki: (target: string, section?: string) => void;
  /** 只有面试作战里给：回答卡浮层要靠面试目录的资料版本，一级页没有它，就按普通双链打开原笔记的那一节。 */
  onOpenCard?: (id: string) => void;
  contextPicker: ReactNode;
  companyAction: ReactNode;
  historyLinks?: ReactNode;
};

/**
 * 入职准备：选考结束、开工之前用公开资料了解公司。前几场的页面回答「怎么答」，这里回答「他们在做什么、我落在哪一环」。
 * 外壳只管三件事：地址 ↔ 位置、一行页头加吸顶标签栏、按位置挂哪一页。各页自己读正文、排版；
 * 正文缓存和本机阅读记录放在这里，换组、换册时页面整个重建也不会丢。
 */
export default function OnboardingSession({ doc, today, onOpen, onOpenWiki, onOpenCard, contextPicker, companyAction, historyLinks }: OnboardingSessionProps) {
  const { locale } = useUiLocale();
  const t = onboardingCopy(locale);
  const view = useMemo(() => prepOnboardingView(doc), [doc]);
  const chapters = useMemo(() => view.chapterGroups.flatMap((group) => group.chapters), [view]);
  // 主笔记重新读取后 view 是新对象；按内容固定下来，地址解析出的位置才不会跟着换对象，阅读器也就不会以为又来了一次跳转。
  const chapterKey = chapters.map((chapter) => chapter.id).join("\n");
  const groupKey = view.chapterGroups.map((group) => group.name).join("\n");
  const known = useMemo(() => ({ chapterIds: chapterKey ? chapterKey.split("\n") : [], groups: groupKey ? groupKey.split("\n") : [] }), [chapterKey, groupKey]);
  const [raw, setRaw] = useUrlState("onboarding", "", textCodec);
  const parsed = useMemo(() => parseOnboardingLocation(raw, known), [raw, known]);
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const location = arrival && arrival.value === raw ? arrival.location : parsed.location;
  const progress = useOnboardingProgress(doc.note.path);
  const [chapterCache] = useState<ChapterCache>(() => new Map());
  const layout = useRef<HTMLDivElement>(null);
  const catalogBroken = view.broken.includes("分册目录");

  // 分册改名、分组调整后旧书签认不出来：页面已经回到总览，地址也清掉，免得刷新后又落空一次。
  // 分册目录整张坏掉时不清：那是笔记的临时问题，修好后原地址还能用。
  useEffect(() => {
    if (parsed.unknown !== undefined && !catalogBroken) setRaw("");
  }, [parsed.unknown, catalogBroken, setRaw]);

  const navigate = useCallback((next: OnboardingLocation, askChapter: string | null) => {
    // 图和正文里的链接可能指向目录里没有的册或组：和地址一样回总览，不留一张空白页。
    const { location: checked } = parseOnboardingLocation(formatOnboardingLocation(next), known);
    const value = formatOnboardingLocation(checked);
    setRaw(value);
    setArrival({ value, location: checked, askChapter });
    requestAnimationFrame(() => settlePage(layout.current));
  }, [known, setRaw]);
  const open = useCallback((next: OnboardingLocation) => navigate(next, null), [navigate]);
  const here = location.kind === "chapter" ? location.id : null;
  // 阅读器左栏的「本册相关待问」只传 {kind:'asks'}：从哪一册来的由外壳记下，待问页据此预选这一册。
  const openFromReader = useCallback((next: OnboardingLocation) => navigate(next, next.kind === "asks" ? here : null), [navigate, here]);
  const openWiki = useCallback((target: string, section?: string) => {
    const next = onboardingWikiLocation(target, section, { chapterIds: known.chapterIds, here });
    if (next) navigate(next, null);
    else onOpenWiki(target, section);
  }, [known, here, navigate, onOpenWiki]);
  const refs = useMemo(() => ({ onOpenWiki: openWiki, onOpenCard }), [openWiki, onOpenCard]);

  const chapter = location.kind === "chapter" ? chapters.find((item) => item.id === location.id) : undefined;
  const openAsks = view.asks.filter((ask) => ask.open).length;
  const next = milestoneTrack(view.milestones, today).upcoming[0];
  const initialChapter = location.kind === "asks" && arrival?.location === location ? arrival.askChapter : null;

  let page: ReactNode;
  if (location.kind === "chapter" && chapter) {
    // 按册加 key：换册时阅读器整个重建，上一册的定位、分页状态不会带过去。
    page = <OnboardingReader key={chapter.id} chapter={chapter} view={view} location={location} cache={chapterCache} source={doc.note}
      progress={progress} today={today} open={openFromReader} onWikiLink={openWiki} t={t} />;
  } else if (location.kind === "group") {
    page = <OnboardingHub key={location.group} group={location.group} view={view} cache={chapterCache} source={doc.note}
      progress={progress} today={today} open={open} t={t} />;
  } else if (location.kind === "asks") {
    page = <OnboardingAsks key={initialChapter ?? ""} view={view} initialChapter={initialChapter} refs={refs} open={open} t={t} />;
  } else if (location.kind === "sheet") {
    page = <SheetPage doc={doc} view={view} t={t} />;
  } else if (location.kind === "sources") {
    page = <div className="onboarding-main"><section className="v2-body"><h2 tabIndex={-1} data-page-title>{t("资料与口径")}</h2>
      <Blocks blocks={view.resources} refs={refs} idPrefix="onboarding-sources" /></section></div>;
  } else {
    page = <OnboardingHome view={view} today={today} progress={progress} open={open} refs={refs} t={t} />;
  }
  const shown = location.kind === "chapter" && !chapter ? "home" : location.kind;

  return <div className="session-v2 session-v2--compact onboarding-session" data-page={shown}>
    {/* 页头压成一行：首屏留给总览和正文。倒计时只放最近的一个节点，其余在总览的时间轴上。 */}
    <header className="v2-header onboarding-head">
      <p className="v2-kicker">{t("入职准备")}{next && <b className={`v2-countdown ${countdownTone(next.days)}`}>
        <span><Inlines nodes={next.milestone.title} /> · {next.days === 0 ? t("今天") : t("还有 {n} 天", { n: next.days })}</span>
      </b>}</p>
      <h1>{doc.company || doc.title}</h1>
      <div className="v2-switches">{contextPicker}{companyAction}</div>
      {historyLinks}
    </header>
    {view.broken.length > 0 && <p className="onboarding-broken" role="alert">{t("这几张表的表头对不上，内容没有显示：")}{view.broken.join("、")}</p>}
    <OnboardingTabs groups={known.groups} location={location} chapterGroup={chapter?.group ?? null} openAsks={openAsks} open={open}
      onOpenNote={() => onOpen(doc.note)} onOpenCase={doc.caseLink ? () => onOpenWiki(doc.caseLink) : undefined} t={t} />
    <div ref={layout} className="onboarding-layout" data-page={shown}>{page}</div>
  </div>;
}

/** 一页纸：内容和版式照旧，打印必须仍是一页（样式见 onboarding-session.css 的打印规则）。 */
function SheetPage({ doc, view, t }: { doc: InterviewPrepDoc; view: ReturnType<typeof prepOnboardingView>; t: Translate }) {
  return <div className="onboarding-main"><section aria-label={t("一页纸")}>
    <header className="onboarding-bar"><h2 tabIndex={-1} data-page-title>{t("一页纸")}</h2><p>{t("只放公开信息和要问的问题，可以带去公司。")}</p><button type="button" onClick={() => window.print()}>{t("打印这一页")}</button></header>
    <div className="onboarding-sheet">
      <h2>{doc.company}</h2>
      <Blocks blocks={view.sheetIntro} idPrefix="onboarding-sheet-intro" />
      <div>{view.sheet.map((card, cardIndex) => <section key={card.title}><h3>{card.title}</h3><Blocks blocks={card.blocks} idPrefix={`onboarding-sheet-${cardIndex}`} /></section>)}</div>
    </div>
  </section></div>;
}

/**
 * 面试作战里的旧链接、书签落到入职准备时显示这张指路卡。入职准备有自己的一级页，
 * 这里不再放第二份：两处都能读的话，看到的是哪一份、在哪一页改过地址，都说不清。
 * 公司选择器留着，从这里也能直接换到别家的面试准备。
 */
export function OnboardingMoved({ doc, contextPicker, onOpen }: { doc: InterviewPrepDoc; contextPicker: ReactNode; onOpen: () => void }) {
  const { locale } = useUiLocale();
  const t = onboardingCopy(locale);
  return <div className="session-v2 session-v2--compact onboarding-session">
    <header className="v2-header">
      <div className="v2-heading">
        <p className="v2-kicker">{t("入职准备")}</p>
        <h1>{doc.company || doc.title}</h1>
      </div>
      <div className="v2-switches">{contextPicker}</div>
    </header>
    <p className="onboarding-moved" role="status">{t("入职准备已单独放进左栏「入职」。")}
      <button type="button" onClick={onOpen}>{t("在「入职」里打开")}<span aria-hidden="true"> →</span></button></p>
  </div>;
}
