"use client";

import "./styles/housing-report.css";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import type { Rental, RentalCatalog, RentalSurvey, SortKey } from "../lib/housing";
import { rentalBrief } from "../lib/housing-brief";
import { roadSummary } from "../lib/housing-review";
import { dayName, formatRental, sections, yen } from "./housing-fields";
import { RentalIcon, SurveyIcon, type RentalIconName } from "./housing-icons";
import { RentalScoreParts, RouteLink } from "./housing-score";
import { useUiLocale } from "./ui-locale";

type Side = "good" | "bad";
type SectionRef = RefObject<HTMLDetailsElement | null>;

function reveal(ref: SectionRef) {
  const section = ref.current;
  if (!section) return;
  section.open = true;
  section.querySelector("summary")?.focus({ preventScroll: true });
  section.scrollIntoView({ block: "start" });
}

function Chapter({ icon, title, hint, children, sectionRef }: {
  icon: RentalIconName; title: string; hint?: string; children: ReactNode; sectionRef?: SectionRef;
}) {
  return <details className="rent-chapter" ref={sectionRef}>
    <summary>
      <RentalIcon name={icon} size={18} />{title}<small>{hint}</small><i aria-hidden="true" />
    </summary>
    <div className="rent-chapter-body">{children}</div>
  </details>;
}

function Checklist({ text }: { text: string }) {
  const items = text.split(/(?<=[。！？；!?])|\n+/).map(part => part.trim()).filter(Boolean);
  return <ul className="rent-checklist">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
}

const sides: Side[] = ["good", "bad"];
const sideName = (side: Side, ja: boolean) => side === "good" ? (ja ? "良い点" : "优点") : (ja ? "注意点" : "缺点与风险");

/** 同一份调查只渲染一次。点摘要里的数字直达该侧，也能在下方跨两组查关键词。 */
function Findings({ survey, initial }: { survey: RentalSurvey; initial: Side | "all" }) {
  const ja = useUiLocale().locale === "ja";
  const [filter, setFilter] = useState(initial);
  const [query, setQuery] = useState("");
  const needle = query.trim().normalize("NFKC").toLowerCase();
  const matches = (side: Side) => survey[side].filter(f => f.text.normalize("NFKC").toLowerCase().includes(needle));
  const results = { good: matches("good"), bad: matches("bad") };
  const items = sides.flatMap(side => filter !== "all" && filter !== side ? [] : results[side].map(f => ({ ...f, side })));
  const search = ja ? "調査記録を検索" : "搜索调查原文";
  return <>
    <div className="rent-finding-bar">
      <div role="group" aria-label={ja ? "調査の絞り込み" : "按优缺点筛选"}>
        {(["all", ...sides] as const).map(side =>
          <button key={side} type="button" aria-pressed={side === filter} onClick={() => setFilter(side)}>
            {side === "all" ? (ja ? "すべて" : "全部") : sideName(side, ja)}
            <span>{side === "all" ? results.good.length + results.bad.length : results[side].length}</span>
          </button>)}
      </div>
      <input type="search" aria-label={search} placeholder={search} value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    {items.length ? <ul className="rent-records">{items.map(({ text, href, side }, i) =>
      <li key={i} data-side={side}>
        <span>{side === "good" ? sideName(side, ja) : ja ? "注意" : "风险"}</span>
        <div>{text}{href && <> <a href={href} target="_blank" rel="noopener noreferrer">{ja ? "出典" : "出处"} ↗</a></>}</div>
      </li>)}
    </ul> : <p role="status">{ja ? "該当する記録はありません" : "没有匹配的调查记录"}</p>}
  </>;
}

const longFields: SortKey[] = ["entry", "checked", "merit", "verify", "guestNote", "twoRooms", "road", "address",
  "roomNotes", "travelNotes", "feeNotes", "penalty", "visitor", "desk", "contract", "foreign", "student", "smoke", "network", "station"];

export function RentalReport({ row, survey, catalog, label, cover, quote }: {
  row: Rental; survey: RentalSurvey; catalog: RentalCatalog; label: (key: SortKey) => string; cover: ReactNode; quote: ReactNode;
}) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const brief = rentalBrief(row, ja);
  const research = useRef<HTMLDetailsElement>(null), score = useRef<HTMLDetailsElement>(null);
  const [selection, setSelection] = useState<{ side: Side | "all"; id: number }>({ side: "all", id: 0 });
  const value = (key: SortKey) => formatRental(row, key, locale);
  const fields = (keys: SortKey[]) => <dl className="rent-report-fields">
    {keys.map(key => {
      const text = value(key);
      if (!text || text === "—") return null;
      return <div key={key} data-wide={longFields.includes(key) || text.length > 18}>
        <dt>{label(key)}</dt>
        <dd>{key === "office" || key === "work" || key === "friend"
          ? <RouteLink row={row} place={key} catalog={catalog} name={label(key).replace(/^到|まで$/g, "")}>{text}</RouteLink>
          : text}</dd>
      </div>;
    })}
  </dl>;
  const count = (n: number) => ja ? n + " 件" : n + " 条";
  const review = row.review;
  const reminder = <>
    <strong><RentalIcon name="paper" size={17} />{brief.closed ? (ja ? "確認メモ" : "当时关注") : (ja ? "要確認" : "先确认")}</strong>
    <span>{brief.warning}</span>
  </>;
  return <div className="rent-report">
    <section className="rent-report-lead">
      <div className="rent-report-meta">
        <SurveyIcon size={19} />{ja ? "調査結果" : "深查结论"}
        <time dateTime={survey.on}>{dayName(survey.on, locale)}</time>
        {cover}
      </div>
      <h3>{brief.headline}</h3>
      <div className="rent-report-facts">
        <span>{label("fixed")} <b>{yen(row.fixed)}</b></span>
        <span>{value("area")} · {value("layout")}</span>
        <button type="button" onClick={() => reveal(score)}>{label("score")} <b>{row.score}</b> ›</button>
      </div>
    </section>

    <div className="rent-balance">
      {sides.map(side => <section key={side} data-side={side}>
        <h4><i aria-hidden="true">{side === "good" ? "+" : "−"}</i>{sideName(side, ja)}
          {survey[side].length > 0 && <button type="button" onClick={() => {
            setSelection(prev => ({ side, id: prev.id + 1 }));
            reveal(research);
          }} aria-label={(ja ? "すべて表示 " : "查看全部") + sideName(side, ja)}>
            {ja ? "全 " : "全部 "}{count(survey[side].length)} ›
          </button>}
        </h4>
        {brief[side].length ? <ul>{brief[side].map(text => <li key={text}>{text}</li>)}</ul>
          : <p>{ja ? "要約はありません" : "暂无简要记录"}</p>}
      </section>)}
    </div>

    {brief.warning && (brief.checklist ? <details className="rent-verify">
      <summary>{reminder}<small>{ja ? "確認リスト" : "核对清单"}</small><i aria-hidden="true" /></summary>
      <Checklist text={brief.checklist} />
    </details> : <div className="rent-verify">{reminder}</div>)}

    <div className="rent-report-more">
      <Chapter icon="detail" title={ja ? "調査記録" : "调查原文"} hint={count(survey.good.length + survey.bad.length)} sectionRef={research}>
        <Findings key={selection.id} survey={survey} initial={selection.side} />
      </Chapter>
      <Chapter icon="compare" title={ja ? "掲載情報と出典" : "跨中介核对与出处"} hint={review && dayName(review.on, locale)}>
        {review && <>
          <p>{roadSummary(row, ja)}</p>
          <ul className="rent-sources">{review.sources.map(({ label, text, href }, i) => <li key={i}>
            {href ? <a href={href} target="_blank" rel="noopener noreferrer">{label} ↗</a> : <strong>{label}</strong>}
            <div>{text}</div>
          </li>)}</ul>
        </>}
        <a className="rent-url" href={row.url} target="_blank" rel="noopener noreferrer">{row.url}</a>
        {row.evidence.map((item, i) => <a key={i} className="rent-evidence" href={item.href} target="_blank" rel="noopener noreferrer">{item.label} ↗</a>)}
      </Chapter>
      <Chapter icon="rooms" title={ja ? "間取りと住み心地" : "户型与居住"} hint={row.guestSleep && label("guestSleep") + " · " + value("guestSleep")}>
        {fields(sections.living)}
      </Chapter>
      <Chapter icon="money" title={ja ? "費用と回線料金" : "费用明细与网费"} hint={label("upfront") + " " + value("upfront")}>
        {fields(sections.cost)}
        <div className="rent-report-quote">{ja ? "回線の実額" : "单套月网费"}{quote}</div>
      </Chapter>
      <Chapter icon="train" title={ja ? "交通と周辺" : "通勤与周边"} hint={row.station}>
        {fields(sections.commute)}
      </Chapter>
      <Chapter icon="key" title={ja ? "申込と契約" : "申请与租约"} hint={value("priority")}>
        {fields(["priority", ...sections.apply.filter(k => k !== "verify")])}
      </Chapter>
      <Chapter icon="star" title={ja ? "評価の内訳" : "评分明细"} hint={row.score + (ja ? " 点" : " 分")} sectionRef={score}>
        <RentalScoreParts row={row} />
        {fields(["merit"])}
      </Chapter>
    </div>
  </div>;
}
