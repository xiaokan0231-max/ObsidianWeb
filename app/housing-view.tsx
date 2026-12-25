"use client";

import "./styles/housing.css";
import "./styles/housing-card.css";
import { lazy, memo, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  HOUSING_PATH, readRentals, priceRental, filterRentals, compareRentals, recommendedOrder, guestOptions, defaultFilters, scoreLimits,
  type Rental, type RentalCatalog, type RentalDefaults, type RentalFilter, type RentalSort, type SortKey,
} from "../lib/housing";
import { useHousingFavorites } from "./use-housing-favorites";
import { applicationCodec, rentalApplication } from "../lib/housing-application";
import { ApplicationEditor, ApplicationFilter, ApplicationMark } from "./housing-application";
import { useUrlState } from "./use-url-state";
import { readNoteDetail } from "./note-detail-resource";
import { ReadModelFetchError } from "./read-model-resource";
import { useUiLocale } from "./ui-locale";
import { allColumns, dayName, details, fieldFormat, fieldLabel, fieldWidth, formatRental, guestLabel, groupLabels, isSortKey, placeName, scoreNames, sections, yen, type RentalView } from "./housing-fields";
import { Assumptions, RentalComparison, RentalDialog, SourceLink } from "./housing-dialog";
import { Doll, RentalCard, RentalCover, RentalGallery, SurveyMark, WalkButton } from "./housing-card";
import { Legend } from "./housing-figures";
import { DoorIcon, RentalIcon } from "./housing-icons";
import { RouteLink, scoreGrade } from "./housing-score";

// three 很大，点了「进屋走走」才下载。
const HousingSpace = lazy(() => import("./housing-space"));

type Reading = { catalog: RentalCatalog; content: string };
// 房源增减后列表要重新搭，筛选和滚动位置都会回到开头。
const boardKey = (catalog: RentalCatalog) => JSON.stringify([catalog.asOf, ...catalog.listings.map(row => row.url)]);

export default function HousingView({ revision }: { revision: number }) {
  const ja = useUiLocale().locale === "ja";
  const [attempt, setAttempt] = useState(0);
  const [catalog, setCatalog] = useState<RentalCatalog>();
  const [failure, setFailure] = useState<"missing" | "bad" | "offline">();
  // 后台发现房源有增减时先留着，等本人点了再换，正在看的列表不会突然跳回顶部。
  const [waiting, setWaiting] = useState<Reading>();
  const shown = useRef<Reading | undefined>(undefined);
  const show = useCallback((next: Reading) => {
    shown.current = next;
    setCatalog(next.catalog);
    setWaiting(undefined);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    readNoteDetail(HOUSING_PATH, undefined, controller.signal).then(({ note }) => {
      if (controller.signal.aborted) return;
      try {
        // 重读到同样的内容就不换数据，否则每张卡片都要跟着重画。
        if (note.content === shown.current?.content) setWaiting(undefined);
        else show({ catalog: readRentals(note.content, { includeArchive: true }), content: note.content });
        setFailure(undefined);
      } catch { setFailure("bad"); }
    }, error => {
      if (!controller.signal.aborted) setFailure(error instanceof ReadModelFetchError && error.status === 404 ? "missing" : "offline");
    });
    return () => controller.abort();
  }, [revision, attempt, show]);
  // 调查、补图在别处写回笔记后，页面自己跟上，不用再按 R。切回窗口时看一次，开着时每半分钟看一次。
  useEffect(() => {
    let controller: AbortController | undefined;
    const check = () => {
      if (document.hidden) return;
      controller?.abort();
      const { signal } = controller = new AbortController();
      readNoteDetail(HOUSING_PATH, undefined, signal).then(({ note }) => {
        if (signal.aborted) return;
        const current = shown.current;
        if (note.content === current?.content) { setWaiting(undefined); setFailure(undefined); return; }
        const next = { catalog: readRentals(note.content, { includeArchive: true }), content: note.content };
        setFailure(undefined);
        if (current && boardKey(next.catalog) !== boardKey(current.catalog)) setWaiting(old => old?.content === next.content ? old : next);
        // 开着详情、相册或漫游时先不动，关掉后下一次核对再换。
        else if (!current || !document.querySelector("dialog[open]")) show(next);
      // 笔记正写到一半或暂时读不到都不打扰，留给下一次核对和手动重读。
      }).catch(() => {});
    };
    const timer = window.setInterval(check, 30_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [show]);
  return <>
    {failure && <div className="rent-status" role="alert">
      {failure === "missing" ? (ja ? "この環境には非公開の物件リストがありません。" : "当前环境没有私人找房笔记，请在本机工作室查看。")
        : failure === "bad" ? (ja ? "物件の項目やリンクを確認してください。" : "房源字段或链接格式有误，请检查找房笔记。")
          : ja ? "Obsidian に接続できません。" : "暂时读不到房源，请检查 Obsidian 连接。"}
      {catalog && (ja ? "前回の内容を表示中です。" : "正在显示上次读取的内容。")}
      <button onClick={() => setAttempt(n => n + 1)}>{ja ? "再読み込み" : "重新读取"}</button>
    </div>}
    {catalog ? <RentalBoard key={boardKey(catalog)} catalog={catalog} onFresh={waiting && (() => show(waiting))} /> :
      !failure && <p className="rent-status" role="status">{ja ? "物件を読み込んでいます…" : "正在读取房源…"}</p>}
  </>;
}

const storageKey = "echo:housing:v1";
type Preferences = { selected: string[]; settings: RentalDefaults; quotes: Record<string, number>; layout: "cards" | "table" };
function preferences(catalog: RentalCatalog): Preferences {
  const blank: Preferences = { selected: [], settings: catalog.defaults, quotes: {}, layout: "cards" };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (!saved) return blank;
    const urls = new Set([...catalog.listings, ...(catalog.archive ?? [])].map(r => r.url));
    const known = (list: string[]) => [...new Set(list.filter(url => urls.has(url)))];
    const quotes: Record<string, number> = {};
    for (const url of urls) {
      const value = saved.quotes?.[url];
      if (Number.isSafeInteger(value) && value >= 0) quotes[url] = value;
    }
    const settings = { ...catalog.defaults };
    for (const key of Object.keys(settings) as (keyof RentalDefaults)[]) {
      const value = saved.settings?.[key];
      if (Number.isFinite(value) && value >= (key === "budget" ? 1 : 0)) settings[key] = value;
    }
    return { selected: known(saved.selected).slice(0, 6), settings, quotes, layout: saved.layout === "table" ? "table" : "cards" };
  } catch { return blank; }
}

const toggle = (list: string[], url: string) => list.includes(url) ? list.filter(id => id !== url) : [...list, url];
type BoardSort = RentalSort | { key: "recommended"; descending: true };
const recommended: BoardSort = { key: "recommended", descending: true };
const cardSorts: SortKey[] = ["found", "updated", "score", "office", "work", "friend", "longest", "fixed", "upfront", "area"];
const largestFirst = (key: SortKey) => key === "score" || key === "area" || key === "year" || key === "found" || key === "updated";
// 等调研或漫游完成后刷新，保留刚选的排序和表头方向。普通入口依然默认推荐。
const sortCodec = {
  parse(raw: string): BoardSort | null {
    const key = raw.replace(/\.reverse$/, "");
    return isSortKey(key) ? { key, descending: largestFirst(key) !== (key !== raw) } : null;
  },
  serialize(sort: BoardSort) {
    return sort.key === "recommended" || sort.descending === largestFirst(sort.key) ? sort.key : sort.key + ".reverse";
  },
};
const views: RentalView[] = ["overview", ...details, "all"];
// 综合页在展开侧栏后也能看到最后的取舍。明细表保留完整列宽。
const compactWidths: Partial<Record<SortKey, number>> = {
  name: 215, score: 72, fixed: 94, monthly: 94, area: 81, office: 94, work: 91, friend: 94, priority: 96, merit: 140,
};

type CardActions = {
  star: (url: string) => void; pick: (url: string) => void; detail: (url: string) => void; edit: (row: Rental) => void;
  photo: (row: Rental, start: number) => void; walk: (row: Rental) => void;
};
type CardProps = Parameters<typeof RentalCard>[0];
/** 八十多张卡片一起重画要卡一下。开关详情、打字搜索、换排序时，内容没变的卡片原样留着。 */
const BoardCard = memo(function BoardCard({ row, locked, actions, ...card }: Pick<CardProps,
  "row" | "catalog" | "budget" | "starred" | "checked" | "full" | "fresh" | "showUpdate"> & { locked: boolean; actions: CardActions }) {
  return <RentalCard row={row} {...card} application={<ApplicationMark row={row} disabled={locked} onOpen={actions.edit} />}
    onStar={locked ? undefined : () => actions.star(row.url)} onCheck={() => actions.pick(row.url)}
    onDetail={() => actions.detail(row.url)} onPhoto={actions.photo} onWalk={actions.walk} />;
});

export function RentalBoard({ catalog, onFresh }: { catalog: RentalCatalog; onFresh?: () => void }) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const [prefs, setPrefs] = useState(() => preferences(catalog));
  const [unsaved, setUnsaved] = useState(false);
  const { settings, quotes, selected, layout } = prefs;
  const { urls, applications, recordApplication, toggleStar, saving, readFailed, writeFailed, retry } = useHousingFavorites();
  const [editing, setEditing] = useState<Rental>();
  const available = new Set(catalog.listings.map(row => row.url));
  const stars = [...new Set(urls)];
  const starCount = stars.filter(url => available.has(url)).length;
  const starDisabled = !urls || saving || readFailed;
  const mark = (row: Rental) => <ApplicationMark row={row} disabled={starDisabled} onOpen={setEditing} />;
  const [application, setApplication] = useUrlState("rentApplication", defaultFilters.application, applicationCodec);
  const [criteria, setFilters] = useState(() => {
    const found = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("rentFound");
    return found && catalog.listings.some(row => row.found === found) ? { ...defaultFilters, found } : defaultFilters;
  });
  const filters = { ...criteria, application };
  const [sort, setSort] = useUrlState<BoardSort>("rentSort", recommended, sortCodec);
  const [view, setView] = useState<RentalView>("overview");
  const [dialog, setDialog] = useState<"settings" | "compare" | string | null>(null);
  const [gallery, setGallery] = useState<{ row: Rental; start: number }>();
  const [walking, setWalking] = useState<string>();
  const scroll = useRef<HTMLDivElement>(null);

  function save(change: Partial<Preferences>) {
    const next = { ...prefs, ...change };
    setPrefs(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); setUnsaved(false); } catch { setUnsaved(true); }
  }
  function apply(patch: Partial<RentalFilter>) {
    if (patch.application) setApplication(patch.application);
    setFilters(f => ({ ...f, ...patch }));
    scroll.current?.scrollTo({ top: 0 });
  }
  function order(key: SortKey) {
    setSort({ key, descending: sort.key === key ? !sort.descending : largestFirst(key) });
    scroll.current?.scrollTo({ top: 0 });
  }
  const priced = useMemo(() => [...catalog.listings, ...(catalog.archive ?? [])]
    .map(row => priceRental(row, settings, quotes[row.url])), [catalog, settings, quotes]);
  const rows = useMemo(() => priced.map((row, i) => ({
    ...row, application: rentalApplication(row, applications ?? {}, i >= catalog.listings.length),
  })), [catalog, priced, applications]);
  const candidates = rows.slice(0, catalog.listings.length);
  const filtered = filterRentals(rows, filters, settings.budget, stars).sort(sort.key === "recommended" ? recommendedOrder(stars) : (a, b) => compareRentals(a, b, sort));
  const focusRows = (dialog === "compare" ? selected : [dialog]).flatMap(url => rows.filter(r => r.url === url));
  const visibleColumns: SortKey[] = view === "all" ? allColumns : sections[view];
  const columns: SortKey[] = sort.key === "updated" && !visibleColumns.includes("updated") ? ["updated", ...visibleColumns] : visibleColumns;
  const width = (key: SortKey) => view === "overview" && !ja ? compactWidths[key] ?? fieldWidth(key) : fieldWidth(key);
  const tabs: [RentalFilter["group"], string, number][] = [
    ["all", ja ? "全件" : "全部", candidates.length],
    ["candidate", ja ? "候補" : "候选", candidates.filter(r => r.status === "candidate").length],
    ["hold", ja ? "保留" : "暂缓", candidates.filter(r => r.status === "hold").length],
    ["favorite", ja ? "お気に入り" : "收藏", starCount],
  ];
  // 图标和卡片上的是同一套，这排顺便当图例。
  const checks = [
    ["foreign", "passport", ja ? "外国籍可" : "收外籍"],
    ["separate", "tub", ja ? "バス・トイレ別" : "浴厕分离"],
    ["free", "wifi", ja ? "ネット無料" : "免网费"],
    ["noKey", "money", ja ? "礼金なし" : "免礼金"],
  ] as const;
  const walkable = (application.length ? filtered : candidates).filter(row => row.space).sort((a, b) => b.score - a.score);
  const walkRow = rows.find(row => row.space && row.url === walking && (!row.application.archived || filtered.includes(row)));
  const walk = (row: Rental) => setWalking(row.url);
  const openPhoto = (row: Rental, start: number) => setGallery({ row, start });
  // 卡片拿到的是一组不换的函数，点下去时再取当时的收藏和勾选。
  const doing: CardActions = { star: url => void toggleStar(url), pick: url => save({ selected: toggle(selected, url) }), detail: setDialog, edit: setEditing, photo: openPhoto, walk };
  const latest = useRef(doing);
  useEffect(() => { latest.current = doing; });
  const actions = useMemo<CardActions>(() => ({
    star: url => latest.current.star(url), pick: url => latest.current.pick(url), detail: url => latest.current.detail(url),
    edit: row => latest.current.edit(row), photo: (row, start) => latest.current.photo(row, start), walk: row => latest.current.walk(row),
  }), []);
  // 保存的一瞬间只让收藏和申请按钮变淡，不为此把每张卡片重画一遍。
  const cardLocked = !urls || readFailed;
  // 清掉搜索词或放宽筛选时要一口气添回几十张卡片。数字先变，卡片随后跟上，打字不被卡住。
  const cardOrder = useDeferredValue(filtered.map(row => row.url).join("\n"));
  const rowAt = new Map(rows.map(row => [row.url, row]));
  const cards = cardOrder ? cardOrder.split("\n").flatMap(url => rowAt.get(url) ?? []) : [];
  function label(key: SortKey) {
    if (key !== "office" && key !== "work" && key !== "friend") return fieldLabel(key, locale);
    return ja ? placeName(key, catalog, locale) + "まで" : "到" + placeName(key, catalog, locale);
  }
  const updateHint = ja ? "物件情報・調査・写真・3D・申込記録の最終更新日時（日本時間）" : "按房源资料、深查、照片、3D 和申请记录的最后更新时间排序（日本时间）";
  function sortName(key: SortKey) {
    if (key === "found") return ja ? "新しく見つけた順" : "最新找到";
    if (key === "updated") return ja ? "更新が新しい順" : "最近更新";
    if (key === "longest") return ja ? "3か所すべてに近い" : "三处都近";
    if (key === "score") return ja ? "おすすめ度が高い" : "推荐分最高";
    if (key === "fixed") return ja ? "月額が安い" : "月费最低";
    if (key === "upfront") return ja ? "初期費用が安い" : "签约最省";
    if (key === "area") return ja ? "面積が広い" : "面积最大";
    if (key === "office" || key === "work" || key === "friend") return (ja ? "" : "离") + placeName(key, catalog, locale) + (ja ? "に近い" : "最近");
    return fieldLabel(key, locale);
  }
  const days = [...new Set((application.length ? rows : candidates).flatMap(row => row.found ?? []))].sort().reverse();
  const places = (["office", "work", "friend"] as const).filter(key => key !== "office" || catalog.officeLabel);
  const limits = [10, 15, 20, 25, 30, 35, 40, 45];
  const surveyed = candidates.filter(row => row.survey).length;
  const narrowed = Boolean(application.length || filters.query.trim() || filters.cap !== "off" || filters.found || filters.survey || filters.guestSleep || filters.space || places.some(key => filters[key]) || checks.some(([key]) => filters[key]));
  function reset() {
    setApplication([]);
    setFilters(defaultFilters);
    scroll.current?.scrollTo({ top: 0, left: 0 });
  }
  function heading(key: SortKey) {
    const current = sort.key === key;
    const text = label(key);
    const time = key === "work" || key === "friend" || key === "office";
    return <th key={key} scope="col" data-field={key} data-format={fieldFormat(key)}
      aria-sort={current ? sort.descending ? "descending" : "ascending" : "none"}>
      <button onClick={() => order(key)} aria-label={text}
        title={time ? (ja ? "最長時間、最短時間の順に比較" : "按时间上限排序，相同时比较下限") : text}>
        {text}<svg aria-hidden="true" viewBox="0 0 10 16" width="10" height="16">
          <path d="M1 6 5 1l4 5Z" opacity={!current || sort.descending ? 0.32 : 1} />
          <path d="M1 10 5 15l4-5Z" opacity={!current || !sort.descending ? 0.32 : 1} />
        </svg>
      </button>
    </th>;
  }
  function value(row: Rental, field: SortKey) {
    const cell = formatRental(row, field, locale);
    if (field === "url") return <a className="rent-url" href={row.url} target="_blank" rel="noopener noreferrer">{row.url}</a>;
    if (field === "score") return <strong className="rent-score" data-grade={scoreGrade(row.score)}>{cell}</strong>;
    if (field === "priority") return <span className="rent-priority" data-status={row.status} data-over={row.fixed > settings.budget} data-state={row.application?.status}>{cell}</span>;
    if (field === "work" || field === "friend" || field === "office") {
      const trip = row[field];
      return trip ? <div className="rent-trip" data-near={trip.min <= 20}><RouteLink row={row} place={field} catalog={catalog} name={placeName(field, catalog, locale)}>
        {trip.min}–{trip.max} <small>分</small><span>{trip.mode}</span>
      </RouteLink></div> : cell;
    }
    if (field === "fixed" || field === "monthly") return <strong data-over={row[field] > settings.budget}>{cell}</strong>;
    return cell;
  }

  return <section className="rent-board">
    <h1 className="sr-only">{ja ? "部屋探し" : "找房"}</h1>
    {(readFailed || writeFailed) && <p role="alert">
      {readFailed ? (ja ? "お気に入りと申込記録を読み込めません。" : "暂时无法从 Obsidian 同步收藏和申请记录。")
        : (ja ? "保存を確認できません。再読込してご確認ください。" : "未能确认保存，请重新读取后核对收藏和申请记录。")}
      <button onClick={retry}>{ja ? "再読込" : "重新读取"}</button>
    </p>}
    {unsaved && <p role="alert">{ja ? "変更はこのページでのみ有効です。" : "浏览器存储不可用，修改只在本页生效。"}</p>}
    {/* 顶部只有两行：范围、搜索与显示方式一行，筛选一行。房源从这里往下占满。 */}
    <div className="rent-bar">
      {/* 能走进去看是这一页最特别的地方，搭过的又只有几套，所以放在最前面，做成最亮的一个按钮。 */}
      {walkable.length > 0 && <button className="rent-walk-all" aria-pressed={filters.space} onClick={() => apply({space: !filters.space})}
        title={filters.space ? ja ? "すべての物件に戻る" : "回到全部房源" : ja ? "間取り図と写真から部屋を再現した物件だけを表示" : "照户型图和照片搭过房间、可以走进去看的"}>
        <i className="rent-glint" /><DoorIcon size={28} />{ja ? "室内を歩く" : "进屋走走"}<b>{filters.space ? "×" : walkable.length}</b><Doll key={walkable[0].rank} rank={walkable[0].rank} />
      </button>}
      <div className="rent-tabs" role="group" aria-label={ja ? "対象" : "房源范围"}>
        {tabs.map(([key, text, count]) => <button key={key} aria-pressed={filters.group === key} onClick={() => filters.group === key ? reset() : apply({group:key})}>
          {text} <span>{count}</span>
        </button>)}
      </div>
      <ApplicationFilter selected={filters.application} onChange={application => apply({ application })} total={filtered.length}
        count={key => filterRentals(rows, { ...filters, application: [key] }, settings.budget, stars).length} />
      {onFresh && <button className="rent-primary rent-fresh" onClick={onFresh}
        title={ja ? "物件の追加・削除があります。押すと一覧を更新します" : "找房笔记里的房源有增减，点这里换成最新的列表"}>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 3.5v5h-5"/><path d="M17 12.5a7.5 7.5 0 1 1-1.8-7.8L19 8.5"/>
        </svg>{ja ? "更新あり" : "有更新"}</button>}
      <label className="rent-search">
        <svg viewBox="0 0 20 20" aria-hidden="true" width="15" height="15" stroke="currentColor" fill="none" strokeWidth="1.7">
          <circle cx="8" cy="8" r="5.6"/><path d="m12 12 5.5 5.5"/>
        </svg>
        <input type="search" placeholder={ja ? "物件名、駅、長所・短所、3D" : "搜房名、车站、优缺点、3D"} aria-label={ja ? "物件検索" : "搜索房源"}
          title={ja ? "スペース区切りで複数語、#43 で番号検索" : "可以用空格隔开几个词一起搜，#43 按编号找"}
          value={filters.query} onChange={e => apply({query:e.target.value})}/>
      </label>
      <div className="rent-segment" role="group" aria-label={ja ? "表示形式" : "显示方式"}>
        {(["cards", "table"] as const).map(mode => <button key={mode} aria-pressed={layout === mode} onClick={() => {
          save({ layout: mode });
          scroll.current?.scrollTo({ top: 0, left: 0 });
        }}>{mode === "cards" ? ja ? "カード" : "卡片" : ja ? "表" : "表格"}</button>)}
      </div>
      {/* 表格点表头就能排序，这个位置改放列的分组。 */}
      {layout === "table" ? <div className="rent-segment" role="group" aria-label={ja ? "表示項目" : "对比维度"}>
        {views.map(mode => <button key={mode} aria-pressed={view === mode} onClick={() => {
          setView(mode);
          scroll.current?.scrollTo({ left: 0 });
        }}>{groupLabels[mode][ja ? 1 : 0]}</button>)}
      </div> : <select className="rent-sort" aria-label={ja ? "並び順" : "排序"} title={sort.key === "updated" ? updateHint : ja ? "別室での宿泊を優先" : "默认推荐优先考虑分开睡，暂缓排在候选后"} value={sort.key} onChange={e => {
        const key = e.target.value as BoardSort["key"];
        setSort(key === "recommended" ? recommended : { key, descending: largestFirst(key) });
        scroll.current?.scrollTo({ top: 0 });
      }}>
        {/* 从表格带过来的排序也要能显示，否则下拉框会停在别的选项上。 */}
        <option value="recommended">{ja ? "おすすめ順" : "默认推荐"}</option>
        {(sort.key === "recommended" || cardSorts.includes(sort.key) ? cardSorts : [sort.key, ...cardSorts]).map(key => <option key={key} value={key}>{sortName(key)}</option>)}
      </select>}
      <button className="rent-setup" onClick={() => setDialog("settings")} title={ja ? "予算、ネット代、仲介手数料などの試算条件" : "预算、网费、中介费等估算条件"}>
        <svg aria-hidden="true" viewBox="0 0 20 20" width="15" height="15" stroke="currentColor" strokeWidth="1.6" fill="none">
          <path d="M2 6h8m4 0h4M2 14h4m4 0h8"/><circle cx="12" cy="6" r="2"/><circle cx="8" cy="14" r="2"/>
        </svg>
        {ja ? "試算条件" : "费用"}
      </button>
      {/* 勾选了才出现，平时不占位置。 */}
      {selected.length > 0 && <div className="rent-picked">
        <button className="rent-primary" disabled={selected.length < 2} onClick={() => setDialog("compare")}
          title={ja ? "比較する物件を2〜6件選択" : "勾选 2–6 套房源进行对比"}>{ja ? "比較" : "对比"} {selected.length} / 6</button>
        <button onClick={() => save({selected: []})} aria-label={ja ? "選択解除" : "取消勾选"} title={ja ? "選択解除" : "取消勾选"}>×</button>
      </div>}
    </div>
    <div className="rent-filters">
      <select aria-label={ja ? "予算" : "预算筛选"} data-on={filters.cap !== "off"} value={filters.cap} onChange={e => apply({cap:e.target.value as RentalFilter["cap"]})}>
        <option value="off">{ja ? "予算" : "预算"}</option>
        <option value="fixed">{ja ? "固定費" : "固定月费"} ≤ {yen(settings.budget)}</option>
        <option value="monthly">{ja ? "回線込み" : "含网月付"} ≤ {yen(settings.budget)}</option>
      </select>
      {places.map(key =>
        <select key={key} aria-label={label(key) + (ja ? "上限" : "时间上限")} title={key === "office" ? catalog.officeLabel : key === "work" ? catalog.workLabel : catalog.friendLabel}
          data-on={filters[key] > 0} value={filters[key]} onChange={e => apply({[key]: Number(e.currentTarget.value)})}>
          <option value={0}>{label(key)}</option>
          {limits.map(n => <option key={n} value={n}>{label(key)} ≤ {n} 分</option>)}
        </select>)}
      {days.length > 1 && <select aria-label={ja ? "見つけた日" : "找到日期"} data-on={filters.found !== ""} value={filters.found} onChange={e => apply({found:e.target.value})}>
        <option value="">{ja ? "見つけた日" : "找到日期"}</option>
        {days.map(day => <option key={day} value={day}>{dayName(day, locale)}（{candidates.filter(row => row.found === day).length} {ja ? "件" : "套"}）</option>)}
      </select>}
      <select aria-label={ja ? "詳しい調査で絞り込み" : "深入调查筛选"} title={ja ? "写真・周辺・費用まで詳しく調べたか" : "有没有全网补过照片、查过坑和优点"}
        data-on={filters.survey !== ""} value={filters.survey} onChange={e => apply({survey:e.target.value as RentalFilter["survey"]})}>
        <option value="">{ja ? "詳しい調査" : "深入调查"}</option>
        <option value="done">{ja ? "調査済" : "已深查"}（{surveyed} {ja ? "件" : "套"}）</option>
        <option value="none">{ja ? "未調査" : "还没深查"}（{candidates.length - surveyed} {ja ? "件" : "套"}）</option>
      </select>
      <select aria-label={label("guestSleep")} title={ja ? "テーブルを移動して寝室以外に90×190 cmのマットを敷けるかの目安" : "挪开桌椅后，卧室外能否临时铺下 90×190 cm 单人地垫。狭窄过道不算"} data-on={!!filters.guestSleep} value={filters.guestSleep}
        onChange={e => apply({guestSleep:e.target.value as RentalFilter["guestSleep"]})}>
        <option value="">{label("guestSleep")}</option>
        {guestOptions.map(v => <option key={v} value={v}>{guestLabel(v, locale)}</option>)}
      </select>
      {checks.map(([key, icon, name]) => <button key={key} className="rent-chip" aria-pressed={filters[key]} onClick={() => apply({[key]: !filters[key]})}>
        <RentalIcon name={icon} size={16} />{name}</button>)}
      {/* 没有筛选时，总数已经写在「全部」旁边。 */}
      <span className="rent-count" aria-live="polite">{narrowed && <><b>{filtered.length}</b> {ja ? "件" : "套"}</>}</span>
      {narrowed && <button className="rent-reset" title={ja ? "条件をクリア" : "清除筛选"} onClick={reset}>{ja ? "クリア" : "清除"}</button>}
    </div>
    <div ref={scroll} className="rent-list-scroll" data-layout={layout}>
      {filters.group === "favorite" && !urls ? <p role="status">{readFailed ? (ja ? "未同期" : "收藏暂不可用") : (ja ? "読み込み中…" : "正在读取收藏…")}</p>
        : filtered.length ? layout === "cards" ? <div className="rent-cards" aria-busy={saving}>{cards.map(row => <BoardCard key={row.url} row={row} catalog={catalog} budget={settings.budget}
        starred={stars.includes(row.url)} checked={selected.includes(row.url)} full={selected.length >= 6} fresh={days.length > 1 && row.found === days[0]} showUpdate={sort.key === "updated"}
        locked={cardLocked} actions={actions} />)}</div> : <table className="rent-table" data-view={view} aria-label={ja ? "物件一覧" : "房源对比表"}
        style={{ minWidth: 43 + width("rank") + width("name") + columns.reduce((n, key) => n + width(key), 0) }}>
        <colgroup>
          <col style={{width:43}}/><col style={{width:width("rank")}}/><col style={{width:width("name")}}/>
          {columns.map(key => <col key={key} style={{width:width(key)}}/>)}
        </colgroup>
        <thead><tr><th scope="col">{ja ? "比較" : "对比"}</th>{heading("rank")}{heading("name")}{columns.map(heading)}</tr></thead>
        <tbody>{filtered.map(row => {
          const checked = selected.includes(row.url);
          const starred = stars.includes(row.url);
          return <tr key={row.url} data-selected={checked} onClick={event => {
            if (!(event.target as Element).closest("a,button,input,label") && !window.getSelection()?.toString()) setDialog(row.url);
          }}>
            <td><input type="checkbox" checked={checked} disabled={!checked && selected.length >= 6} aria-label={(ja ? "比較 " : "对比 ") + row.name}
              onChange={() => save({selected:toggle(selected, row.url)})}/></td>
            <td data-field="rank"><span>{String(row.rank).padStart(2, "0")}</span>
              <button className="rent-star" aria-pressed={starred} aria-label={(ja ? "お気に入り " : "收藏 ") + row.name} disabled={starDisabled} onClick={() => toggleStar(row.url)}>
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20"><path d="m10 1.8 2.5 5.1 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8Z"/></svg>
              </button>
            </td>
            <th scope="row" data-field="name">
              <div><a href={row.url} target="_blank" rel="noopener noreferrer" title={row.url}>{row.name}</a>
                <SurveyMark row={row} />
                <button className="rent-detail" onClick={() => setDialog(row.url)} aria-label={(ja ? "詳細 " : "详情 ") + row.name}>{ja ? "詳細" : "详情"}</button>
              </div>
              <div><span>{row.station}{row.status !== "candidate" && !columns.includes("priority") && <b className="rent-warning"> · {row.priority}</b>}</span><SourceLink row={row}/></div>
              <div className="rent-table-actions">{mark(row)}<WalkButton row={row} onWalk={walk} />
                {row.application?.archived && <small className="rent-outside">{ja ? "候補外" : "历史房源"}</small>}
              </div>
            </th>
            {columns.map(key => <td key={key} data-field={key} data-format={fieldFormat(key)}>{value(row,key)}</td>)}
          </tr>;
        })}</tbody>
      </table> : <div className="rent-empty">
        <strong>{filters.group === "favorite" && !starCount && !narrowed ? ja ? "星印で物件を保存できます" : "点房源旁的星标即可收藏" : ja ? "条件に一致する物件はありません" : "没有符合这些条件的房源"}</strong>
        <button onClick={reset}>{ja ? "全件に戻る" : "查看全部房源"}</button>
      </div>}
    </div>
    <footer className="rent-foot">
      {layout === "cards" ? <Legend /> : <span>{[catalog.officeLabel, catalog.workLabel, catalog.friendLabel].filter(Boolean).join(" ／ ")}</span>}
      <span>{ja ? "おすすめ度" : "推荐分"}：{(Object.keys(scoreLimits) as (keyof typeof scoreLimits)[]).map(key => scoreNames[key][ja ? 1 : 0] + " " + scoreLimits[key]).join(ja ? "・" : "、")}{ja ? "、長所と短所で加減点" : "，再加减优缺点"}</span>
      <span>{ja ? "所要時間は目安。押すと経路を表示します。" : "用时是估算，点开看谷歌路线"}</span>
    </footer>
    {dialog === "settings" && <Assumptions settings={settings} catalog={catalog} onSave={settings => save({settings})} onClose={() => setDialog(null)}/>}
    {focusRows.length > 0 && <RentalComparison rows={focusRows} catalog={catalog} onClose={() => setDialog(null)} quotes={quotes} label={label}
      cover={row => <><RentalCover row={row} onOpen={openPhoto} />{mark(row)}</>} tools={<WalkButton row={focusRows[0]} onWalk={walk} />}
      onQuote={(url, amount) => {
        const updated = { ...quotes };
        if (amount === undefined) delete updated[url];
        else updated[url] = amount;
        save({ quotes: updated });
      }} />}
    {editing && <ApplicationEditor row={editing} saving={saving} onSave={recordApplication} onClose={() => setEditing(undefined)} />}
    {walkRow && <Suspense fallback={<RentalDialog title={walkRow.name} compact onClose={() => setWalking(undefined)}>
      <p className="rent-status" role="status">{ja ? "部屋を準備しています…" : "正在搭房间…"}</p>
    </RentalDialog>}><HousingSpace key={JSON.stringify(walkRow.space)} row={walkRow} onClose={() => setWalking(undefined)} onPhoto={openPhoto} /></Suspense>}
    {gallery && <RentalGallery row={gallery.row} start={gallery.start} onClose={() => setGallery(undefined)} />}
  </section>;
}
