"use client";

import type { ReactNode } from "react";
import { useUiLocale } from "./ui-locale";
import { scoreNames } from "./housing-fields";
import { routeLink, scoreLimits, type Rental, type RentalCatalog } from "../lib/housing";

const parts = Object.keys(scoreLimits) as (keyof typeof scoreLimits)[];
export const signed = (points: number) => points > 0 ? `+${points}` : `−${-points}`;

/** 一个总分说不清为什么高低，四项得分和人工加减要跟着一起看。 */
export function RentalScoreParts({ row }: { row: Rental }) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  return <div className="rent-score-parts">
    <dl>{parts.map(key => <div key={key}>
      <dt>{scoreNames[key][ja ? 1 : 0]}</dt>
      <dd><b>{row.scoring[key]}</b>/{scoreLimits[key]}</dd>
      <svg aria-hidden="true" viewBox="0 0 100 4" preserveAspectRatio="none">
        <rect width="100" height="4" /><rect width={row.scoring[key] / scoreLimits[key] * 100} height="4" />
      </svg>
    </div>)}</dl>
    {!!row.scoreNotes?.length && <ul aria-label={ja ? "加点・減点" : "明显优缺点"}>
      {[...row.scoreNotes].sort((a, b) => b.points - a.points).map(note =>
        <li key={note.text} data-good={note.points > 0}><b>{signed(note.points)}</b> {note.text}</li>)}
    </ul>}
  </div>;
}

/** 点用时看具体怎么走。没写目的地地址时只显示文字。 */
export function RouteLink({ row, place, catalog, name, children }: {
  row: Rental; place: "office" | "work" | "friend"; catalog: RentalCatalog; name: string; children: ReactNode;
}) {
  const ja = useUiLocale().locale === "ja";
  const href = routeLink(row, place, catalog);
  if (!href) return children;
  const label = ja ? `Google マップで${name}までの経路を見る` : `在谷歌地图看去${name}的路线`;
  return <a className="rent-route" href={href} target="_blank" rel="noopener noreferrer" title={label} aria-label={`${row.name} · ${label}`}>{children}</a>;
}
