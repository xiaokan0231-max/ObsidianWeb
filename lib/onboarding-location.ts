/*
 * 入职准备页的「在哪」：地址里只有一个 onboarding 值。
 *
 * 不另加 part、section 之类的键：换稿、定位换稿、外壳从面试准备转发这三处都要一起清它，
 * 漏一处就会把上一册的节带到别的册。一个值表示一个位置，现有的清理逻辑不用动。
 * 小节用节名不用序号：笔记插入新节时序号书签会整体错位，节名改了只会落回封面并提示。
 */

export type OnboardingLocation =
  | { kind: "home" }
  | { kind: "asks" }
  | { kind: "sheet" }
  | { kind: "sources" }
  | { kind: "group"; group: string }
  /** section 是小节键（H2 纯文本，重名的带「（2）」）；null 是封面。 */
  | { kind: "chapter"; id: string; section: string | null };

const PLAIN_PAGES = ["asks", "sheet", "sources"] as const;
const GROUP_PREFIX = "group/";

export type OnboardingLocationParse = {
  location: OnboardingLocation;
  /** 认不出的原值。页面回总览；外壳可以据此把地址清掉，免得刷新后又落空一次。 */
  unknown?: string;
};

/**
 * 地址值 → 位置。分册 id 来自双链文件名，本身不含「/」，所以按第一个「/」切；节名里带「/」也不受影响。
 * 组名和分册 id 都要在目录里：分册改名、分组调整后旧书签回总览，而不是一张空白页。
 */
export function parseOnboardingLocation(raw: string | null | undefined, known: { chapterIds: readonly string[]; groups: readonly string[] }): OnboardingLocationParse {
  const value = (raw ?? "").trim();
  if (!value || value === "home") return { location: { kind: "home" } };
  const plain = PLAIN_PAGES.find((page) => page === value);
  if (plain) return { location: { kind: plain } };
  if (value.startsWith(GROUP_PREFIX)) {
    const group = value.slice(GROUP_PREFIX.length).trim();
    return known.groups.includes(group) ? { location: { kind: "group", group } } : { location: { kind: "home" }, unknown: value };
  }
  const cut = value.indexOf("/");
  const id = (cut < 0 ? value : value.slice(0, cut)).trim();
  if (!known.chapterIds.includes(id)) return { location: { kind: "home" }, unknown: value };
  const section = cut < 0 ? "" : value.slice(cut + 1).trim();
  return { location: { kind: "chapter", id, section: section || null } };
}

/** 位置 → 地址值。总览写成空串、封面不带后缀：旧书签和新链接指向同一个值，外壳的「是否变了」比较才不会误判。 */
export function formatOnboardingLocation(location: OnboardingLocation): string {
  switch (location.kind) {
    case "home": return "";
    case "group": return `${GROUP_PREFIX}${location.group}`;
    case "chapter": return location.section ? `${location.id}/${location.section}` : location.id;
    default: return location.kind;
  }
}

export function sameOnboardingLocation(left: OnboardingLocation, right: OnboardingLocation) {
  return formatOnboardingLocation(left) === formatOnboardingLocation(right);
}
