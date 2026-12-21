"use client";

import { useState, type CSSProperties } from "react";
import { prepInlineText, type PrepInline } from "@/lib/interview-prep-doc";
import { currentAskGroup, milestoneTrack, type OnboardingChapter, type OnboardingView } from "@/lib/interview-prep-onboarding";
import type { OnboardingLocation } from "@/lib/onboarding-location";
import { extendCopy, type CopyTable, type Translate } from "./onboarding-copy";
import { progressGlyph, progressText, type OnboardingProgress } from "./onboarding-progress";
import { Blocks, Inlines } from "./prep-doc-render";

/*
 * 入职准备的总览：一屏回答「离下一个节点多远、现在做什么」。
 * 只用主笔记里已经有的东西（时间节点、现在办、现在读、待问、分册目录）和本机阅读记录，不读任何分册正文：
 * 总览是每次进来先看到的页，为了几个状态点去拉十几册正文不值得。
 */

const HOME_JA: CopyTable = {
  "时间节点": "日程",
  "已过 {n} 项": "{n}件経過",
  "{n} 天": "{n}日",
  "距上一项": "前の項目から",
  "先读路线": "読む順番",
  "共 {n} 分钟": "合計{n}分",
  "{n} 分钟": "{n}分",
  "继续读": "続きを読む",
  "开始读": "読み始める",
  "全部读完": "すべて読了",
  "这个场合": "この場面",
  "问题都问过了。": "質問はすべて確認済みです。",
  "主题": "テーマ",
  "{n} 个主题 · {m} 册": "{n}テーマ · {m}冊",
  "进入": "開く",
  "这一页怎么用": "このページの使い方",
  "阅读状态只记在这台电脑的浏览器里：○ 没打开过，◐ 读到一半，● 读完。换台电脑从头记，不写回笔记。": "閲読状況はこの端末のブラウザにだけ記録します：○ 未読、◐ 途中、● 読了。別の端末では最初からになり、ノートには書き戻しません。",
  "已清除。": "消去しました。",
};

type HomeRefs = { onOpenWiki: (target: string, section?: string) => void; onOpenCard?: (id: string) => void };
type ProgressReader = Pick<OnboardingProgress, "data" | "chapterState" | "latest">;

export type OnboardingHomeProps = {
  view: OnboardingView;
  /** 日本时间的今天，YYYY-MM-DD。 */
  today: string;
  progress: OnboardingProgress;
  open: (location: OnboardingLocation) => void;
  /** 主笔记里的双链：分册由外壳转回 open，其余打开原笔记。 */
  refs: HomeRefs;
  t: Translate;
};

/** 打开一册该落在哪：读到一半的回到上次那一页，没读过或读完的从封面开始。 */
export function chapterResume(progress: Pick<ProgressReader, "data" | "chapterState">, chapterId: string): OnboardingLocation {
  const entry = Object.hasOwn(progress.data.chapters, chapterId) ? progress.data.chapters[chapterId] : undefined;
  const done = progress.chapterState(chapterId).status === "done";
  return { kind: "chapter", id: chapterId, section: !done && entry?.last ? entry.last : null };
}

/**
 * 「继续读」去哪：最近读过、还没读完的那一册；没有的话按「现在读」的顺序取第一本没读完的，
 * 路线全读完了再按分册目录往下找。全部读完时为 null。resumed：这一册打开过，按钮写「继续读」，否则写「开始读」。
 */
export function continueReading(view: Pick<OnboardingView, "chapterGroups" | "readingRoute">, progress: ProgressReader):
  { chapter: OnboardingChapter; location: OnboardingLocation; resumed: boolean } | null {
  const chapters = view.chapterGroups.flatMap((group) => group.chapters);
  const byId = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const unfinished = (id: string) => byId.has(id) && progress.chapterState(id).status !== "done";
  const latest = progress.latest(chapters.map((chapter) => chapter.id));
  if (latest && unfinished(latest.chapterId)) return { chapter: byId.get(latest.chapterId)!, location: latest.location, resumed: true };
  const next = view.readingRoute.map((step) => step.chapterId).find(unfinished) ?? chapters.map((chapter) => chapter.id).find(unfinished);
  return next ? { chapter: byId.get(next)!, location: chapterResume(progress, next), resumed: progress.chapterState(next).opened } : null;
}

const monthDay = (date: string) => date.slice(5);
const plain = (inline: PrepInline[]) => prepInlineText(inline).replace(/\s+/g, " ").trim();

/**
 * 「现在办」每条标题下面的一行提示：原句去掉加粗的动作短语，剩下的期限、条件留一行。
 * 只露标题时卡片下半截是空的，旁边「先读路线」每条也是两行；提示放进去，不用一条条展开就知道要点。
 */
export function todoHint(item: { title: string; inline: PrepInline[] }): string {
  // 没有标题时整句已经当标题显示了，提示留空，不重复一遍。
  if (!item.title) return "";
  const text = plain(item.inline);
  const at = text.indexOf(item.title);
  const rest = at < 0 ? "" : text.slice(0, at) + text.slice(at + item.title.length);
  return rest.replace(/^[\s，、。；：,.;:]+|[\s，、。；：,.;:]+$/g, "").replace(/\s*([，、。；：])\s*[，、。；：]+/g, "$1");
}
const minutesOf = (chapters: readonly OnboardingChapter[]) => chapters.reduce((sum, chapter) => sum + chapter.minutes, 0);

/** 把「还有 {n} 天」拆成数字前后两段：数字单独放大，前后的字跟着语言走（日文是「あと{n}日」）。 */
function aroundNumber(t: Translate, label: string, n: number) {
  const [before = "", after = ""] = t(label, { n: "\u0000" }).split("\u0000");
  return <>{before && <small>{before.trim()}</small>}{n}{after && <small>{after.trim()}</small>}</>;
}

export default function OnboardingHome({ view, today, progress, open, refs, t: base }: OnboardingHomeProps) {
  const t = extendCopy(base, HOME_JA);
  const chapters = view.chapterGroups.flatMap((group) => group.chapters);
  const byId = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const route = view.readingRoute.flatMap((step) => byId.has(step.chapterId) ? [{ ...step, chapter: byId.get(step.chapterId)! }] : []);
  const openCount = view.asks.filter((ask) => ask.open).length;
  const askGroup = currentAskGroup(view.asks, 3);
  const resume = continueReading(view, progress);
  const state = (id: string) => progress.chapterState(id);
  const glyph = (id: string) => <>
    <span className="ob-state" aria-hidden="true">{progressGlyph(state(id))}</span>
    <span className="sr-only">（{progressText(state(id), t)}）</span>
  </>;
  const hasHowto = view.milestoneNotes.length > 0 || view.overview.length > 0 || view.chapterNotes.length > 0;

  return <div className="ob-home">
    <h2 className="sr-only" tabIndex={-1} data-page-title>{t("总览")}</h2>
    <Track view={view} today={today} refs={refs} t={t} />

    <div className="ob-home-now">
      {view.todoItems.length > 0 && <section className="ob-card" aria-labelledby="ob-home-todo">
        <h2 id="ob-home-todo">{t("现在办")}</h2>
        {/* 每条只露一行动作短语，原句收在展开里：六条原句全摊开要占半屏。 */}
        <ol className="ob-todo">{view.todoItems.map((item, index) => <li key={index}>
          <details>
            <summary><span className="ob-todo-num" aria-hidden="true">{index + 1}</span><span className="ob-todo-title" lang="zh-CN">{item.title || plain(item.inline)}</span>
              {todoHint(item) && <span className="ob-todo-hint" lang="zh-CN">{todoHint(item)}</span>}</summary>
            <div className="ob-todo-body" lang="zh-CN"><Blocks blocks={item.blocks} refs={refs} idPrefix={`onboarding-todo-${index}`} /></div>
          </details>
        </li>)}</ol>
      </section>}

      {route.length > 0 && <section className="ob-card" aria-labelledby="ob-home-route">
        <h2 id="ob-home-route">{t("先读路线")}</h2>
        <ol className="ob-route">{route.map((step, index) => <li key={step.chapterId}>
          <button type="button" onClick={() => open(chapterResume(progress, step.chapterId))} title={step.reason || undefined}>
            <span className="ob-route-num">{index + 1}</span>
            {glyph(step.chapterId)}
            <span className="ob-route-name" lang="zh-CN">{step.chapter.short}</span>
            <small className="ob-route-min">{t("{n} 分钟", { n: step.chapter.minutes })}</small>
            {step.reason && <span className="ob-route-reason" lang="zh-CN">{step.reason}</span>}
          </button>
        </li>)}</ol>
        <footer className="ob-card-foot">
          <span>{t("共 {n} 分钟", { n: minutesOf(route.map((step) => step.chapter)) })}</span>
          {resume
            ? <button type="button" className="ob-link" onClick={() => open(resume.location)}>
              {t(resume.resumed ? "继续读" : "开始读")}<span className="sr-only">：{resume.chapter.short}</span><span aria-hidden="true"> →</span>
            </button>
            : <span>{t("全部读完")}</span>}
        </footer>
      </section>}

      <section className="ob-card" aria-labelledby="ob-home-asks">
        <h2 id="ob-home-asks">{t("现在问")}{askGroup && <small>{t(askGroup.when)} · {t("还没问 {n}", { n: askGroup.open })}</small>}</h2>
        {askGroup
          ? <ul className="ob-ask-now">{askGroup.asks.map((ask) => <li key={ask.id}>
            <small>{t(ask.when)} · {ask.id}</small>
            <strong lang="zh-CN" title={plain(ask.why)}><Inlines nodes={ask.why} refs={refs} /></strong>
            <p lang="ja" title={plain(ask.question)}><Inlines nodes={ask.question} refs={refs} /></p>
          </li>)}</ul>
          : <p className="ob-card-empty">{t("问题都问过了。")}</p>}
        <footer className="ob-card-foot">
          <button type="button" className="ob-link" onClick={() => open({ kind: "asks" })}>
            {t("待问清单")} · {t("还没问 {n}", { n: openCount })}<span aria-hidden="true"> →</span>
          </button>
        </footer>
      </section>
    </div>

    {view.chapterGroups.length > 0 && <section className="ob-home-groups" aria-labelledby="ob-home-groups">
      <h2 id="ob-home-groups">{t("主题")}<small>{t("{n} 个主题 · {m} 册", { n: view.chapterGroups.length, m: chapters.length })}</small></h2>
      <ul className="ob-groups">{view.chapterGroups.map((group) => <li key={group.name} className="ob-group">
        <div className="ob-group-head">
          <h3 lang="zh-CN">{group.name}</h3>
          <small>{t("{n} 册", { n: group.chapters.length })} · {t("{n} 分钟", { n: minutesOf(group.chapters) })}</small>
          <button type="button" className="ob-link" onClick={() => open({ kind: "group", group: group.name })}>
            {t("进入")}<span className="sr-only">：{group.name}</span><span aria-hidden="true"> →</span>
          </button>
        </div>
        <ul className="ob-group-chips">{group.chapters.map((chapter) => <li key={chapter.id}>
          <button type="button" onClick={() => open(chapterResume(progress, chapter.id))} title={plain(chapter.summary) || chapter.title}>
            {chapter.number !== null && <span className="ob-chip-num">{String(chapter.number).padStart(2, "0")}</span>}
            <span lang="zh-CN">{chapter.short}</span>
            {glyph(chapter.id)}
          </button>
        </li>)}</ul>
      </li>)}</ul>
    </section>}

    <details className="ob-home-howto">
      <summary>{t("这一页怎么用")}</summary>
      <div>
        {hasHowto && <div className="ob-home-howto-notes" lang="zh-CN">
          <Blocks blocks={view.milestoneNotes} refs={refs} idPrefix="onboarding-milestones" />
          <Blocks blocks={view.overview} refs={refs} idPrefix="onboarding-overview" />
          <Blocks blocks={view.chapterNotes} refs={refs} idPrefix="onboarding-chapters" />
        </div>}
        <ProgressNote progress={progress} t={t} />
      </div>
    </details>
  </div>;
}

/**
 * 时间轴：节点等距排，段上写离上一个节点几天。按日期比例排的话，两天后和三个月后挤在一头，
 * 说明文字没处放；这里要读的是「先后和间隔」，间隔已经写在段上了。
 */
function Track({ view, today, refs, t }: { view: OnboardingView; today: string; refs: HomeRefs; t: Translate }) {
  const { past, upcoming } = milestoneTrack(view.milestones, today);
  if (!past.length && !upcoming.length) return null;
  const pastList = past.map((item) => `${item.date} ${plain(item.title)}`).join("\n");
  return <section className="ob-home-track" aria-labelledby="ob-home-track">
    <h2 id="ob-home-track" className="sr-only">{t("时间节点")}</h2>
    <ol style={{ "--ob-track-n": upcoming.length + 1 } as CSSProperties}>
      <li className="ob-track-node" data-kind="today">
        <span className="ob-track-mark" aria-hidden="true" />
        <p className="ob-track-head"><strong>{t("今天")}</strong><time dateTime={today}>{monthDay(today)}</time></p>
        {past.length > 0 && <p className="ob-track-note" title={pastList}>{t("已过 {n} 项", { n: past.length })}</p>}
      </li>
      {upcoming.map(({ milestone, days, gap }, index) => <li key={`${milestone.date}:${index}`} className="ob-track-node" data-next={index === 0 || undefined}>
        <span className="ob-track-gap"><span className="sr-only">{t("距上一项")} </span>{t("{n} 天", { n: gap })}</span>
        <span className="ob-track-mark" aria-hidden="true" />
        <p className="ob-track-head">
          <time dateTime={milestone.date}>{monthDay(milestone.date)}</time>
          <strong lang="zh-CN"><Inlines nodes={milestone.title} refs={refs} /></strong>
          {/* 只有下一个节点放大倒计时：后面几个看段上的间隔就够了。 */}
          {index === 0 && <b className="ob-track-count">{days === 0 ? t("今天") : aroundNumber(t, "还有 {n} 天", days)}</b>}
        </p>
        {milestone.note.length > 0 && <p className="ob-track-note" lang="zh-CN" title={plain(milestone.note)}><Inlines nodes={milestone.note} refs={refs} /></p>}
      </li>)}
    </ol>
  </section>;
}

function ProgressNote({ progress, t }: { progress: OnboardingProgress; t: Translate }) {
  const [cleared, setCleared] = useState(false);
  const empty = Object.keys(progress.data.chapters).length === 0 && !progress.data.last;
  return <div className="ob-home-progress">
    <p><b>{t("本机阅读记录")}</b>：{t("阅读状态只记在这台电脑的浏览器里：○ 没打开过，◐ 读到一半，● 读完。换台电脑从头记，不写回笔记。")}</p>
    {!progress.persistent && <p role="status">{t("这台电脑存不下阅读记录，关掉页面后不保留。")}</p>}
    <p>
      <button type="button" disabled={empty} onClick={() => { progress.clear(); setCleared(true); }}>{t("清除本机阅读记录")}</button>
      {/* 清完按钮变灰，旁边说一句，免得以为没点上。朗读区先放着，内容变了才会被念出来。 */}
      <span className="ob-home-cleared" aria-live="polite">{cleared && empty ? t("已清除。") : ""}</span>
    </p>
  </div>;
}
