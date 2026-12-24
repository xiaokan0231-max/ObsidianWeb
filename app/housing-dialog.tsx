"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useUiLocale } from "./ui-locale";
import { dayName, details, formatRental, groupLabels, sections, siteName, yen } from "./housing-fields";
import { reviewWarning, roadSummary } from "../lib/housing-review";
import { RentalScoreParts, RouteLink } from "./housing-score";
import { RentalReport } from "./housing-report";
import type { Rental, RentalCatalog, RentalDefaults, SortKey } from "../lib/housing";

export function SourceLink({ row }: { row: Rental }) {
  const { locale } = useUiLocale();
  const site = siteName(row.url, locale);
  return <a href={row.url} target="_blank" rel="noopener noreferrer" className="rent-source" title={row.url}
    aria-label={site + " · " + row.name}>{site} <span aria-hidden="true">↗</span></a>;
}

export function RentalDialog({ title, tools, children, compact, onClose }: {
  title: string; tools?: ReactNode; children: ReactNode; compact?: boolean; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const { locale } = useUiLocale();
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={ref} className="rent-dialog" data-compact={compact} aria-labelledby={heading}
    onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div>
      <header><h2 id={heading}>{title}</h2>{tools}
        <button className="rent-close" type="button" onClick={onClose} aria-label={locale === "ja" ? "閉じる" : "关闭"}>×</button>
      </header>
      {children}
    </div>
  </dialog>;
}

export function Assumptions({ catalog, settings, onSave, onClose }: {
  catalog: RentalCatalog; settings: RentalDefaults; onSave: (value: RentalDefaults) => void; onClose: () => void;
}) {
  const ja = useUiLocale().locale === "ja";
  const [draft, setDraft] = useState(settings);
  const fields: [keyof RentalDefaults, string][] = [
    ["budget", ja ? "月額上限（円）" : "月付预算（日元）"], ["internet", ja ? "自費ネット月額（円）" : "自付网费 / 月（日元）"],
    ["brokerPercent", ja ? "仲介手数料（家賃の％）" : "中介费占房租（%）"], ["guaranteePercent", ja ? "保証料の目安（％）" : "默认首保比例（%）"],
    ["insurance", ja ? "2年間の保険（円）" : "默认两年保险（日元）"], ["renewal", ja ? "次年度保証料（円）" : "默认次年保证费（日元）"],
  ];
  return <RentalDialog title={ja ? "試算条件" : "费用设置"} compact onClose={onClose}>
    <form className="rent-assumptions" onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const updated = { ...settings };
      for (const [key] of fields) updated[key] = Number(values.get(key));
      onSave(updated);
      onClose();
    }}>
      <div key={JSON.stringify(draft)}>{fields.map(([key, label]) =>
        <label key={key}>{label}<input type="number" name={key} min={key === "budget" ? 1 : 0} max={key.endsWith("Percent") ? 500 : 9999999} step={key.endsWith("Percent") ? 0.1 : 1} required defaultValue={draft[key]} /></label>)}</div>
      <p>{ja ? "家賃・管理費・固定費の合計に回線料金を加えて月額を計算。物件別の提示額を優先し、保証料の基準は家賃と管理費の合計です。" : "固定月费含房租、管理费和每月附加费。含网月付再加网费。首保按房租加管理费估算，有单独报价时以该房源为准。"}</p>
      <p>{ja ? "初期費用は初月固定費と敷金を含みます。2年総額は24か月分と契約・退去費用を合算。返還予定の敷金、引越し、光熱費、未提示の費用は除外します。" : "签约现金含首月固定费用和押金。两年总成本计 24 个月含网月付、签约费用、次年保证费和已知退房费。假定押金可退，未计搬家、水电、重叠房租及未报价费用。"}</p>
      <p>{ja ? "設定はこのブラウザに保存します。おすすめ度の割安感も計算し直します。" : "设置保存在当前浏览器。费用变动后按新金额排序，推荐分里的性价比也会重算。"}</p>
      <footer>
        <button type="button" onClick={event => { event.currentTarget.form?.reset(); setDraft(catalog.defaults); }}>{ja ? "初期値に戻す" : "恢复默认"}</button>
        <button className="rent-primary" type="submit">{ja ? "反映する" : "应用设置"}</button>
      </footer>
    </form>
  </RentalDialog>;
}

function InternetQuote({ row, quote, onQuote }: {
  row: Rental; quote?: number; onQuote: (url: string, amount?: number) => void;
}) {
  const ja = useUiLocale().locale === "ja";
  return <>
    <form className="rent-quote" onSubmit={event => {
      event.preventDefault();
      const value = String(new FormData(event.currentTarget).get("net") ?? "");
      onQuote(row.url, value === "" ? undefined : Number(value));
    }}>
      <input type="number" name="net" min="0" max="999999" aria-label={row.name + (ja ? "ネット料金" : "月网费")}
        placeholder={yen(row.internet)} defaultValue={quote ?? ""} />
      <button type="submit">{ja ? "反映" : "应用"}</button>
    </form>
    <small>{ja ? "空欄で既定値、0で無料" : "留空恢复估算，免费填 0"}</small>
  </>;
}

export function RentalComparison({ rows, catalog, onClose, quotes, onQuote, label, cover, tools }: {
  rows: Rental[]; catalog: RentalCatalog; onClose: () => void; quotes: Record<string, number>; onQuote: (url: string, amount?: number) => void;
  label: (key: SortKey) => string; cover: (row: Rental) => ReactNode;
  /** 只看一套时放在标题右边。 */
  tools?: ReactNode;
}) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const [different, setDifferent] = useState(false);
  const single = rows.length === 1;
  const row = rows[0];
  if (single && row.survey) {
    return <RentalDialog title={String(row.rank).padStart(2, "0") + " · " + row.name} onClose={onClose}
      tools={<><SourceLink row={row} /><a href={row.map} target="_blank" rel="noopener noreferrer">{ja ? "地図" : "地图"} ↗</a>{tools}</>}>
      <RentalReport key={row.url} row={row} survey={row.survey} catalog={catalog} label={label} cover={cover(row)}
        quote={<InternetQuote row={row} quote={quotes[row.url]} onQuote={onQuote} />} />
    </RentalDialog>;
  }
  const summary: SortKey[] = ["score", "priority", "merit", "verify", "fixed", "monthly", "average", "office", "work", "friend", "area", "entry", "found", "checked"];
  const guestFields: SortKey[] = ["guestSleep", "guestMat", "guestNote"];
  const showField = (field: SortKey) => !different || new Set(rows.map(row => formatRental(row, field, locale))).size > 1;
  const guestRows = guestFields.filter(field => rows.some(r => r[field]) && showField(field));
  const columnGroups = ["overview" as const, ...details].map(key => ({
    key, items: (key === "overview" ? summary : sections[key].filter(k => !summary.includes(k) && !guestFields.includes(k)))
      .filter(showField),
  }));
  return <RentalDialog title={single ? rows[0].name : (ja ? "物件比較" : "并排对比") + " · " + rows.length} compact={single} onClose={onClose}
    tools={single ? tools : <label><input type="checkbox" checked={different} onChange={e => setDifferent(e.currentTarget.checked)} />{ja ? "違いのみ" : "只看差异"}</label>}>
    <div className="rent-compare-scroll">
      <table className="rent-compare" style={{ minWidth: 135 + (single ? 360 : 250 * rows.length) }}>
        <thead><tr><th scope="col">{ja ? "項目" : "对比项目"}</th>{rows.map(r =>
          <th scope="col" key={r.url}>
            {cover(r)}
            <strong>{String(r.rank).padStart(2, "0")} · {single ? r.station : r.name}</strong>
            <SourceLink row={r} /><a href={r.map} target="_blank" rel="noopener noreferrer">{ja ? "地図" : "地图"} ↗</a>
          </th>)}</tr></thead>
        {guestRows.length > 0 && <tbody>
          {guestRows.map(field => <tr key={field}>
            <th scope="row">{label(field)}</th>
            {rows.map(row => <td key={row.url}>{formatRental(row, field, locale)}</td>)}
          </tr>)}
        </tbody>}
        {rows.some(r => r.review || reviewWarning(r)) && <tbody className="rent-review">
          <tr className="rent-group"><th scope="rowgroup" colSpan={rows.length + 1}>{ja ? "同じ部屋の掲載条件" : "同一房间 · 跨中介核对"}</th></tr>
          <tr><th scope="row">{ja ? "確認事項" : "申请前注意"}</th>
            {rows.map(r => <td key={r.url}>{r.review && <time dateTime={r.review.on}>{dayName(r.review.on, locale)} · </time>}
              {reviewWarning(r, ja) ?? (ja ? "審査結果は未確定" : "仍以管理方实际受理为准")}</td>)}</tr>
          <tr><th scope="row">{ja ? "道路と交通量" : "临街与车流"}</th>
            {rows.map(r => <td key={r.url}><strong>{roadSummary(r, ja)}</strong><div>{r.road}</div></td>)}</tr>
          <tr><th scope="row">{ja ? "掲載元別" : "逐条依据"}</th>
            {rows.map(r => <td key={r.url}>{r.review ? <ul className="rent-findings">
              {r.review.sources.map((s, i) => <li key={i}>
                {s.href ? <a href={s.href} target="_blank" rel="noopener noreferrer">{s.label} ↗</a> : <strong>{s.label}</strong>}
                <div>{s.text}</div>
              </li>)}
            </ul> : "—"}</td>)}</tr>
        </tbody>}
        {rows.some(r => r.survey) && <tbody>
          <tr className="rent-group"><th scope="rowgroup" colSpan={rows.length + 1}>{ja ? "詳しい調査" : "深入调查"}{single && ` · ${dayName(rows[0].survey!.on, locale)}`}</th></tr>
          {(["good", "bad"] as const).map(side => <tr key={side}>
            <th scope="row">{side === "good" ? ja ? "良い点" : "优点" : ja ? "注意点" : "要留意"}</th>
            {rows.map(r => <td key={r.url}>{r.survey?.[side].length ? <ul className="rent-findings" data-side={side}>
              {r.survey[side].map(f => <li key={f.text}>{f.text}{f.href && <> <a href={f.href} target="_blank" rel="noopener noreferrer">{ja ? "出典" : "出处"} ↗</a></>}</li>)}
            </ul> : "—"}</td>)}
          </tr>)}
        </tbody>}
        {columnGroups.map(group => group.items.length > 0 && <tbody key={group.key}>
          <tr className="rent-group"><th scope="rowgroup" colSpan={rows.length + 1}>{groupLabels[group.key][ja ? 1 : 0]}</th></tr>
          {group.items.map(key => {
            const lower = ["fixed", "monthly", "upfront", "average", "total", "office", "work", "friend", "longest", "walk", "areaCost"].includes(key);
            const values = rows.map(row => {
              const v = row[key];
              return v === undefined ? NaN : typeof v === "object" ? v.max : Number(v);
            });
            const known = values.filter(v => !Number.isNaN(v));
            const largest = key === "area" || key === "score";
            const best = largest ? Math.max(...known) : Math.min(...known);
            return <tr key={key}><th scope="row">{label(key)}</th>
              {rows.map((row, i) => <td key={row.url} className={!single && (lower || largest) && values[i] === best && known.some(v => v !== best) ? "rent-best" : undefined}>
                {key === "score" ? <><strong>{row.score} 分</strong><RentalScoreParts row={row} /></>
                  : key === "office" || key === "work" || key === "friend"
                    ? <RouteLink row={row} place={key} catalog={catalog} name={label(key).replace(/^到|まで$/g, "")}>{formatRental(row, key, locale)}</RouteLink>
                    : formatRental(row, key, locale)}
              </td>)}
            </tr>;
          })}
        </tbody>)}
        <tbody>
          <tr className="rent-group"><th colSpan={rows.length + 1}>{ja ? "回線料金と出典" : "网费报价与原始链接"}</th></tr>
          <tr><th scope="row">{ja ? "回線の実額" : "单套月网费"}</th>{rows.map(r => <td key={r.url}>
            <InternetQuote row={r} quote={quotes[r.url]} onQuote={onQuote} />
          </td>)}</tr>
          <tr><th scope="row">{ja ? "物件 URL" : "房源网址"}</th>{rows.map(r =>
            <td key={r.url}><a className="rent-url" href={r.url} target="_blank" rel="noopener noreferrer">{r.url}</a></td>)}</tr>
          <tr><th scope="row">{ja ? "参考リンク" : "补充来源"}</th>{rows.map(r =>
            <td key={r.url}>{r.evidence.length ? r.evidence.map(s => <a className="rent-evidence" key={s.href} href={s.href} target="_blank" rel="noopener noreferrer">{s.label} ↗</a>) : "—"}</td>)}</tr>
        </tbody>
      </table>
    </div>
  </RentalDialog>;
}
