import { menuLabel } from "@/lib/ui-menu-labels";
import type { UiLocale } from "@/lib/ui-locale";

/*
 * 入职准备各页共用的文言。中文写在代码里就是正本，这里只放日文对照。
 * 各页面组件另带自己的日文表（makeCopy / extendCopy）：几个页面同时在改时，不必都去挤这一份文件。
 */

export type CopyValues = Readonly<Record<string, string | number>>;
export type CopyTable = Readonly<Record<string, string>>;
/**
 * locale、table 只在 makeCopy 造出来的函数上有：extendCopy 靠它们再叠一层日文表。
 * 测试或别处传进来的普通函数也能用，只是叠不上日文。
 */
export type Translate = ((label: string, values?: CopyValues) => string) & { readonly locale?: UiLocale; readonly table?: CopyTable };

export const ONBOARDING_COPY_JA: CopyTable = {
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

  // 分册读取（主题页、阅读器共用）
  "读取失败": "読み込み失敗", "正在读取…": "読み込み中…",
  // 本机阅读记录：只说读到哪，不说「掌握」「完成率」
  "未读": "未読", "读到 {k}/{n} 节": "{k}/{n} 節まで", "读完": "読了",
  "本机阅读记录": "この端末の閲読記録", "清除本机阅读记录": "この端末の閲読記録を消去",
  "这台电脑存不下阅读记录，关掉页面后不保留。": "この端末に閲読記録を保存できないため、ページを閉じると残りません。",
  // 可视化外框
  "图": "図", "表": "表", "图和原表": "図と元の表", "含推断": "推測を含む",
  "这张图读不出：{reason}": "この図は読み取れません：{reason}",
  "这种图还没有画法": "この種類の図はまだ描けません", "未实现": "未実装",
  "图里的数和笔记对不上": "図の数とノートの記載が一致しません",
  "其他": "その他",
};

const EMPTY_TABLE: CopyTable = Object.freeze({});

const lookup = (table: CopyTable, label: string) => Object.hasOwn(table, label) ? table[label] : undefined;

/** 菜单文言表是普通对象：「constructor」这类原型上的名字会查出函数，这里只认字符串。笔记里的原因、标题也会过 t。 */
function menuText(label: string) {
  const text: unknown = menuLabel(label, "ja");
  return typeof text === "string" ? text : label;
}

/** 「{n}」这类占位换成值；没给值的占位原样留着，漏传一眼就看得出来。 */
function fill(text: string, values: CopyValues) {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => Object.hasOwn(values, name) ? String(values[name]) : match);
}

// 同一语言、同一张表返回同一个函数：t 常被放进 useCallback、useMemo 的依赖里，每次都新造会让它们白算。
const made = new WeakMap<CopyTable, Map<UiLocale, Translate>>();
const merged = new WeakMap<CopyTable, WeakMap<CopyTable, CopyTable>>();

/**
 * 造一个翻译函数。日文先查 extraJa（组件自己的表），再查本文件的共用表，最后查菜单文言；都没有就显示中文原文。
 * extraJa 请写成模块级常量：按对象认缓存，每次渲染新写一个对象会每次都新造函数。
 */
export function makeCopy(locale: UiLocale, extraJa: CopyTable = EMPTY_TABLE): Translate {
  let byLocale = made.get(extraJa);
  if (!byLocale) made.set(extraJa, byLocale = new Map());
  const cached = byLocale.get(locale);
  if (cached) return cached;
  const translate = (label: string, values: CopyValues = {}) => fill(locale === "ja"
    ? lookup(extraJa, label) ?? lookup(ONBOARDING_COPY_JA, label) ?? menuText(label)
    : label, values);
  const result: Translate = Object.assign(translate, { locale, table: extraJa });
  byLocale.set(locale, result);
  return result;
}

/** 入职一级页和面试作战里的指路卡共用这一份文言。 */
export function onboardingCopy(locale: UiLocale): Translate {
  return makeCopy(locale);
}

/**
 * 在外壳传下来的 t 上叠一张组件自己的日文表：页面组件只拿到 t，拿不到 locale。
 * 不是 makeCopy 造的 t（例如测试里的 (label) => label）认不出语言，原样返回。
 */
export function extendCopy(t: Translate, extraJa: CopyTable): Translate {
  if (!t.locale) return t;
  const base = t.table ?? EMPTY_TABLE;
  if (base === EMPTY_TABLE) return makeCopy(t.locale, extraJa);
  let byExtra = merged.get(base);
  if (!byExtra) merged.set(base, byExtra = new WeakMap());
  let table = byExtra.get(extraJa);
  if (!table) byExtra.set(extraJa, table = { ...base, ...extraJa });
  return makeCopy(t.locale, table);
}
