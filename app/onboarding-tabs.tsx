"use client";

import type { ReactNode } from "react";
import type { OnboardingLocation } from "@/lib/onboarding-location";
import { extendCopy, type CopyTable, type Translate } from "./onboarding-copy";

/*
 * 入职准备的吸顶标签栏：取代原来左栏的 19 册长目录。一行放下「去哪一类内容」，分册目录交给主题页和阅读器左栏。
 * 标签切换不算前进（外壳用 replaceState），所以这里是按钮，不是改 hash 的链接。
 */

const TABS_JA: CopyTable = {
  "待问": "質問",
  "还没问": "未確認",
  "原笔记": "元のノート",
};

/** 一个标签相对当前位置的状态：就是这一页、在它的下面（分册所在的组），或无关。 */
export type OnboardingTabState = "page" | "ancestor" | null;

/** 标签与位置的对应。组标签在打开本组某一册时算「在它下面」，下划线淡一档。 */
export function onboardingTabState(tab: OnboardingLocation, location: OnboardingLocation, chapterGroup: string | null): OnboardingTabState {
  if (tab.kind === "group") {
    if (location.kind === "group") return location.group === tab.group ? "page" : null;
    return location.kind === "chapter" && chapterGroup === tab.group ? "ancestor" : null;
  }
  return tab.kind === location.kind ? "page" : null;
}

export type OnboardingTabsProps = {
  /** 组名，按分册目录里首次出现的顺序。 */
  groups: readonly string[];
  location: OnboardingLocation;
  /** 当前分册所在的组；不在分册里时为 null。 */
  chapterGroup: string | null;
  /** 还没问的条数。 */
  openAsks: number;
  open: (location: OnboardingLocation) => void;
  onOpenNote: () => void;
  /** 没有案件链接时不给，标签栏就不显示「案件记录」。 */
  onOpenCase?: () => void;
  t: Translate;
};

export default function OnboardingTabs({ groups, location, chapterGroup, openAsks, open, onOpenNote, onOpenCase, t: base }: OnboardingTabsProps) {
  const t = extendCopy(base, TABS_JA);
  const tab = (target: OnboardingLocation, label: string, aside?: ReactNode, lang?: string) => {
    const state = onboardingTabState(target, location, chapterGroup);
    return <li key={target.kind === "group" ? `group/${target.group}` : target.kind}>
      <button type="button" className="onboarding-tab" aria-current={state === "page" ? "page" : state === "ancestor" ? "true" : undefined}
        data-state={state ?? undefined} onClick={() => open(target)}>
        <span lang={lang}>{label}</span>{aside}
      </button>
    </li>;
  };
  return <nav className="onboarding-tabs" aria-label={t("入职准备")}>
    <ul className="onboarding-tabs-main">
      {tab({ kind: "home" }, t("总览"))}
      {/* 组名来自笔记的分册目录，是中文原文，不过翻译表。 */}
      {groups.map((group) => tab({ kind: "group", group }, group, undefined, "zh-CN"))}
    </ul>
    <ul className="onboarding-tabs-tools">
      {tab({ kind: "asks" }, t("待问"), openAsks > 0
        ? <small className="onboarding-tab-count"><span className="sr-only">{t("还没问")} </span>{openAsks}</small> : undefined)}
      {tab({ kind: "sheet" }, t("一页纸"))}
    </ul>
    {/* 资料与口径、原笔记、案件记录不常用：放最右、淡色小字，不和主题抢位置。 */}
    <ul className="onboarding-tabs-aside">
      {tab({ kind: "sources" }, t("资料与口径"))}
      <li><button type="button" className="onboarding-tab-out" onClick={onOpenNote}>{t("原笔记")}<span aria-hidden="true">↗</span></button></li>
      {onOpenCase && <li><button type="button" className="onboarding-tab-out" onClick={onOpenCase}>{t("案件记录")}<span aria-hidden="true">↗</span></button></li>}
    </ul>
  </nav>;
}
