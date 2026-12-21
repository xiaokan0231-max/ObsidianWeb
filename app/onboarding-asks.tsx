"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { prepInlineText, type PrepBlock } from "@/lib/interview-prep-doc";
import { askChapterTally, type OnboardingAsk, type OnboardingChapter, type OnboardingView } from "@/lib/interview-prep-onboarding";
import { PREP_ONBOARDING_ASK_WHENS } from "@/lib/interview-prep-validation.mjs";
import type { OnboardingLocation } from "@/lib/onboarding-location";
import { extendCopy, type CopyTable, type Translate } from "./onboarding-copy";
import { Blocks, Inlines } from "./prep-doc-render";
import "./styles/onboarding-asks.css";

/** 和面试准备稿渲染里的双链处理同形：待问卡片里的「已有线索」照常可点。 */
export type OnboardingRefs = {
  onOpenWiki: (target: string, section?: string) => void;
  onOpenCard?: (id: string) => void;
};

export type OnboardingAsksProps = {
  view: OnboardingView;
  /** 从分册左栏「本册相关待问」进来时预选的分册 id；筛选只放页内状态，不进地址。 */
  initialChapter: string | null;
  refs: OnboardingRefs;
  open: (location: OnboardingLocation) => void;
  t: Translate;
};

// 本页自己的日文。共用的（待问清单、还没问、回答、各场合名）在 onboarding-copy 里。
const ASKS_JA: CopyTable = {
  "按场合筛选": "場面で絞り込む",
  "{when}：{n} 条，已答 {k} 条": "{when}：{n}件、回答済み{k}件",
  "已答": "回答済み",
  "只看还没问": "未確認のみ",
  "相关分册": "関連する分冊",
  "相关": "関連",
  "第 {n} 册": "第{n}分冊",
  "{name}，{n} 条": "{name}、{n}件",
  "打开{name}": "{name}を開く",
  "已选": "選択中",
  "{n} 条": "{n}件",
  "清除": "解除",
  "取消分册筛选：{name}": "分冊の絞り込みを解除：{name}",
  "已有线索": "手がかり",
  "另有已答 {n} 条": "ほかに回答済み{n}件",
  "显示 {n} 条": "{n}件を表示",
  "没有符合条件的待问。": "条件に合う質問はありません。",
  "清除筛选": "絞り込みを解除",
  "还没有待问。": "質問はまだありません。",
};

export type AsksFilters = { chapter: string | null; when: string | null; openOnly: boolean };
/** 阶段条的一段：total 是分册筛选之后这个场合的条数（段宽按它），answered 是其中已答的。 */
export type AsksStage = { when: string; total: number; answered: number };
/** 页面上的一组：asks 是真正显示的卡片；hidden 是「只看还没问」藏掉的已答条数。 */
export type AsksGroup = { when: string; asks: OnboardingAsk[]; hidden: number };
export type AsksPageModel = {
  total: number;
  answered: number;
  stages: AsksStage[];
  groups: AsksGroup[];
  shown: number;
  tally: { chapterId: string; count: number }[];
};

/**
 * 页面要显示什么，全由视图和三个筛选算出来，组件里不另存派生的数。
 * - 场合按 PREP_ONBOARDING_ASK_WHENS 的先后；表里写了别的场合（vault:check 会拦）就排在后面单独成组，不让它消失。
 * - 阶段条跟着分册筛选走：选了第 9 册，各段就是第 9 册的待问在各场合的分布，段宽和下面的卡片对得上。
 * - 只看还没问只藏卡片，不改段上的条数：段上另写已答几条，藏掉的也看得出有多少。
 */
export function asksPageModel(view: Pick<OnboardingView, "asks" | "asksByChapter">, filters: AsksFilters): AsksPageModel {
  const known: readonly string[] = PREP_ONBOARDING_ASK_WHENS;
  const whens = [...known, ...new Set(view.asks.map((ask) => ask.when).filter((when) => !known.includes(when)))];
  const inChapter = filters.chapter ? view.asks.filter((ask) => ask.chapters.includes(filters.chapter!)) : view.asks;
  const stages = whens.map((when): AsksStage => {
    const list = inChapter.filter((ask) => ask.when === when);
    return { when, total: list.length, answered: list.filter((ask) => !ask.open).length };
  });
  const groups = stages.filter((stage) => stage.total > 0 && (!filters.when || stage.when === filters.when)).map((stage): AsksGroup => {
    const list = inChapter.filter((ask) => ask.when === stage.when);
    const asks = filters.openOnly ? list.filter((ask) => ask.open) : list;
    return { when: stage.when, asks, hidden: list.length - asks.length };
  });
  return {
    total: view.asks.length,
    answered: view.asks.filter((ask) => !ask.open).length,
    stages, groups,
    shown: groups.reduce((sum, group) => sum + group.asks.length, 0),
    tally: askChapterTally(view),
  };
}

type FilterState = AsksFilters & { base: string | null };
const freshFilters = (chapter: string | null): FilterState => ({ base: chapter, chapter, when: null, openOnly: false });

/** 筛选 chip 上的短编号：09。没有编号的分册（文件名里没写 _NN_）用短名。 */
const chapterCode = (chapter: OnboardingChapter) => chapter.number === null ? chapter.short : String(chapter.number).padStart(2, "0");

/** askNotes 一般就是一两段话：段落接成一行小字，表格、列表这类照原样另起一块。 */
function NotesLine({ blocks, refs }: { blocks: PrepBlock[]; refs: OnboardingRefs }) {
  return <>{blocks.map((block, index) => block.kind === "paragraph"
    ? <span key={index} lang="zh-CN"><Inlines nodes={block.inline} refs={refs} /></span>
    : <div key={index} className="ob-asks-notes-block" lang="zh-CN"><Blocks blocks={[block]} refs={refs} idPrefix={`onboarding-asks-notes-${index}`} /></div>)}</>;
}

function AskCard({ ask, whenLabel, chapters, refs, open, t }: {
  ask: OnboardingAsk;
  whenLabel: string;
  chapters: ReadonlyMap<string, OnboardingChapter>;
  refs: OnboardingRefs;
  open: (location: OnboardingLocation) => void;
  t: Translate;
}) {
  const related = ask.chapters.flatMap((id) => chapters.get(id) ?? []);
  const hasClue = prepInlineText(ask.clue).trim() !== "";
  const hasWhy = prepInlineText(ask.why).trim() !== "";
  const chapterName = (chapter: OnboardingChapter) => chapter.number === null ? chapter.short : t("第 {n} 册", { n: chapter.number });
  return <li className="ob-ask" data-state={ask.open ? "open" : "answered"}>
    {/* 状态不只靠底色：前面另有符号和文字。 */}
    <p className="ob-ask-head">
      <b className="ob-ask-id">{ask.id}</b><span aria-hidden="true">·</span><span>{whenLabel}</span>
      <span className="ob-ask-state"><span aria-hidden="true">{ask.open ? "○" : "✓"}</span> {t(ask.open ? "还没问" : "已答")}</span>
    </p>
    {hasWhy && <h4 className="ob-ask-why" lang="zh-CN"><Inlines nodes={ask.why} refs={refs} /></h4>}
    <p className="ob-ask-question" lang="ja"><Inlines nodes={ask.question} refs={refs} /></p>
    {!ask.open && <div className="ob-ask-answer">
      <span>{t("回答")}</span>
      <p lang="zh-CN"><Inlines nodes={ask.answer} refs={refs} /></p>
    </div>}
    {(related.length > 0 || hasClue) && <div className="ob-ask-foot">
      {/* 先写、靠右浮动：线索展开后正文绕开这几个 chip 往下排，chip 换行也不会压住线索。 */}
      {related.length > 0 && <p className="ob-ask-related">
        <span>{t("相关")}：</span>
        {related.map((chapter) => <button type="button" key={chapter.id} className="ob-ask-link" title={chapter.title}
          aria-label={t("打开{name}", { name: `${chapterName(chapter)} ${chapter.title}` })}
          onClick={() => open({ kind: "chapter", id: chapter.id, section: null })}>
          {chapterName(chapter)}<span aria-hidden="true"> ↗</span>
        </button>)}
      </p>}
      {hasClue && <details className="ob-ask-clue">
        <summary>{t("已有线索")}</summary>
        <p lang="zh-CN"><Inlines nodes={ask.clue} refs={refs} /></p>
      </details>}
    </div>}
  </li>;
}

/**
 * 待问页：先看各场合有多少、问了多少，再按场合一组组往下看卡片。
 * 不做四列看板：各场合条数差得多（例如 5／12／34／17），看板会在短列下面留出大片空白；按组排的卡片网格每组都排满。
 * 筛选（场合、分册、只看还没问）只放页内：地址里只有一个 onboarding 值，外壳又占着 q、group。
 */
export default function OnboardingAsks({ view, initialChapter, refs, open, t: shellT }: OnboardingAsksProps) {
  const t = extendCopy(shellT, ASKS_JA);
  const chapters = useMemo(() => new Map(view.chapterGroups.flatMap((group) => group.chapters).map((chapter) => [chapter.id, chapter])), [view]);
  const [stored, setStored] = useState<FilterState>(() => freshFilters(initialChapter));
  // 外壳换了预选的一册（从另一册的左栏又点进来），页内筛选按新的一册重来；页内的选择不回写外壳。
  const filters = stored.base === initialChapter ? stored : freshFilters(initialChapter);
  const update = (patch: Partial<AsksFilters>) => setStored({ ...filters, ...patch });
  // 认不出的分册（改名后的旧值）当作没选，不显示成「0 条」的空页。
  const chapter = filters.chapter ? chapters.get(filters.chapter) ?? null : null;
  const model = asksPageModel(view, { chapter: chapter?.id ?? null, when: filters.when, openOnly: filters.openOnly });
  const whenLabel = (when: string) => when ? t(when) : t("其他");
  const chapterLabel = (item: OnboardingChapter) => `${item.number === null ? item.short : t("第 {n} 册", { n: item.number })} ${item.title}`;

  const bar = useRef<HTMLDivElement>(null);
  const groups = useRef(new Map<string, HTMLElement>());
  const [scrollRequest, setScrollRequest] = useState<{ when: string } | null>(null);
  // 点了一段之后滚到那一组。等筛选后的列表画出来再滚；吸顶的标签栏和本页的筛选条会盖住组头，按它们的实际高度让开。
  useEffect(() => {
    if (!scrollRequest) return;
    const target = groups.current.get(scrollRequest.when);
    if (!target) return;
    const strip = bar.current;
    const stuckAt = strip ? Number.parseFloat(getComputedStyle(strip).top) || 0 : 0;
    target.style.scrollMarginTop = `${stuckAt + (strip?.offsetHeight ?? 0) + 12}px`;
    target.scrollIntoView({ block: "start", behavior: "instant" });
  }, [scrollRequest]);

  const pickStage = (when: string) => {
    update({ when: filters.when === when ? null : when });
    setScrollRequest({ when });
  };
  const pickChapter = (id: string | null) => update({ chapter: id });
  const onlyInput = useRef<HTMLInputElement>(null);
  const chips = useRef(new Map<string, HTMLButtonElement>());
  // 吸顶条上的分册、「清除」「清除筛选」点了就跟着消失，焦点会掉回页首；交给还在的控件，也不让页面跟着跳。
  const clearChapter = (next: HTMLElement | null | undefined) => {
    pickChapter(null);
    next?.focus({ preventScroll: true });
  };

  return <section className="ob-asks" lang={t.locale === "ja" ? "ja" : "zh-CN"} aria-labelledby="ob-asks-title">
    <header className="ob-asks-head">
      <h2 id="ob-asks-title" tabIndex={-1} data-page-title>{t("待问清单")}</h2>
      <div className="ob-asks-notes">
        <span>{t("问到后在原笔记「回答」一列补上。")}</span>
        <NotesLine blocks={view.askNotes} refs={refs} />
      </div>
    </header>

    <div ref={bar} className="ob-asks-bar">
      <div className="ob-asks-stages" role="group" aria-label={t("按场合筛选")}>
        {model.stages.map((stage) => {
          const pressed = filters.when === stage.when;
          // 段宽按条数，底边的细线是已答的比例。只用 CSS 变量传数，样式里决定怎么画。
          const style = { "--n": stage.total, "--done": stage.total ? stage.answered / stage.total : 0 } as CSSProperties;
          return <button type="button" key={stage.when} className="ob-asks-stage" style={style} aria-pressed={pressed}
            // 选中的段即使在当前分册下是 0 条也要能点掉，否则就卡在一个空筛选里。
            disabled={stage.total === 0 && !pressed}
            aria-label={t("{when}：{n} 条，已答 {k} 条", { when: whenLabel(stage.when), n: stage.total, k: stage.answered })}
            onClick={() => pickStage(stage.when)}>
            <span>{whenLabel(stage.when)}</span><b>{stage.total}</b>
            {stage.answered > 0 && <small>✓{stage.answered}</small>}
            <i aria-hidden="true" />
          </button>;
        })}
      </div>
      <p className="ob-asks-total">{t("已答")} <b>{model.answered}</b>/{model.total}</p>
      <label className="ob-asks-only">
        <input ref={onlyInput} type="checkbox" checked={filters.openOnly} onChange={(event) => update({ openOnly: event.target.checked })} />
        {t("只看还没问")}
      </label>
      {/* 吸顶条上也留着当前的分册：往下翻了几屏，还看得出列表是筛过的。 */}
      {chapter && <button type="button" className="ob-asks-pill" title={chapter.title}
        aria-label={t("取消分册筛选：{name}", { name: chapterLabel(chapter) })} onClick={() => clearChapter(onlyInput.current)}>
        <span lang="zh-CN">{chapterCode(chapter)} {chapter.short}</span><span aria-hidden="true">×</span>
      </button>}
    </div>

    {(model.tally.length > 0 || chapter) && <div className="ob-asks-chapters" role="group" aria-labelledby="ob-asks-chapters-label">
      <span id="ob-asks-chapters-label" className="ob-asks-chapters-label">{t("相关分册")}</span>
      {model.tally.map(({ chapterId, count }) => {
        const item = chapters.get(chapterId);
        if (!item) return null;
        const pressed = chapter?.id === chapterId;
        return <button type="button" key={chapterId} className="ob-asks-chip" aria-pressed={pressed} title={item.title}
          ref={(node) => {
            if (!node) return;
            chips.current.set(chapterId, node);
            return () => { chips.current.delete(chapterId); };
          }}
          aria-label={t("{name}，{n} 条", { name: chapterLabel(item), n: count })} onClick={() => pickChapter(pressed ? null : chapterId)}>
          <b>{chapterCode(item)}</b><small>×{count}</small>
        </button>;
      })}
      {chapter && <>
        <span className="ob-asks-picked">{t("已选")}：<b lang="zh-CN">{chapterLabel(chapter)}</b> · {t("{n} 条", { n: view.asksByChapter[chapter.id]?.length ?? 0 })}</span>
        <button type="button" className="ob-asks-clear" onClick={() => clearChapter(chips.current.get(chapter.id) ?? onlyInput.current)}>{t("清除")}</button>
      </>}
    </div>}

    <p className="sr-only" aria-live="polite">{t("显示 {n} 条", { n: model.shown })}</p>

    {view.asks.length === 0 ? <p className="ob-asks-empty" role="status">{t("还没有待问。")}</p>
      : model.groups.length === 0 ? <div className="ob-asks-empty">
        <p role="status">{t("没有符合条件的待问。")}</p>
        <button type="button" onClick={() => {
          update({ chapter: null, when: null, openOnly: false });
          onlyInput.current?.focus({ preventScroll: true });
        }}>{t("清除筛选")}</button>
      </div>
      : model.groups.map((group, index) => <section key={group.when} className="ob-asks-group" aria-labelledby={`ob-asks-group-${index}`}
        ref={(node) => {
          if (!node) return;
          groups.current.set(group.when, node);
          return () => { groups.current.delete(group.when); };
        }}>
        <h3 id={`ob-asks-group-${index}`} className="ob-asks-group-title">
          <span>{whenLabel(group.when)}</span><span aria-hidden="true">·</span><span className="ob-asks-group-count">{group.asks.length}</span>
          {group.hidden > 0 && <small>{t("另有已答 {n} 条", { n: group.hidden })}</small>}
        </h3>
        {group.asks.length > 0
          ? <ol className="ob-asks-list">{group.asks.map((ask, position) => <AskCard key={`${ask.id}:${position}`} ask={ask} whenLabel={whenLabel(ask.when)}
            chapters={chapters} refs={refs} open={open} t={t} />)}</ol>
          : <p className="ob-asks-group-done">{t("这个场合的问题都问过了。")}</p>}
      </section>)}
  </section>;
}
