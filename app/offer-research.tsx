"use client";

import { useState, type CSSProperties } from "react";
import { prepInlineText, type PrepBlock } from "@/lib/interview-prep-doc";
import type { OfferPayKind, OfferResearch, OfferVerdict } from "@/lib/interview-prep-offer";
import { Blocks, Inlines } from "./prep-doc-render";

type Refs = { onOpenWiki: (target: string, section?: string) => void; onOpenCard: (id: string) => void };
type T = (label: string, values?: Record<string, string | number>) => string;

const PAY_GROUPS: { kind: OfferPayKind; label: string }[] = [
  { kind: "本件", label: "你拿到的岗位" },
  { kind: "同社", label: "同公司的其他岗位" },
  { kind: "前身", label: "合并前的公司" },
  { kind: "グループ", label: "同股东的兄弟公司" },
  { kind: "市場", label: "市场基准" },
];
// ◎○△ 是日本文书里评定用的记号；判定不只靠颜色区分。先列要小心的，再列查不到的。
const VERDICTS: { verdict: OfferVerdict; mark: string; label: string }[] = [
  { verdict: "注意", mark: "△", label: "要注意" },
  { verdict: "不明", mark: "？", label: "查不到" },
  { verdict: "良い", mark: "◎", label: "比一般好" },
  { verdict: "普通", mark: "○", label: "和一般差不多" },
];

const amount = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(1);

/** 年収对比：所有行共用一把尺，本件的上限画成一条贯穿各行的线，其余岗位和市场在线的哪一侧一眼可见。 */
function PayRuler({ rows, notes, refs, t }: { rows: OfferResearch["pay"]; notes: PrepBlock[]; refs: Refs; t: T }) {
  const low = Math.min(...rows.map((row) => row.min));
  const high = Math.max(...rows.map((row) => row.max));
  const step = high - low > 500 ? 100 : 50;
  const start = Math.max(0, Math.floor((low - 1) / step) * step);
  const end = Math.ceil((high + 1) / step) * step;
  const at = (value: number) => `${((value - start) / (end - start)) * 100}%`;
  const ticks = Array.from({ length: Math.round((end - start) / step) + 1 }, (_, index) => start + index * step);
  const own = rows.filter((row) => row.kind === "本件");
  const mark = own.length ? Math.max(...own.map((row) => row.max)) : null;
  return <figure className="offer-ruler" style={mark === null ? undefined : { "--offer-mark": at(mark) } as CSSProperties}>
    <figcaption>{t("年收对比")}<span>{t("单位：万日元／年")}</span></figcaption>
    <div className="offer-ruler-row offer-ruler-axis" aria-hidden="true"><span /><div className="offer-ruler-track">
      {ticks.map((tick) => <i key={tick} style={{ left: at(tick) }}>{tick}</i>)}
      {mark !== null && <b style={{ left: at(mark) }}>{t("本件上限 {n}", { n: amount(mark) })}</b>}
    </div><span /></div>
    {PAY_GROUPS.map((group) => {
      const items = rows.filter((row) => row.kind === group.kind);
      if (!items.length) return null;
      return <div className="offer-ruler-group" key={group.kind} data-kind={group.kind}>
        <h4 className="offer-ruler-row"><span>{t(group.label)}</span><div className="offer-ruler-track" /><span /></h4>
        {items.map((row, index) => {
          const value = row.min === row.max ? amount(row.min) : `${amount(row.min)}〜${amount(row.max)}`;
          return <div className="offer-ruler-row" key={index} title={`${prepInlineText(row.label)}：${value}${t("万")}`}>
            <div className="offer-ruler-name"><Inlines nodes={row.label} refs={refs} />{row.note.length > 0 && <small><Inlines nodes={row.note} refs={refs} /></small>}</div>
            <div className="offer-ruler-track">{row.min === row.max
              ? <i className="offer-ruler-dot" style={{ left: at(row.min) }} />
              : <i className="offer-ruler-band" style={{ left: at(row.min), width: `calc(${at(row.max)} - ${at(row.min)})` }} />}</div>
            <div className="offer-ruler-value">{value}</div>
          </div>;
        })}
      </div>;
    })}
    {notes.length > 0 && <div className="v2-body offer-figure-notes"><Blocks blocks={notes} refs={refs} idPrefix="offer-pay-notes" /></div>}
  </figure>;
}

/** 年收的构成：知道的部分实心，推算的部分浅色，公司没说的部分画斜线——哪一段还是空白一眼可见。 */
function PartsBar({ parts, notes, refs, t }: { parts: OfferResearch["parts"]; notes: PrepBlock[]; refs: Refs; t: T }) {
  const drawn = parts.filter((part) => part.amount !== null && part.amount > 0);
  return <figure className="offer-parts">
    <figcaption>{t("年收是怎么构成的")}<span>{t("单位：万日元／年")}</span></figcaption>
    {drawn.length > 0 && <div className="offer-parts-bar" role="img" aria-label={drawn.map((part) => `${prepInlineText(part.label)} ${part.amountText}（${part.state}）`).join("、")}>
      {drawn.map((part, index) => <i key={index} data-state={part.state} style={{ flexGrow: part.amount ?? 0 }} title={`${prepInlineText(part.label)}：${part.amountText}`}>
        <span>{prepInlineText(part.label)}</span><b>{part.amountText}</b></i>)}
    </div>}
    <ul className="offer-parts-list">{parts.map((part, index) => <li key={index} data-state={part.state}>
      <i aria-hidden="true" /><strong><Inlines nodes={part.label} refs={refs} /></strong><span className="offer-parts-amount">{part.amountText || "—"}</span>
      <em>{t(part.state === "判明" ? "已确认" : part.state === "推定" ? "推算" : "公司没说")}</em>
      {part.note.length > 0 && <p><Inlines nodes={part.note} refs={refs} /></p>}
    </li>)}</ul>
    {notes.length > 0 && <div className="v2-body offer-figure-notes"><Blocks blocks={notes} refs={refs} idPrefix="offer-parts-notes" /></div>}
  </figure>;
}

/** 与一般公司的对比：先给四种判定各有几项，再逐项把「这家公司」和「一般」并排。 */
function CompareBoard({ rows, notes, refs, t }: { rows: OfferResearch["compare"]; notes: PrepBlock[]; refs: Refs; t: T }) {
  const [only, setOnly] = useState<OfferVerdict | null>(null);
  const counted = VERDICTS.map((item) => ({ ...item, rows: rows.filter((row) => row.verdict === item.verdict) })).filter((item) => item.rows.length);
  return <div className="offer-compare">
    <div className="offer-compare-tally" role="group" aria-label={t("按判定筛选")}>
      {counted.map((item) => <button type="button" key={item.verdict} data-verdict={item.verdict} aria-pressed={only === item.verdict}
        style={{ flexGrow: item.rows.length }} onClick={() => setOnly(only === item.verdict ? null : item.verdict)}>
        <i aria-hidden="true">{item.mark}</i><b>{item.rows.length}</b><span>{t(item.label)}</span></button>)}
    </div>
    <div className="offer-compare-table" role="table">
      <div className="offer-compare-row offer-compare-head" role="row"><span role="columnheader">{t("判定")}</span><span role="columnheader">{t("項目")}</span>
        <span role="columnheader">{t("这家公司")}</span><span role="columnheader">{t("一般公司")}</span><span role="columnheader">{t("依据")}</span></div>
      {counted.filter((item) => !only || item.verdict === only).flatMap((item) => item.rows.map((row, index) =>
        <div className="offer-compare-row" role="row" key={`${item.verdict}-${index}`} data-verdict={item.verdict}>
          <div role="cell" className="offer-verdict"><i aria-hidden="true">{item.mark}</i>{t(item.label)}</div>
          <div role="cell"><strong><Inlines nodes={row.label} refs={refs} /></strong></div>
          <div role="cell"><Inlines nodes={row.company} refs={refs} /></div>
          <div role="cell" className="offer-compare-typical"><Inlines nodes={row.typical} refs={refs} /></div>
          <div role="cell" className="offer-compare-basis"><Inlines nodes={row.basis} refs={refs} /></div>
        </div>))}
    </div>
    {notes.length > 0 && <div className="v2-body offer-figure-notes"><Blocks blocks={notes} refs={refs} idPrefix="offer-compare-notes" /></div>}
  </div>;
}

function ConfirmList({ title, hint, rows, who, refs }: { title: string; hint: string; rows: OfferResearch["confirm"]; who: "会社" | "本人"; refs: Refs }) {
  const items = rows.filter((row) => row.who === who);
  if (!items.length) return null;
  return <section className="offer-confirm-column" data-who={who}>
    <h4>{title}<b>{items.length}</b></h4><p>{hint}</p>
    <ol>{items.map((row, index) => <li key={index}><strong><Inlines nodes={row.label} refs={refs} /></strong>
      {row.reason.length > 0 && <span><Inlines nodes={row.reason} refs={refs} /></span>}</li>)}</ol>
  </section>;
}

export function offerResearchHasContent(research: OfferResearch) {
  return Boolean(research.intro.length || research.pay.length || research.parts.length || research.compare.length || research.confirm.length || research.others.length);
}

export default function OfferResearchView({ research, refs, t }: { research: OfferResearch; refs: Refs; t: T }) {
  const caution = research.compare.filter((row) => row.verdict === "注意").length;
  const parts = [
    research.pay.length || research.parts.length ? { id: "money", label: t("年收与构成") } : null,
    research.compare.length ? { id: "compare", label: t("和一般公司比"), count: caution } : null,
    research.confirm.length ? { id: "confirm", label: t("还要确认的"), count: research.confirm.length } : null,
    research.others.length ? { id: "others", label: t("其他发现") } : null,
  ].filter((part): part is { id: string; label: string; count?: number } => part !== null);
  const [picked, setPicked] = useState(parts[0]?.id ?? "");
  const part = parts.some((item) => item.id === picked) ? picked : parts[0]?.id;
  return <div className="offer-research">
    {research.intro.length > 0 && <div className="v2-body offer-prose offer-research-lead"><Blocks blocks={research.intro} refs={refs} idPrefix="offer-research-intro" /></div>}
    {parts.length > 1 && <div className="offer-subtabs" role="tablist" aria-label={t("调查的子模块")}>
      {parts.map((item) => <button type="button" role="tab" key={item.id} aria-selected={part === item.id} onClick={() => setPicked(item.id)}>{item.label}{item.count ? <b>{item.count}</b> : null}</button>)}
    </div>}
    {part === "money" && <div className="offer-research-money">
      {research.pay.length > 0 && <PayRuler rows={research.pay} notes={research.payNotes} refs={refs} t={t} />}
      {research.parts.length > 0 && <PartsBar parts={research.parts} notes={research.partNotes} refs={refs} t={t} />}
    </div>}
    {part === "compare" && <CompareBoard rows={research.compare} notes={research.compareNotes} refs={refs} t={t} />}
    {part === "confirm" && <div className="offer-confirm">
      <ConfirmList title={t("先问你")} hint={t("这些只有你知道。回复我之后，我再改问题和谈法。")} rows={research.confirm} who="本人" refs={refs} />
      <ConfirmList title={t("当天问公司")} hint={t("公开资料里查不到，或者查到的互相对不上。")} rows={research.confirm} who="会社" refs={refs} />
    </div>}
    {part === "others" && <div className="offer-cards">
      {research.others.map((card, index) => <article className="offer-card v2-body" key={card.title}><h3>{card.title}</h3>
        <Blocks blocks={card.blocks} refs={refs} idPrefix={`offer-research-${index}`} /></article>)}
    </div>}
  </div>;
}
