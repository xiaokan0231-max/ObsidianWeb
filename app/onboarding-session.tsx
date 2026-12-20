"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { prepInlineText, type InterviewPrepDoc } from "@/lib/interview-prep-doc";
import { prepOnboardingView, type OnboardingAsk, type OnboardingChapter } from "@/lib/interview-prep-onboarding";
import { PREP_ONBOARDING_ASK_WHENS } from "@/lib/interview-prep-validation.mjs";
import { findHeadingBySection } from "@/lib/memory-atlas-data";
import { scanReadingHeadings } from "@/lib/reading-document";
import type { Note } from "@/lib/notes";
import { OPEN_NOTE_LABEL } from "@/lib/ui-labels";
import { menuLabel } from "@/lib/ui-menu-labels";
import type { UiLocale } from "@/lib/ui-locale";
import { Blocks, Inlines } from "./prep-doc-render";
import { prepCountdown } from "./interview-session-v2";
import MarkdownDocument from "./markdown-document";
import { useUiLocale } from "./ui-locale";
import { textCodec, useUrlState } from "./use-url-state";
import "./styles/onboarding-session.css";

const COPY_JA: Record<string, string> = {
  "入职准备": "入社準備", "总览": "概要", "待问清单": "質問リスト", "一页纸": "一枚メモ", "资料与口径": "資料と前提",
  "现在读": "今読むもの", "现在办": "今やること", "现在问": "次に聞くこと", "全部分册": "すべての分冊", "关于这一页": "このページについて",
  "今天": "今日", "还有 {n} 天": "あと{n}日", "已过 {n} 天": "{n}日経過",
  "分钟": "分", "约 {n} 分钟": "約{n}分", "{n} 册": "{n}冊", "还没问 {n}": "未確認 {n}", "第 {n} / {total} 册": "{n} / {total}",
  "本册目录": "この分冊の目次", "前后分册": "前後の分冊", "上一册": "前の分冊", "下一册": "次の分冊", "入职准备目录": "入社準備の目次",
  "正在读取这一册…": "読み込み中…", "这一册读取失败。": "この分冊を読み込めませんでした。", "重试": "再試行",
  "没有找到「{name}」这一节，已回到本册开头。": "「{name}」という節が見つからないため、分冊の先頭を表示しています。", "没有找到「{name}」这一节。": "「{name}」という節が見つかりません。",
  "全部场合": "すべて", "只看还没问的": "未確認のみ", "想知道": "知りたいこと", "线索": "手がかり", "回答": "回答", "还没问": "未確認",
  "这个场合的问题都问过了。": "この場面の質問はすべて確認済みです。", "这个场合还没有问题。": "この場面の質問はまだありません。", "问到后在原笔记「回答」一列补上。": "聞いたら元のノートの「回答」列に記入します。",
  "打印这一页": "このページを印刷", "只放公开信息和要问的问题，可以带去公司。": "公開情報と質問だけです。会社に持参できます。",
  "这几张表的表头对不上，内容没有显示：": "次の表は見出しが一致しないため表示していません：",
  "入社前": "入社前", "初日": "初日", "初週": "最初の週", "1on1": "1on1",
  "案件记录": "応募記録",
  "入职准备已单独放进左栏「入职」。": "入社準備は左の「入社準備」に移しました。", "在「入职」里打开": "「入社準備」で開く",
  "正在读取入职准备…": "入社準備を読み込んでいます…", "入职准备读取失败": "入社準備を読み込めませんでした",
  "还没有入职准备": "入社準備はまだありません",
  "拿到内定、决定入职后写一份入职准备稿，这里就会出现。入职准备只保存在本机资料里，线上版不显示。": "内定後に入社準備ノートを作ると、ここに表示されます。入社準備はこのパソコンの資料だけにあり、公開版には表示されません。",
  "这份笔记认不出是入职准备稿，请打开原笔记检查格式。": "入社準備ノートとして読み取れませんでした。元のノートの形式を確認してください。",
  "资料索引没有更新成功，先显示上一版。": "資料の索引を更新できなかったため、前の版を表示しています。",
  "资料索引正在更新，先显示上一版。": "資料の索引を更新中です。前の版を表示しています。",
  "切换入职准备": "入社準備を切り替える",
  "正文没有更新成功，先显示上一版。": "本文を更新できなかったため、前の版を表示しています。",
};

type Translate = (label: string, values?: Record<string, string | number>) => string;

/** 入职一级页和面试作战里的指路卡共用这一份文言。 */
export function onboardingCopy(locale: UiLocale): Translate {
  return (label, values = {}) => (locale === "ja" ? COPY_JA[label] ?? menuLabel(label, locale) : label)
    .replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
}
type ChapterState = { path: string; note: Note | null; error: boolean };
type ChapterCache = Map<string, Note>;
/** 每次点击都新建对象：重复点同一个小节链接也要再跳一次。 */
type PendingSection = { section: string };

/**
 * 分册正文按需读取。不带资料版本号：分册之间没有需要对齐的引用，直接取当前正文就不会因为
 * 刚改过笔记、索引还在重建而报版本冲突。读过的先显示旧稿，同时在后台换成最新的；
 * 缓存由外层持有，因为换册时正文组件会整个重建。source 是正本笔记：重新读取资料后它换成新对象，分册跟着重取。
 */
function useChapterNote(path: string, cache: ChapterCache, source: Note) {
  const [state, setState] = useState<ChapterState>(() => ({ path, note: cache.get(path) ?? null, error: false }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    fetch(`/api/note?${new URLSearchParams({ path })}`, { signal, cache: "no-store" }).then(async (response) => {
      const payload = await response.json() as { note?: Note };
      if (!response.ok || typeof payload.note?.content !== "string") throw new Error("分册正文无效");
      cache.set(path, payload.note);
      if (!controller.signal.aborted) setState({ path, note: payload.note, error: false });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ path, note: cache.get(path) ?? null, error: !cache.has(path) });
    });
    return () => controller.abort();
  }, [path, attempt, cache, source]);
  return { note: state.note, error: state.error, retry: () => { setState({ path, note: null, error: false }); setAttempt((value) => value + 1); } };
}

/** 不用 #锚点：外壳用地址记录视图，改 hash 会被当成一次前进。焦点一起过去，键盘用户才能从那一节接着往下走。 */
function jump(article: HTMLElement | null, id: string) {
  const target = article?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
  if (!target) return;
  target.scrollIntoView({ block: "start", behavior: "instant" });
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

function ChapterArticle({ chapter, cache, source, position, total, previous, next, pendingSection, onSelect, onWikiLink, t }: {
  chapter: OnboardingChapter; cache: ChapterCache; source: Note; position: number; total: number;
  previous?: OnboardingChapter; next?: OnboardingChapter;
  pendingSection: PendingSection | null;
  onSelect: (id: string) => void;
  onWikiLink: (target: string, section?: string) => void;
  t: Translate;
}) {
  const { note, error, retry } = useChapterNote(chapter.path, cache, source);
  const article = useRef<HTMLElement>(null);
  const headings = useMemo(() => note ? scanReadingHeadings(note.content) : [], [note]);
  // 分册里的链接可以指到另一册的某一节；正文到手后才知道那一节在哪。
  const located = useRef<PendingSection | null>(null);
  // 随这一册一起到的小节是从别处跳来的；之后才到的是本册里的链接，读者正在读的位置不能丢。
  const arrivedWith = useRef(pendingSection);
  const [missing, setMissing] = useState({ section: "", here: false });
  useEffect(() => {
    if (!note || !pendingSection || located.current === pendingSection) return;
    // 定位只做一次：后台换成最新正文时再滚，会把已经往下读的人拽回来。
    located.current = pendingSection;
    const heading = findHeadingBySection(headings, pendingSection.section);
    // 小节改名后旧链接还在：跨册就停在册名下方（不被吸顶页头盖住），本册里就原地不动，两种都说清楚没找到。
    const here = pendingSection !== arrivedWith.current;
    setMissing({ section: heading ? "" : pendingSection.section, here });
    if (heading) jump(article.current, heading.id);
    else if (!here) {
      article.current?.closest(".onboarding-layout")?.scrollIntoView({ block: "start", behavior: "instant" });
      article.current?.querySelector<HTMLElement>("[data-page-title]")?.focus({ preventScroll: true });
    }
  }, [note, headings, pendingSection]);
  // 本册里的提示跟着视口走，几秒后收起，不一直压在正在读的段落上。
  useEffect(() => {
    if (!missing.section || !missing.here) return;
    const timer = setTimeout(() => setMissing({ section: "", here: false }), 6000);
    return () => clearTimeout(timer);
  }, [missing]);
  return <>
    <article ref={article} className="onboarding-article" aria-labelledby="onboarding-title" lang="zh-CN">
      <header className="onboarding-article-head">
        <small>{chapter.group} · {t("第 {n} / {total} 册", { n: position, total })} · {t("约 {n} 分钟", { n: chapter.minutes })}</small>
        <h2 id="onboarding-title" tabIndex={-1} data-page-title>{chapter.title}</h2>
        {missing.section && !missing.here && <p className="onboarding-missing" role="status">{t("没有找到「{name}」这一节，已回到本册开头。", { name: missing.section })}</p>}
      </header>
      {missing.section && missing.here && <p className="onboarding-missing onboarding-missing--here" role="status">{t("没有找到「{name}」这一节。", { name: missing.section })}</p>}
      {error ? <p role="alert">{t("这一册读取失败。")} <button type="button" onClick={retry}>{t("重试")}</button></p>
        : note ? <div className="reader-prose onboarding-prose"><MarkdownDocument content={note.content} onWikiLink={onWikiLink} reading ruby /></div>
        : <p role="status">{t("正在读取这一册…")}</p>}
      <nav className="onboarding-pagination" aria-label={t("前后分册")}>
        {previous ? <button type="button" onClick={() => onSelect(previous.id)}><small>← {t("上一册")}</small><strong>{previous.title}</strong></button> : <span />}
        {next ? <button type="button" onClick={() => onSelect(next.id)}><small>{t("下一册")} →</small><strong>{next.title}</strong></button> : <span />}
      </nav>
    </article>
    {headings.length > 0 && <nav className="onboarding-toc" aria-label={t("本册目录")}>
      <strong>{t("本册目录")}</strong>
      {headings.map((heading) => <button type="button" key={heading.id} data-level={heading.level} onClick={() => jump(article.current, heading.id)}>{heading.text}</button>)}
    </nav>}
  </>;
}

function AskList({ asks, refs, t }: { asks: OnboardingAsk[]; refs: Refs; t: Translate }) {
  return <ol className="onboarding-asks">{asks.map((ask) => <li key={ask.id} data-open={ask.open || undefined}>
    <header><b>{ask.id}</b><span>{t(ask.when)}</span>{ask.open && <em>{t("还没问")}</em>}</header>
    <p className="onboarding-question" lang="ja"><Inlines nodes={ask.question} refs={refs} /></p>
    <dl>
      <div><dt>{t("想知道")}</dt><dd><Inlines nodes={ask.why} refs={refs} /></dd></div>
      {prepInlineText(ask.clue).trim() && <div><dt>{t("线索")}</dt><dd><Inlines nodes={ask.clue} refs={refs} /></dd></div>}
      {!ask.open && <div><dt>{t("回答")}</dt><dd><Inlines nodes={ask.answer} refs={refs} /></dd></div>}
    </dl>
  </li>)}</ol>;
}

type Refs = { onOpenWiki: (target: string, section?: string) => void; onOpenCard?: (id: string) => void };

/**
 * 入职准备：选考结束、开工之前用公开资料了解公司。前几场的页面回答「怎么答」，这里回答「他们在做什么、我落在哪一环」，
 * 所以按教材排：左边目录，中间一册正文，右边本册小节。首屏只放现在要读、要办、要问的。
 */
export default function OnboardingSession({ doc, today, onOpen, onOpenWiki, onOpenCard, contextPicker, companyAction, historyLinks }: {
  doc: InterviewPrepDoc;
  today: string;
  onOpen: (note: Note) => void;
  onOpenWiki: (target: string, section?: string) => void;
  /** 只有面试作战里给：回答卡浮层要靠面试目录的资料版本，一级页没有它，就按普通双链打开原笔记的那一节。 */
  onOpenCard?: (id: string) => void;
  contextPicker: ReactNode;
  companyAction: ReactNode;
  historyLinks?: ReactNode;
}) {
  const { locale } = useUiLocale();
  const t = onboardingCopy(locale);
  const view = useMemo(() => prepOnboardingView(doc), [doc]);
  const chapters = useMemo(() => view.chapterGroups.flatMap((group) => group.chapters), [view]);
  const [page, setPage] = useUrlState("onboarding", "home", textCodec);
  const [pendingSection, setPendingSection] = useState<PendingSection | null>(null);
  const [when, setWhen] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [chapterCache] = useState<ChapterCache>(() => new Map());
  const layout = useRef<HTMLDivElement>(null);
  const index = chapters.findIndex((chapter) => chapter.id === page);
  const chapter = chapters[index];
  // 分册改名后旧地址认不出来，回总览而不是空白。
  const shown = chapter ? chapter.id : ["asks", "sheet", "sources"].includes(page) ? page : "home";

  const select = useCallback((id: string, section = "") => {
    setPage(id);
    setPendingSection(section ? { section } : null);
    // 长文读到一半换册，要回到新一册的开头；带小节的链接由正文自己定位，这里再滚会盖掉它。
    if (!section) requestAnimationFrame(() => {
      layout.current?.scrollIntoView({ block: "start", behavior: "instant" });
      // 按下的按钮随旧页一起卸载时焦点会掉回 body，接着按 Tab 又从头走一遍目录，所以交给新页标题。
      if (document.activeElement === document.body) layout.current?.querySelector<HTMLElement>("[data-page-title]")?.focus({ preventScroll: true });
    });
  }, [setPage]);
  const openWiki = useCallback((target: string, section?: string) => {
    const id = target.split("/").at(-1)?.replace(/\.md$/, "") || page;
    if (chapters.some((item) => item.id === id)) select(id, section);
    else onOpenWiki(target, section);
  }, [chapters, onOpenWiki, page, select]);
  const refs = { onOpenWiki: openWiki, onOpenCard };

  const openAsks = view.asks.filter((ask) => ask.open);
  const listedAsks = view.asks.filter((ask) => (!when || ask.when === when) && (!openOnly || ask.open));
  const nextMilestone = view.milestones.find((item) => (prepCountdown(item.date, today)?.days ?? -1) >= 0);
  const dayText = (date: string) => {
    const days = prepCountdown(date, today)?.days;
    return days === undefined ? "" : days === 0 ? t("今天") : days > 0 ? t("还有 {n} 天", { n: days }) : t("已过 {n} 天", { n: -days });
  };
  const entry = (id: string, label: string, aside?: ReactNode) => <button type="button" key={id} aria-current={shown === id ? "page" : undefined} onClick={() => select(id)}>
    <span>{label}</span>{aside && <small>{aside}</small>}
  </button>;

  return <div className="session-v2 session-v2--compact onboarding-session">
    <header className="v2-header">
      <div className="v2-heading">
        <p className="v2-kicker">{t("入职准备")}{nextMilestone && <b className="v2-countdown later"><span><Inlines nodes={nextMilestone.title} /> · {dayText(nextMilestone.date)}</span></b>}</p>
        <h1>{doc.company || doc.title}</h1>
      </div>
      <div className="v2-switches">{contextPicker}{companyAction}</div>
      {historyLinks}
    </header>
    {view.broken.length > 0 && <p className="onboarding-broken" role="alert">{t("这几张表的表头对不上，内容没有显示：")}{view.broken.join("、")}</p>}

    <div ref={layout} className="onboarding-layout" data-page={chapter ? "chapter" : shown}>
      <nav className="onboarding-catalog" aria-label={t("入职准备目录")}>
        <section>
          {entry("home", t("总览"))}
          {entry("asks", t("待问清单"), openAsks.length || undefined)}
          {entry("sheet", t("一页纸"))}
          {entry("sources", t("资料与口径"))}
        </section>
        {view.chapterGroups.map((group) => <section key={group.name}>
          <h3 lang="zh-CN">{group.name}</h3>
          {group.chapters.map((item) => entry(item.id, item.title, `${item.minutes} ${t("分钟")}`))}
        </section>)}
        <footer>
          <button type="button" onClick={() => onOpen(doc.note)}>{t(OPEN_NOTE_LABEL)}</button>
          {doc.caseLink && <button type="button" onClick={() => onOpenWiki(doc.caseLink)}>{t("案件记录")}</button>}
        </footer>
      </nav>

      {chapter ? <ChapterArticle key={chapter.id} chapter={chapter} cache={chapterCache} source={doc.note} position={index + 1} total={chapters.length} previous={chapters[index - 1]} next={chapters[index + 1]}
        pendingSection={pendingSection} onSelect={select} onWikiLink={openWiki} t={t} /> : <main className="onboarding-main">
        {shown === "home" && <>
          {view.milestones.length > 0 && <ol className="onboarding-milestones">{view.milestones.map((item) => <li key={item.date + prepInlineText(item.title)} data-next={item === nextMilestone || undefined}>
            <time dateTime={item.date}>{item.date}</time><strong><Inlines nodes={item.title} refs={refs} /></strong><span>{dayText(item.date)}</span><p><Inlines nodes={item.note} refs={refs} /></p>
          </li>)}</ol>}
          {view.milestoneNotes.length > 0 && <div className="onboarding-hint"><Blocks blocks={view.milestoneNotes} refs={refs} idPrefix="onboarding-milestones" /></div>}
          <div className="onboarding-now">
            <section><h2>{t("现在读")}</h2><Blocks blocks={view.reading} refs={refs} idPrefix="onboarding-reading" /></section>
            <section><h2>{t("现在办")}</h2><Blocks blocks={view.todo} refs={refs} idPrefix="onboarding-todo" /></section>
            <section><h2>{t("现在问")}</h2>
              <ul>{openAsks.slice(0, 4).map((ask) => <li key={ask.id}><small>{t(ask.when)}</small><span lang="ja"><Inlines nodes={ask.question} refs={refs} /></span></li>)}</ul>
              <button type="button" onClick={() => select("asks")}>{t("待问清单")} · {t("还没问 {n}", { n: openAsks.length })} →</button>
            </section>
          </div>
          <section className="onboarding-shelf">
            <h2>{t("全部分册")} <small>{t("{n} 册", { n: chapters.length })}</small></h2>
            {view.chapterNotes.length > 0 && <div className="onboarding-hint"><Blocks blocks={view.chapterNotes} refs={refs} idPrefix="onboarding-chapters" /></div>}
            {/* 分组写在卡片上、连续排：按组分行的话，只有一两册的组会留出大半行空白。 */}
            <div>{chapters.map((item) => <button type="button" key={item.id} onClick={() => select(item.id)} lang="zh-CN">
              <small>{item.group}</small><small>{item.minutes} {t("分钟")}</small><strong>{item.title}</strong><span>{prepInlineText(item.summary)}</span>
            </button>)}</div>
          </section>
          {view.overview.length > 0 && <section className="onboarding-about v2-body"><h2>{t("关于这一页")}</h2><Blocks blocks={view.overview} refs={refs} idPrefix="onboarding-overview" /></section>}
        </>}

        {shown === "asks" && <section aria-label={t("待问清单")}>
          <header className="onboarding-bar"><h2 tabIndex={-1} data-page-title>{t("待问清单")}</h2>
            <div role="group" aria-label={t("待问清单")}>
              {["", ...PREP_ONBOARDING_ASK_WHENS].map((item) => <button type="button" key={item} aria-pressed={when === item} onClick={() => setWhen(item)}>
                {item ? t(item) : t("全部场合")} <small>{view.asks.filter((ask) => !item || ask.when === item).length}</small></button>)}
            </div>
            <label><input type="checkbox" checked={openOnly} onChange={(event) => setOpenOnly(event.target.checked)} />{t("只看还没问的")}</label>
          </header>
          <div className="onboarding-hint"><p>{t("问到后在原笔记「回答」一列补上。")}</p><Blocks blocks={view.askNotes} refs={refs} idPrefix="onboarding-asks" /></div>
          {listedAsks.length ? <AskList asks={listedAsks} refs={refs} t={t} /> : <p role="status">{t(view.asks.some((ask) => !when || ask.when === when) ? "这个场合的问题都问过了。" : "这个场合还没有问题。")}</p>}
        </section>}

        {shown === "sheet" && <section aria-label={t("一页纸")}>
          <header className="onboarding-bar"><h2 tabIndex={-1} data-page-title>{t("一页纸")}</h2><p>{t("只放公开信息和要问的问题，可以带去公司。")}</p><button type="button" onClick={() => window.print()}>{t("打印这一页")}</button></header>
          <div className="onboarding-sheet">
            <h2>{doc.company}</h2>
            <Blocks blocks={view.sheetIntro} idPrefix="onboarding-sheet-intro" />
            <div>{view.sheet.map((card, cardIndex) => <section key={card.title}><h3>{card.title}</h3><Blocks blocks={card.blocks} idPrefix={`onboarding-sheet-${cardIndex}`} /></section>)}</div>
          </div>
        </section>}

        {shown === "sources" && <section className="v2-body"><h2>{t("资料与口径")}</h2><Blocks blocks={view.resources} refs={refs} idPrefix="onboarding-sources" /></section>}
      </main>}
    </div>
  </div>;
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
