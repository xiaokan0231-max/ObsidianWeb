"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { pageIndexForLine, readingPages } from "@/lib/onboarding-pages";
import type { VizLink } from "@/lib/onboarding-viz-spec";
import {
  build as buildWords, matchesWordsFilter, mergeWords, searchWords, wordsFacets, wordsFilterKey,
  type WordsCard, type WordsEntry, type WordsFilter, type WordsModel,
} from "@/lib/onboarding-viz/words";
import { extendCopy, type CopyTable, type Translate } from "../onboarding-copy";
import { PrepSearchBox, useSlashFocus } from "../prep-search";
import type { VizChapterSources, VizMode, VizView, VizViewContext } from "./shared";
import "../styles/onboarding-viz-words.css";

/*
 * 词表的三种画法：
 * - 正文原位：这张表的行画成卡片墙；
 * - 封面：preset 的词画成紧凑卡（词加读音），想看意思和例句点进那一节；
 * - 主题页：本组各册的词表合起来去重，做成检索工具（搜日语、读音、中文，按 preset 和分类筛）。
 * 误会卡把「容易想成」划掉、用箭头指向「在报社里是」：除了颜色还有删除线、箭头和文字标签。
 * 封面和主题页画的卡和 build 数的不是同一批，读屏说明由这里自己写（外框按 wordsOwnSummary 不再挂 build 的摘要）。
 */

const WORDS_JA: CopyTable = {
  "搜日语、读音或中文": "日本語・読み・中国語で検索", "搜索词库": "用語集を検索", "按 / 键跳到搜索框": "/ キーで検索欄へ",
  "{n} 个词": "{n} 語", "找到 {n} 个": "{n} 件見つかりました", "全部": "すべて", "筛选词条": "用語の絞り込み",
  "没有找到「{q}」。": "「{q}」は見つかりませんでした。", "在「全部」里有 {n} 个 →": "「すべて」には {n} 件 →",
  "这一类还没有词。": "この分類にはまだ用語がありません。",
  "容易想成": "誤解しやすい意味", "在报社里是": "新聞社での意味", "例句": "例文", "来源": "出典の分冊",
  "第 {n} 册": "第{n}分冊", "第 {n} 册全部": "第{n}分冊すべて", "{name}全部": "{name}すべて", "打开{label}": "{label}を開く", "打开{label}里这张表所在的一节": "{label}でこの表がある節を開く",
  "还有 {n} 个": "ほか {n} 語", "看这 {n} 个词的意思和例句": "この {n} 語の意味と例文を見る", "首周先记的词": "最初に覚える語",
  "推断": "推測",
  "当前筛选": "現在の絞り込み", "{name}：{n} 个词。": "{name}：{n} 語。", "{name}：{n} 个词，这里列出前 {k} 个。": "{name}：{n} 語。ここでは最初の {k} 語を表示しています。",
  "共 {total} 个词，现在全部显示。": "全 {total} 語をすべて表示しています。",
  "共 {total} 个词；现在显示「{scope}」的 {n} 个。": "全 {total} 語。いまは「{scope}」の {n} 語を表示しています。",
  "共 {total} 个词；搜「{q}」找到 {n} 个。": "全 {total} 語。「{q}」で {n} 件見つかりました。",
  "共 {total} 个词；在「{scope}」里搜「{q}」，找到 {n} 个。": "全 {total} 語。「{scope}」の中で「{q}」を検索し、{n} 件見つかりました。",
};

const Words: VizView<WordsModel> = function Words({ model, mode, ctx }) {
  if (mode === "hub") return <WordsHub model={model} ctx={ctx} />;
  if (!model.entries.length) return null;
  if (mode === "cover") return <WordsCompact model={model} ctx={ctx} />;
  return <WordsInline model={model} ctx={ctx} />;
};

export default Words;

/** 封面只摆 preset 的词、主题页合并几册又随筛选变：这两处的读屏说明由下面的组件自己写，和屏幕上的卡数一起变。 */
export const wordsOwnSummary = (mode: VizMode) => mode !== "inline";

/**
 * 主题页的检索工具合并哪几册的哪些来源：本组每一册的全部词表，按目录顺序。切到「表」时外框照这一批按册列表，
 * 和图用同一个函数取，图里有的词在表里就一定找得到。别的场合、本组里没有词表时只画这一份来源，返回 null。
 */
export function wordsDrawnSources(mode: VizMode, group: readonly VizChapterSources[]): VizChapterSources[] | null {
  if (mode !== "hub") return null;
  const drawn = group.flatMap((chapter) => {
    const sources = chapter.sources.filter((source) => source.marker.type === "words");
    return sources.length ? [{ ...chapter, sources }] : [];
  });
  return drawn.length ? drawn : null;
}

/** 主题页给读屏的说明：总数、当前筛选和眼前的卡数。scope 为 null 表示「全部」。 */
export function wordsHubSummary(baseT: Translate, { total, shown, scope, query }: { total: number; shown: number; scope: string | null; query: string }): string {
  const t = extendCopy(baseT, WORDS_JA);
  const q = query.trim();
  if (q) return scope === null
    ? t("共 {total} 个词；搜「{q}」找到 {n} 个。", { total, q, n: shown })
    : t("共 {total} 个词；在「{scope}」里搜「{q}」，找到 {n} 个。", { total, scope, q, n: shown });
  return scope === null ? t("共 {total} 个词，现在全部显示。", { total }) : t("共 {total} 个词；现在显示「{scope}」的 {n} 个。", { total, scope, n: shown });
}

// ── 原位：卡片墙 ──────────────────────────────────────────────────────────

function WordsInline({ model, ctx }: { model: WordsModel; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, WORDS_JA);
  const cards = useMemo(() => mergeWords(model.entries), [model.entries]);
  return <WordsWall cards={cards} mode="inline" ctx={ctx} t={t} />;
}

// ── 封面：紧凑卡 ──────────────────────────────────────────────────────────

/** 封面高度上限 320px：4 列 × 6 行，多的写「还有 n 个」。 */
const COVER_LIMIT = 24;

function WordsCompact({ model, ctx }: { model: WordsModel; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, WORDS_JA);
  const cards = useMemo(() => {
    const own = model.entries.filter((entry) => entry.tableLine === model.markedLine);
    const preset = model.preset ? own.filter((entry) => entry.preset === model.preset) : own;
    return mergeWords(preset.length ? preset : own);
  }, [model]);
  const shown = cards.slice(0, COVER_LIMIT);
  const name = model.preset ?? t("首周先记的词");
  return <div className="ob-words" data-mode="cover">
    <p className="sr-only">{cards.length > shown.length
      ? t("{name}：{n} 个词，这里列出前 {k} 个。", { name, n: cards.length, k: shown.length })
      : t("{name}：{n} 个词。", { name, n: cards.length })}</p>
    <ul className="ob-words-compact" aria-label={name} lang="ja">
      {shown.map((card) => <li key={card.key} title={card.meaning}>
        <strong>{card.term}</strong>
        {card.reading && <span>{card.reading}</span>}
      </li>)}
    </ul>
    <div className="ob-words-compact-foot">
      {cards.length > shown.length && <span>{t("还有 {n} 个", { n: cards.length - shown.length })}</span>}
      <button type="button" className="ob-viz-chip" onClick={() => ctx.openLine(model.markedLine)}>
        {t("看这 {n} 个词的意思和例句", { n: cards.length })} <span aria-hidden="true">→</span>
      </button>
    </div>
  </div>;
}

// ── 主题页：检索工具 ───────────────────────────────────────────────────────

const ALL: WordsFilter = { kind: "all" };

function WordsHub({ model, ctx }: { model: WordsModel; ctx: VizViewContext }) {
  const t = extendCopy(ctx.t, WORDS_JA);
  const inputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(inputRef);
  const [query, setQuery] = useState("");
  // null＝还没点过筛选：平时先摆第一组 preset（首周先记），全部两百多张卡会把下面的分册卡推到几屏之外；
  // 一旦开始搜，就在全部词里找，免得要找的词因为不在先记的那几十个里而「搜不到」。
  const [chosen, setFilter] = useState<WordsFilter | null>(null);
  const deferredQuery = useDeferredValue(query);

  // 本组各册的词表都合进来；主题页没给本组来源时（单独渲染），只用这一册。
  const { group, chapterId, today, milestones } = ctx;
  const ownEntries = model.entries;
  const { cards, facets } = useMemo(() => {
    const entries: WordsEntry[] = [];
    for (const chapter of wordsDrawnSources("hub", group) ?? []) {
      for (const source of chapter.sources) {
        const result = buildWords(source, { chapterId: chapter.chapterId, today, milestones });
        if (result.ok) entries.push(...result.model.entries);
      }
    }
    const merged = mergeWords(entries.length ? entries : ownEntries);
    const owner = group.find((chapter) => chapter.chapterId === chapterId);
    return { cards: merged, facets: wordsFacets(merged, { chapterId, content: owner?.content }) };
  }, [group, chapterId, today, milestones, ownEntries]);

  const matched = useMemo(() => searchWords(cards, deferredQuery), [cards, deferredQuery]);
  const searching = deferredQuery.trim() !== "";
  const firstPreset = facets.presets[0];
  const filter: WordsFilter = useMemo(() => chosen ?? (searching || !firstPreset ? ALL : { kind: "preset", name: firstPreset }), [chosen, searching, firstPreset]);
  const shown = useMemo(() => matched.filter((card) => matchesWordsFilter(card, filter)), [matched, filter]);
  const message = searching ? t("找到 {n} 个", { n: shown.length }) : t("{n} 个词", { n: shown.length });

  // 读屏播报：输入停 300ms 后再报一次结果数，边打字边报会把每个字母都念一遍。第一次渲染不报。
  const [announced, setAnnounced] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    const timer = setTimeout(() => setAnnounced(message), 300);
    return () => clearTimeout(timer);
  }, [message]);

  // 别册整册一项，名字按来源册写「第 11 册全部」：册的短名常带着数（「首周 20 词」），这一项却收了那一册所有词表的词，
  // 名字里的 20 和旁边算出来的 50 对不上。
  const chapterLabel = (chapterId: string) => {
    const chapter = ctx.chapterOf(chapterId);
    if (!chapter) return chapterId;
    return chapter.number === null ? t("{name}全部", { name: chapter.short }) : t("第 {n} 册全部", { n: chapter.number });
  };
  const options: { filter: WordsFilter; label: string; group: "preset" | "category"; hint?: string }[] = [
    ...facets.presets.map((name) => ({ filter: { kind: "preset", name } as WordsFilter, label: name, group: "preset" as const })),
    { filter: ALL, label: t("全部"), group: "preset" },
    ...facets.sections.map((section) => ({ filter: { kind: "section", chapterId: section.chapterId, h2Line: section.h2Line } as WordsFilter, label: section.label, group: "category" as const })),
    // 册名不在 chip 上了，悬停看是哪一册。
    ...facets.chapters.map((chapterId) => ({ filter: { kind: "chapter", chapterId } as WordsFilter, label: chapterLabel(chapterId), group: "category" as const, hint: ctx.chapterOf(chapterId)?.title })),
  ];
  const current = wordsFilterKey(filter);
  // 选过的筛选项在本组又读到一册后可能不在选项里了：说不出名字也不能说成「全部」。
  const scope = filter.kind === "all" ? null : options.find((option) => wordsFilterKey(option.filter) === current)?.label ?? t("当前筛选");
  // 不放进 aria-live：筛选、搜索后的结果数由搜索框旁的播报区念；这一句随时反映眼前这一屏，读到这张图时听到的就是对的数。
  const summary = wordsHubSummary(t, { total: cards.length, shown: shown.length, scope, query: deferredQuery });

  return <div className="ob-words" data-mode="hub">
    <p className="sr-only">{summary}</p>
    <div className="ob-words-bar">
      <div className="ob-words-searchwrap">
        <PrepSearchBox className="ob-words-search" value={query} onChange={setQuery} inputRef={inputRef}
          placeholder={t("搜日语、读音或中文")} label={t("搜索词库")} />
        {!query && <kbd className="ob-words-slash" title={t("按 / 键跳到搜索框")} aria-hidden="true">/</kbd>}
      </div>
      <span className="ob-words-count" aria-hidden="true">{message}</span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">{announced}</span>
    </div>
    <div className="ob-words-filters" role="group" aria-label={t("筛选词条")}>
      {options.map((option, index) => {
        const key = wordsFilterKey(option.filter);
        const count = matched.filter((card) => matchesWordsFilter(card, option.filter)).length;
        const divider = option.group === "category" && options[index - 1]?.group === "preset";
        return <span key={key} className="ob-words-filter-item" data-divider={divider ? "" : undefined}>
          <button type="button" className="ob-words-filter" aria-pressed={key === current} data-group={option.group} title={option.hint}
            // 笔记里写的名字（preset、H2）是中文；「第 11 册全部」「全部」是界面文言，跟着界面语言。
            lang={option.filter.kind === "section" || option.filter.kind === "preset" ? "zh-CN" : undefined}
            onClick={() => setFilter(option.filter)}>
            {option.label} <b>{count}</b>
          </button>
        </span>;
      })}
    </div>
    {shown.length > 0
      ? <WordsWall cards={shown} mode="hub" ctx={ctx} t={t} />
      : <p className="ob-words-empty">
        {searching ? t("没有找到「{q}」。", { q: deferredQuery.trim() }) : t("这一类还没有词。")}
        {filter.kind !== "all" && matched.length > 0 && <button type="button" className="ob-viz-chip" onClick={() => setFilter(ALL)}>{t("在「全部」里有 {n} 个 →", { n: matched.length })}</button>}
      </p>}
  </div>;
}

// ── 卡片 ─────────────────────────────────────────────────────────────────

function WordsWall({ cards, mode, ctx, t }: { cards: readonly WordsCard[]; mode: VizMode; ctx: VizViewContext; t: Translate }) {
  // 别册的「表所在的一节」要按那一册的正文拆页。只在点的时候拆：几百张卡不必每张都先算一遍。
  const openSource = (chapterId: string, line: number) => {
    if (chapterId === ctx.chapterId) return ctx.openLine(line);
    const content = ctx.group.find((chapter) => chapter.chapterId === chapterId)?.content;
    const pages = content ? readingPages(content) : [];
    const index = pageIndexForLine(pages, line);
    ctx.openChapter(chapterId, index > 0 ? pages[index].key : null);
  };
  return <ul className="ob-words-wall" data-mode={mode}>
    {cards.map((card) => <WordCard key={card.key} card={card} mode={mode} ctx={ctx} t={t} openSource={openSource} />)}
  </ul>;
}

type Chip = { chapterId: string; label: string; open: () => void; hint: string };

function WordCard({ card, mode, ctx, t, openSource }: {
  card: WordsCard; mode: VizMode; ctx: VizViewContext; t: Translate; openSource: (chapterId: string, line: number) => void;
}) {
  const chapterName = (chapterId: string, fallback: string) => {
    const number = ctx.chapterOf(chapterId)?.number;
    return number === null || number === undefined ? fallback : t("第 {n} 册", { n: number });
  };
  // 主题页：来源册全部保留，点了翻到那张表所在的一节；「详见」里的别册也列上。正文原位：本册就是这一页，只列别册。
  const chips: Chip[] = [];
  if (mode === "hub") {
    for (const source of card.sources) {
      const label = chapterName(source.chapterId, ctx.chapterOf(source.chapterId)?.short ?? source.chapterId);
      chips.push({ chapterId: source.chapterId, label, open: () => openSource(source.chapterId, source.line), hint: t("打开{label}里这张表所在的一节", { label }) });
    }
  }
  for (const link of card.links) {
    if (!link.chapterId || chips.some((chip) => chip.chapterId === link.chapterId)) continue;
    if (mode !== "hub" && link.chapterId === ctx.chapterId) continue;
    chips.push(linkChip(link, chapterName, ctx, t));
  }
  return <li className="ob-word" data-misread={card.misread ? "" : undefined}>
    <div className="ob-word-head" lang="ja">
      <strong className="ob-word-term">{card.term}</strong>
      {card.reading && <span className="ob-word-reading">{card.reading}</span>}
    </div>
    {card.misread
      ? <div className="ob-word-misread" lang="zh-CN">
        <p className="ob-word-wrong"><span className="ob-word-tag">{t("容易想成")}</span> <del>{card.misread}</del></p>
        <p className="ob-word-right" data-kind={card.infer ? "infer" : undefined}>
          <span className="ob-word-arrow" aria-hidden="true">→</span>
          <span className="sr-only">{t("在报社里是")}：</span>{card.meaning}
        </p>
      </div>
      : <p className="ob-word-meaning" lang="zh-CN" data-kind={card.infer ? "infer" : undefined}>{card.meaning}</p>}
    {card.tell && <p className="ob-word-note" lang="zh-CN"><span className="ob-word-tag">{card.tell.label}</span> {card.tell.text}</p>}
    {card.example && <details className="ob-word-example">
      <summary title={card.example.text}><span className="sr-only">{card.example.label || t("例句")}：</span><span lang="ja">{card.example.text}</span></summary>
    </details>}
    {/* 「在哪一环」写成带列名的一行，不做成 chip：chip 一行只放能点的分册，几个来源册加上站名会挤成两三行。 */}
    {card.stage.length > 0 && <p className="ob-word-note" lang="zh-CN"><span className="ob-word-tag">{card.stageLabel}</span> {card.stage.join("、")}</p>}
    {card.refs.map((ref) => <p key={`${ref.label}:${ref.text}`} className="ob-word-note" lang="zh-CN"><span className="ob-word-tag">{ref.label}</span> {ref.text}</p>)}
    {chips.length > 0 && <div className="ob-word-chips">
      {chips.map((chip) => <button key={chip.chapterId} type="button" className="ob-viz-chip" title={chip.hint} aria-label={chip.hint} onClick={chip.open}>
        {chip.label} <span aria-hidden="true">↗</span>
      </button>)}
    </div>}
  </li>;
}

function linkChip(link: VizLink, chapterName: (chapterId: string, fallback: string) => string, ctx: VizViewContext, t: Translate): Chip {
  const chapterId = link.chapterId!;
  const label = chapterName(chapterId, link.label);
  return { chapterId, label, open: () => ctx.openChapter(chapterId, link.section), hint: t("打开{label}", { label: link.section ? `${label}「${link.section}」` : label }) };
}
