import type { ReactNode } from "react";
import type { OnboardingChapter } from "@/lib/interview-prep-onboarding";
import type { OnboardingLocation } from "@/lib/onboarding-location";
import type { VizSource } from "@/lib/onboarding-viz-spec";
import type { Translate } from "../onboarding-copy";

/*
 * 各图组件共用的类型和小零件。单独成一个文件：VizBlock 要引用各图组件，各图组件又要用这些零件，
 * 放在 index 里会互相引用。
 */

/** inline：正文原位；cover：封面紧凑版；hub：主题页。 */
export type VizMode = "inline" | "cover" | "hub";

/** 页面给图的环境：一个页面建一份（见 vizRenderContext），页面里所有图共用。 */
export type VizRenderContext = {
  /** 日本时间的今天，YYYY-MM-DD。 */
  today: string;
  /** 主笔记「时间节点」，标题已是纯文字。 */
  milestones: readonly { date: string; title: string }[];
  /** 全部分册，按目录顺序：图里的分册 chip 用短名和编号。 */
  chapters: readonly OnboardingChapter[];
  /** 换到入职页的另一个位置（外壳负责写地址、滚动和焦点）。 */
  open: (location: OnboardingLocation) => void;
  t: Translate;
};

/** 主题页上本组某一册的全部可视化来源（词库检索要把几册的词表合起来）。 */
export type VizChapterSources = { chapterId: string; content: string; sources: readonly VizSource[] };

/** 图组件拿到的环境：页面环境加上这张图自己的来源和几个现成的跳转。 */
export type VizViewContext = VizRenderContext & {
  chapterId: string;
  /** 来源所在的分册；目录里没有时为 null。 */
  chapter: OnboardingChapter | null;
  source: VizSource;
  /** 主题页给的本组各册来源；别处为空数组。 */
  group: readonly VizChapterSources[];
  chapterOf: (id: string) => OnboardingChapter | null;
  /** 打开某一册：section 为空是封面，否则是小节键或标题（阅读器负责找到所在的页）。 */
  openChapter: (id: string, section?: string | null) => void;
  /** 翻到本册某一行（表头行或数据行，readingDocumentLines 的行号）所在的页。 */
  openLine: (line: number) => void;
};

export type VizViewProps<M> = { model: M; mode: VizMode; ctx: VizViewContext };

/**
 * 一种图的画法。VizBlock 直接调用它（不是当作 <Element> 挂上去），所以：
 * - 返回 null 表示「这一份画不出来」，VizBlock 退回原表并说明；
 * - 它总在同一个位置被调用（外框按图种加了 key），可以用 hook，但有状态的部分最好放进它返回的子组件里。
 */
export type VizView<M> = (props: VizViewProps<M>) => ReactNode;

/**
 * 分类色的槽位：按首次出现的顺序给 1..6，第 7 类起一律「other」（灰）。
 * 不循环取色：第 7 类和第 1 类同色，读者会以为它们是一类。
 */
export function vizCat(index: number): string {
  return index >= 0 && index < 6 ? String(index + 1) : "other";
}

export type VizLegendItem = {
  key: string;
  label: ReactNode;
  /** 分类色槽位（vizCat 的返回值）；不给时不画色块。 */
  cat?: string;
  /** 图例里写出条数：颜色之外读者还要知道每类有多少。 */
  count?: number;
  /** 给了 onToggle 就是可以开关的按钮；pressed 是当前是否显示这一类。 */
  pressed?: boolean;
  onToggle?: () => void;
  /** 悬停看的补充说明。 */
  hint?: string;
};

/** 图例：色块 + 名称 + 条数。能开关的类别做成 aria-pressed 按钮，关掉的类别划线、色块变空心。 */
export function VizLegend({ items, label }: { items: readonly VizLegendItem[]; label: string }) {
  if (!items.length) return null;
  return <ul className="ob-viz-legend" aria-label={label}>
    {items.map((item) => {
      const body = <>
        <span className="ob-viz-key-name">{item.label}</span>
        {item.count !== undefined && <b>{item.count}</b>}
      </>;
      return <li key={item.key}>
        {item.onToggle
          ? <button type="button" className="ob-viz-key" data-cat={item.cat} aria-pressed={item.pressed ?? true} title={item.hint} onClick={item.onToggle}>{body}</button>
          : <span className="ob-viz-key" data-cat={item.cat} title={item.hint}>{body}</span>}
      </li>;
    })}
  </ul>;
}

/**
 * 悬停／聚焦时的说明框，放在 .ob-viz-body 里按图内坐标定位。
 * 说明框只补充：里面的内容在原表里都看得到（图｜表切换），所以它不进读屏的朗读顺序。
 */
export function VizTip({ x, y, children, align = "center" }: { x: number; y: number; children: ReactNode; align?: "start" | "center" | "end" }) {
  return <div className="ob-viz-tip" data-align={align} style={{ left: x, top: y }} aria-hidden="true">{children}</div>;
}
