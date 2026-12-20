"use client";

import "./styles/housing.css";
import { useEffect, useRef, useState } from "react";
import {
  HOUSING_PATH, readRentals, priceRental, filterRentals, compareRentals, defaultFilters,
  type Rental, type RentalCatalog, type RentalDefaults, type RentalFilter, type RentalSort, type SortKey,
} from "../lib/housing";
import { readNoteDetail } from "./note-detail-resource";
import { ReadModelFetchError } from "./read-model-resource";
import { useUiLocale } from "./ui-locale";
import { allColumns, details, fieldFormat, fieldLabel, fieldWidth, formatRental, groupLabels, sections, yen, type RentalView } from "./housing-fields";
import { Assumptions, RentalComparison, SourceLink } from "./housing-dialog";

export default function HousingView({ revision }: { revision: number }) {
  const ja = useUiLocale().locale === "ja";
  const [attempt, setAttempt] = useState(0);
  const [catalog, setCatalog] = useState<RentalCatalog>();
  const [failure, setFailure] = useState<"missing" | "bad" | "offline">();
  useEffect(() => {
    const controller = new AbortController();
    readNoteDetail(HOUSING_PATH, undefined, controller.signal).then(({ note }) => {
      if (controller.signal.aborted) return;
      try {
        setCatalog(readRentals(note.content));
        setFailure(undefined);
      } catch { setFailure("bad"); }
    }, error => {
      if (!controller.signal.aborted) setFailure(error instanceof ReadModelFetchError && error.status === 404 ? "missing" : "offline");
    });
    return () => controller.abort();
  }, [revision, attempt]);
  return <>
    {failure && <div className="rent-status" role="alert">
      {failure === "missing" ? (ja ? "この環境には非公開の物件リストがありません。" : "当前环境没有私人找房笔记，请在本机工作室查看。")
        : failure === "bad" ? (ja ? "物件の項目やリンクを確認してください。" : "房源字段或链接格式有误，请检查找房笔记。")
          : ja ? "Obsidian に接続できません。" : "暂时读不到房源，请检查 Obsidian 连接。"}
      {catalog && (ja ? "前回の内容を表示中です。" : "正在显示上次读取的内容。")}
      <button onClick={() => setAttempt(n => n + 1)}>{ja ? "再読み込み" : "重新读取"}</button>
    </div>}
    {catalog ? <RentalBoard key={catalog.asOf} catalog={catalog} /> :
      !failure && <p className="rent-status" role="status">{ja ? "物件を読み込んでいます…" : "正在读取房源…"}</p>}
  </>;
}

const storageKey = "echo:housing:v1";
type Preferences = { stars: string[]; selected: string[]; settings: RentalDefaults; quotes: Record<string, number> };
function preferences(catalog: RentalCatalog): Preferences {
  const blank: Preferences = { stars: [], selected: [], settings: catalog.defaults, quotes: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (!saved) return blank;
    const urls = new Set(catalog.listings.map(r => r.url));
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
    return { stars: known(saved.stars), selected: known(saved.selected).slice(0, 6), settings, quotes };
  } catch { return blank; }
}

const toggle = (list: string[], url: string) => list.includes(url) ? list.filter(id => id !== url) : [...list, url];
const byRank: RentalSort = { key: "rank", descending: false };
const views: RentalView[] = ["overview", ...details, "all"];
// 综合页在展开侧栏后也能看到最后的取舍。明细表保留完整列宽。
const compactWidths: Partial<Record<SortKey, number>> = {
  name: 215, fixed: 94, monthly: 94, area: 81, work: 91, friend: 94, priority: 96, merit: 140,
};

function RentalBoard({ catalog }: { catalog: RentalCatalog }) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const [prefs, setPrefs] = useState(() => preferences(catalog));
  const [unsaved, setUnsaved] = useState(false);
  const { settings, quotes, stars, selected } = prefs;
  const [filters, setFilters] = useState(defaultFilters);
  const [sort, setSort] = useState(byRank);
  const [view, setView] = useState<RentalView>("overview");
  const [dialog, setDialog] = useState<"settings" | "compare" | string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);

  function save(change: Partial<Preferences>) {
    const next = { ...prefs, ...change };
    setPrefs(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); setUnsaved(false); } catch { setUnsaved(true); }
  }
  function apply(patch: Partial<RentalFilter>) {
    setFilters(f => ({ ...f, ...patch }));
    scroll.current?.scrollTo({ top: 0 });
  }
  function order(key: SortKey) {
    setSort({ key, descending: sort.key === key ? !sort.descending : key === "area" || key === "year" });
    scroll.current?.scrollTo({ top: 0 });
  }
  const rows = catalog.listings.map(row => priceRental(row, settings, quotes[row.url]));
  const filtered = filterRentals(rows, filters, settings.budget, stars).sort((a, b) => compareRentals(a, b, sort));
  const focusRows = (dialog === "compare" ? selected : [dialog]).flatMap(url => rows.filter(r => r.url === url));
  const columns: SortKey[] = view === "all" ? allColumns : sections[view];
  const width = (key: SortKey) => view === "overview" && !ja ? compactWidths[key] ?? fieldWidth(key) : fieldWidth(key);
  const tabs: [RentalFilter["group"], string, number][] = [
    ["all", ja ? "全件" : "全部", rows.length],
    ["candidate", ja ? "候補" : "候选", rows.filter(r => r.status === "candidate").length],
    ["hold", ja ? "保留" : "暂缓", rows.filter(r => r.status === "hold").length],
    ["excluded", ja ? "対象外" : "排除", rows.filter(r => r.status === "excluded").length],
    ["favorite", ja ? "お気に入り" : "收藏", stars.length],
  ];
  const checks = [
    ["separate", ja ? "バス・トイレ別" : "浴厕分离"],
    ["upstairs", ja ? "2階以上" : "二楼以上"],
    ["free", ja ? "ネット無料" : "免网费"],
    ["noKey", ja ? "礼金なし" : "免礼金"],
  ] as const;
  const limits = [10, 15, 20, 25, 30, 35, 40, 45];
  function reset() {
    setFilters(defaultFilters);
    setSort(byRank);
    scroll.current?.scrollTo({ top: 0, left: 0 });
  }
  function heading(key: SortKey) {
    const current = sort.key === key;
    const label = fieldLabel(key, locale);
    const time = key === "work" || key === "friend";
    return <th key={key} scope="col" data-field={key} data-format={fieldFormat(key)}
      aria-sort={current ? sort.descending ? "descending" : "ascending" : "none"}>
      <button onClick={() => order(key)} aria-label={label}
        title={time ? (ja ? "最長時間、最短時間の順に比較" : "按时间上限排序，相同时比较下限") : label}>
        {label}<svg aria-hidden="true" viewBox="0 0 10 16" width="10" height="16">
          <path d="M1 6 5 1l4 5Z" opacity={!current || sort.descending ? 0.32 : 1} />
          <path d="M1 10 5 15l4-5Z" opacity={!current || !sort.descending ? 0.32 : 1} />
        </svg>
      </button>
    </th>;
  }
  function value(row: Rental, field: SortKey) {
    const cell = formatRental(row, field, locale);
    if (field === "url") return <a className="rent-url" href={row.url} target="_blank" rel="noopener noreferrer">{row.url}</a>;
    if (field === "priority") return <span className="rent-priority" data-status={row.status} data-over={row.fixed > settings.budget}>{row.priority}</span>;
    if (field === "work" || field === "friend") return <div className="rent-trip" data-near={row[field].max <= 15}>
      {row[field].min}–{row[field].max} <small>分</small><span>{row[field].mode}</span>
    </div>;
    if (field === "fixed" || field === "monthly") return <strong data-over={row[field] > settings.budget}>{cell}</strong>;
    return cell;
  }

  return <section className="rent-board">
    <header className="rent-head">
      <div><h1>{ja ? "部屋探し" : "找房"}</h1>
        <span>{catalog.asOf} {ja ? "の記録" : "记录"}</span>
        <span>{ja ? "入居希望" : "计划入住"} {catalog.moveIn}</span>
      </div>
      <div className="rent-actions">
        <button className="rent-setup" onClick={() => setDialog("settings")}>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" stroke="currentColor" strokeWidth="1.6" fill="none">
            <path d="M2 6h8m4 0h4M2 14h4m4 0h8"/><circle cx="12" cy="6" r="2"/><circle cx="8" cy="14" r="2"/>
          </svg>
          {ja ? "試算条件" : "费用设置"}
        </button>
        {selected.length > 0 && <button className="rent-reset" onClick={() => save({selected: []})}>{ja ? "選択解除" : "取消勾选"}</button>}
        <button className="rent-primary" disabled={selected.length < 2} onClick={() => setDialog("compare")}
          title={ja ? "比較する物件を2〜6件選択" : "勾选 2–6 套房源进行对比"}>{ja ? "比較" : "并排对比"} {selected.length} / 6</button>
      </div>
    </header>
    {unsaved && <p role="alert">{ja ? "変更はこのページでのみ有効です。" : "浏览器存储不可用，修改只在本页生效。"}</p>}
    <div className="rent-tools">
      <div className="rent-tabs" role="group" aria-label={ja ? "対象" : "房源范围"}>
        {tabs.map(([key, text, count]) => <button key={key} aria-pressed={filters.group === key} onClick={() => apply({group:key})}>
          {text} <span>{count}</span>
        </button>)}
      </div>
      <label className="rent-search">
        <svg viewBox="0 0 20 20" aria-hidden="true" width="16" height="16" stroke="currentColor" fill="none" strokeWidth="1.7">
          <circle cx="8" cy="8" r="5.6"/><path d="m12 12 5.5 5.5"/>
        </svg>
        <input type="search" placeholder={ja ? "物件名、駅、住所" : "搜房名、车站或地址"} aria-label={ja ? "物件検索" : "搜索房源"}
          value={filters.query} onChange={e => apply({query:e.target.value})}/>
      </label>
    </div>
    <div className="rent-filters">
      <select aria-label={ja ? "予算" : "预算筛选"} value={filters.cap} onChange={e => apply({cap:e.target.value as RentalFilter["cap"]})}>
        <option value="off">{ja ? "予算指定なし" : "不限预算"}</option>
        <option value="fixed">{ja ? "固定費" : "固定月费"} ≤ {yen(settings.budget)}</option>
        <option value="monthly">{ja ? "回線込み" : "含网月付"} ≤ {yen(settings.budget)}</option>
      </select>
      {(["work", "friend"] as const).map(key =>
        <select key={key} aria-label={fieldLabel(key, locale) + (ja ? "上限" : "时间上限")} title={key === "work" ? catalog.workLabel : catalog.friendLabel}
          value={filters[key]} onChange={e => apply({[key]: Number(e.currentTarget.value)})}>
          <option value={0}>{fieldLabel(key, locale)} · {ja ? "指定なし" : "不限"}</option>
          {limits.map(n => <option key={n} value={n}>{fieldLabel(key, locale)} ≤ {n} 分</option>)}
        </select>)}
      {checks.map(([key, label]) => <label key={key}>
        <input type="checkbox" checked={filters[key]} onChange={e => apply({[key]:e.target.checked})} />{label}
      </label>)}
      <button className="rent-reset" onClick={reset}>{ja ? "リセット" : "重置"}</button>
    </div>
    <div className="rent-modes">
      <div role="group" aria-label={ja ? "表示項目" : "对比维度"}>
        {views.map(mode => <button key={mode} aria-pressed={view === mode} onClick={() => {
          setView(mode);
          scroll.current?.scrollTo({ left: 0 });
        }}>{groupLabels[mode][ja ? 1 : 0]}</button>)}
      </div>
      <span aria-live="polite"><b>{filtered.length}</b> {ja ? "件" : "套"}</span>
      <button type="button" className="rent-sort-label" onClick={() => order(sort.key)}>
        {fieldLabel(sort.key, locale)} {sort.descending ? "↓" : "↑"}
      </button>
    </div>
    <div ref={scroll} className="rent-list-scroll">
      {filtered.length ? <table className="rent-table" data-view={view} aria-label={ja ? "物件一覧" : "房源对比表"}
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
              <button className="rent-star" aria-pressed={starred} aria-label={(ja ? "お気に入り " : "收藏 ") + row.name} onClick={() => save({stars:toggle(stars, row.url)})}>
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20"><path d="m10 1.8 2.5 5.1 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8Z"/></svg>
              </button>
            </td>
            <th scope="row" data-field="name">
              <div><a href={row.url} target="_blank" rel="noopener noreferrer" title={row.url}>{row.name}</a>
                <button className="rent-detail" onClick={() => setDialog(row.url)} aria-label={(ja ? "詳細 " : "详情 ") + row.name}>{ja ? "詳細" : "详情"}</button>
              </div>
              <div><span>{row.station}{row.status !== "candidate" && !columns.includes("priority") && <b className="rent-warning"> · {row.priority}</b>}</span><SourceLink row={row}/></div>
            </th>
            {columns.map(key => <td key={key} data-field={key} data-format={fieldFormat(key)}>{value(row,key)}</td>)}
          </tr>;
        })}</tbody>
      </table> : <div className="rent-empty">
        <strong>{filters.group === "favorite" && !stars.length ? ja ? "星印で物件を保存できます" : "点房源旁的星标即可收藏" : ja ? "条件に一致する物件はありません" : "没有符合这些条件的房源"}</strong>
        <button onClick={reset}>{ja ? "全件に戻る" : "查看全部房源"}</button>
      </div>}
    </div>
    <footer className="rent-foot">
      <span>{catalog.workLabel} · {catalog.friendLabel}</span>
      <span>{ja ? "移動は上限で比較。空室・入居日は要確認。" : "通勤按预计最长时间排序。空房与交钥匙日期需再确认。"}</span>
    </footer>
    {dialog === "settings" && <Assumptions settings={settings} catalog={catalog} onSave={settings => save({settings})} onClose={() => setDialog(null)}/>}
    {focusRows.length > 0 && <RentalComparison rows={focusRows} onClose={() => setDialog(null)} quotes={quotes}
      onQuote={(url, amount) => {
        const updated = { ...quotes };
        if (amount === undefined) delete updated[url];
        else updated[url] = amount;
        save({ quotes: updated });
      }} />}
  </section>;
}
