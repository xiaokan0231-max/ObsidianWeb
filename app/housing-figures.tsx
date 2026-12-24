"use client";

import type { CSSProperties, ReactNode } from "react";
import { useUiLocale } from "./ui-locale";
import { fieldLabel, formatRental, placeName, scoreNames, yen } from "./housing-fields";
import { RentalIcon } from "./housing-icons";
import { parts, RouteLink, scoreGrade, signed } from "./housing-score";
import { bathTerm, entryTerm, foreignTerm, rentalMarks, rentalRooms, type RoomShape, type Term } from "../lib/housing-marks";
import { scoreLimits, type Rental, type RentalCatalog } from "../lib/housing";

/** 分值用同一把刻度，切换排序后仍能横向比较。 */
export function ScoreSeal({ row, onOpen }: { row: Rental; onOpen: () => void }) {
  const ja = useUiLocale().locale === "ja";
  const grade = scoreGrade(row.score);
  const detail = [...parts.map(key => `${scoreNames[key][ja ? 1 : 0]} ${row.scoring[key]}/${scoreLimits[key]}`),
    ...row.scoring.notes ? [`${ja ? "加点・減点" : "优缺点"} ${signed(row.scoring.notes)}`] : []].join(ja ? "、" : "，");
  return <button type="button" className="rent-score" data-grade={grade} onClick={onOpen} title={detail} aria-label={`${ja ? "おすすめ度" : "推荐分"} ${row.score} · ${row.name}`}>
    <svg aria-hidden="true" viewBox="0 0 72 72">
      <circle cx="36" cy="36" r="30" />
      <circle className="rent-ring" cx="36" cy="36" r="30" pathLength="100" strokeDasharray={`${row.score} 100`} transform="rotate(-90 36 36)" />
      <text x="36" y="45">{row.score}</text>
    </svg>
  </button>;
}

/** 三处画在同一把尺上：一节车厢 10 分钟，虚点是估计的上限。数一数车厢就能比远近。 */
const longest = 60;
const reachOf = (minutes: number) => minutes <= 20 ? "near" : minutes <= 35 ? "fair" : "far";
export function TripLanes({ row, catalog }: { row: Rental; catalog: RentalCatalog }) {
  const { locale } = useUiLocale();
  return <div className="rent-lanes">{(["office", "work", "friend"] as const).map(key => {
    const trip = row[key], name = placeName(key, catalog, locale), icon = catalog[`${key}Icon`];
    const from = Math.min(longest, trip?.min ?? 0), to = Math.min(longest, trip?.max ?? 0);
    const lane = <span className="rent-lane">
      <span className="rent-face" aria-hidden="true">{icon ?? <RentalIcon name={key} />}</span><span>{name}</span>
      {trip ? <><i className="rent-track"><i className="rent-run" data-mode={trip.mode} style={{ "--from": from, "--more": to - from } as CSSProperties} />
        {trip.mode !== "电车" && <RentalIcon name={trip.mode === "步行" ? "walk" : "ride"} size={16} />}</i>
        <span className="rent-duration"><strong>{trip.min}–{trip.max}</strong><small>分</small></span></> : <small className="rent-no-trip">{locale === "ja" ? "未確認" : "没查过"}</small>}
    </span>;
    return <div key={key} data-reach={trip && reachOf(trip.min)}>{trip ? <RouteLink row={row} place={key} catalog={catalog} name={name}>{lane}</RouteLink> : lane}</div>;
  })}</div>;
}

/** 朝向：太阳停在哪边，窗就朝哪边。正北晒不到，画成灰的。 */
const turns: Record<string, number> = { 北: 0, 东北: 45, 东: 90, 东南: 135, 南: 180, 西南: 225, 西: 270, 西北: 315 };
function Compass({ facing }: { facing: string }) {
  const { locale } = useUiLocale();
  const side = /^[东西南北]{1,2}/.exec(facing)?.[0];
  // 日文房源常用「南西」「北东」的顺序，保留原文，只统一指针角度。
  const turn = side ? turns[side] ?? turns[side.split("").reverse().join("")] : undefined;
  const angle = (turn ?? 0) * Math.PI / 180, x = 25 + 19 * Math.sin(angle), y = 25 - 19 * Math.cos(angle);
  return <span className="rent-compass" role="img" title={(locale === "ja" ? "向き：" : "朝向：") + facing} aria-label={(locale === "ja" ? "向き " : "朝向 ") + facing}>
    <svg aria-hidden="true" viewBox="0 0 50 50" width="50" height="50">
      <circle cx="25" cy="25" r="17" data-unsure={turn === undefined || /推断/.test(facing)} />
      {turn !== undefined && <g data-cold={turn === 0} transform={`translate(${(x - 9).toFixed(1)} ${(y - 9).toFixed(1)})`}><circle cx="9" cy="9" r="9" className="rent-sky" /><RentalIcon name="sun" size={18} /></g>}
      <text x="25" y="29.5">{side ? locale === "ja" ? side.replace("东", "東") : side : "?"}</text>
    </svg>
  </span>;
}

/** 几楼：亮灯的那一层。不知道全楼几层时，上面画虚线；写明是顶层的才盖屋顶。 */
function Tower({ row }: { row: Rental }) {
  const { locale } = useUiLocale();
  const floors = (String(row.floor).match(/\d+/g) ?? []).map(Number), sure = floors.length === 1, top = Math.max(1, ...floors);
  const levels = Math.max(6, top), high = 42 / levels, y = (level: number) => 43 - high * level;
  const roof = sure && /(?<![不非]|不是)顶[层楼]/.test([row.roomNotes, row.merit, ...(row.scoreNotes ?? []).map(note => note.text)].join());
  const label = formatRental(row, "floor", locale).replace(" ", ""), wide = label.length > 3 ? 54 : 32;
  return <svg aria-hidden="true" viewBox={`-2 -5 ${42 + wide} 50`} width={42 + wide} height="50">
    {sure && <path className="rent-beam" d={`M38 ${y(top)} ${40 + wide} -4v48L38 ${y(top - 1)}Z`} />}
    {Array.from({ length: levels }, (_, i) => i + 1).map(level => {
      const lit = floors.includes(level);
      return level > top ? !roof && <path key={level} className="rent-above" d={`M1 ${y(level)}h36v${high}M1 ${y(level)}v${high}`} />
        : <g key={level} data-lit={lit ? sure ? "true" : "maybe" : undefined}>
          <rect x="1" y={y(level)} width="36" height={high} /><path d={`M6 ${y(level) + high * .3}h6v${high * .4}h-6ZM16 ${y(level) + high * .3}h6v${high * .4}h-6ZM26 ${y(level) + high * .3}h6v${high * .4}h-6Z`} />
        </g>;
    })}
    {roof && <path className="rent-roof" d={`M-1.5 ${y(top)}l5-5h31l5 5Z`} />}
    <text x={39 + wide / 2} y="25">{label}</text>
  </svg>;
}

/** 多大、几间能睡：地板按面积和帖数画，每张卡片同一个比例，一张床正好占一帖。 */
const matArea = 1.62;
type RoomCell = { room: RoomShape; at: number; width: number; second: boolean };
function floorPlan(row: Rental) {
  const rooms = rentalRooms(row), inside = rooms.filter(room => room.kind !== "loft"), lofts = rooms.filter(room => room.kind === "loft");
  const mats = (list: RoomShape[], blank = 0) => list.reduce((sum, room) => sum + (room.size ?? blank), 0);
  // 卡片最窄时留给地板的宽度。特别大的房子才缩小比例。
  const unit = Math.min(4.6, (205 - lofts.length * 14) / (Math.max(row.area, mats(inside) * matArea) + mats(lofts, 3.5) * matArea));
  const mat = unit * matArea, whole = Math.max(row.area * unit, mats(inside) * mat), blank = inside.filter(room => !room.size).length;
  let at = 0, beds = 0;
  const cells = rooms.map((room): RoomCell => {
    if (room.kind === "loft") at = Math.max(at, whole) + 14;
    // 没写大小的占剩下的三分之二，总得留点地方给厨房和浴室。
    const width = room.kind === "loft" ? (room.size ?? 3.5) * mat : room.size ? room.size * mat : (whole - mats(inside) * mat) * .66 / blank;
    const cell = { room, at, width, second: room.bed && beds++ > 0 };
    at += width;
    return cell;
  });
  return { cells, whole, used: cells.reduce((end, cell) => cell.room.kind === "loft" ? end : cell.at + cell.width, 0), end: Math.max(at, whole) };
}
function Room({ room, at, width, second }: RoomCell) {
  // 窄的房间床横着放，数字挪到上面。
  const lie = width < 43, kitchen = room.kind === "kitchen", step = kitchen ? 9 : 6;
  const horizontal = Array.from({ length: 36 / step - 1 }, (_, i) => `M0 ${(i + 1) * step}h${width}`).join("");
  const lines = kitchen ? horizontal + Array.from({ length: Math.ceil(width / step) }, (_, i) => `M${i * step} 0v36`).join("") : horizontal;
  return <svg x={at + 1} y="1" width={Math.max(0, width)} height="36" data-kind={room.kind} data-blank={!room.size}>
    <rect width="100%" height="36" />{room.size && <path d={lines} />}
    {room.bed && <g className="rent-bed" data-second={second} transform={lie ? "translate(4 33) rotate(-90)" : "translate(4 6)"}><rect width="12" height="24" rx="2" /><rect x="2" y="2" width="8" height="5" rx="1.5" /><path d="M0 9.5h12V22a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2Z" /></g>}
    <text x={(width + (room.bed && !lie ? 16 : 0)) / 2} y={room.bed && lie ? 15 : 22.5}>{room.size ?? "?"}</text>
  </svg>;
}
const bathIcon = (row: Rental) => row.scoreNotes?.some(note => /只有淋浴/.test(note.text)) ? "shower" : "tub";
const structures: Record<string, [string, string]> = { 钢骨: ["钢骨", "鉄骨"], 重钢骨: ["重钢", "重鉄"], 轻钢: ["轻钢", "軽鉄"], 轻钢骨: ["轻钢", "軽鉄"] };
export function HomeFigure({ row }: { row: Rental }) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const { cells, whole, used, end } = floorPlan(row), rest = whole - used;
  const code = /^\d?[SLDKR]+/.exec(row.layout)?.[0];
  const label = [formatRental(row, "floor", locale), row.year > 0 && `${row.year} 年`, row.structure, `${row.area} ㎡`, row.layout, row.twoRooms].filter(Boolean).join(ja ? "、" : "，");
  return <div className="rent-home">
    <span role="img" aria-label={label} title={label}>
      <span><Tower row={row} /><small>{[row.year || "", structures[row.structure]?.[ja ? 1 : 0] ?? row.structure].join(" ")}</small></span>
      <span><svg aria-hidden="true" className="rent-floor" viewBox={`0 0 ${end + 2} 38`} width={end + 2} height="38">
        <rect className="rent-rest" x="1" y="1" width={whole} height="36" />
        {rest > 24 && <g transform={`translate(${used + rest / 2 - 8} 10)`}><RentalIcon name={bathIcon(row)} /></g>}
        {cells.map((cell, i) => <Room key={i} {...cell} />)}
        {cells.map(({ room, at, width }, i) => room.kind === "loft" ? <path key={i} className="rent-ladder" d={`M${at - 9} 1v36m6-36v36m-6-30h6m-6 6h6m-6 6h6m-6 6h6m-6 6h6M${at + 1} 1h${width}v36h-${width}Z`} />
          : at + width < whole - 1 && <path key={i} className="rent-wall" d={`M${at + width + 1} 1v10m0 16v10`} />)}
        <rect className="rent-wall" x="1" y="1" width={whole} height="36" />
      </svg><small><b>{row.area}㎡</b> {code}</small></span>
    </span>
    <Compass facing={row.facing} />
  </div>;
}

/** 一枚硬币一万，旗子插在预算那里，多出来的是红的。右边那摞是签约要拿出的现金，一层十万。 */
export function MoneyFigure({ row, budget }: { row: Rental; budget: number }) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const cost = row.fixed / 1e4, limit = budget / 1e4, coins = Math.ceil(Math.max(cost, limit)), gap = Math.min(11.5, 150 / coins), r = gap * .4;
  // 零头不到两万时不另画一层，那一小截认不出是钞票。
  const layers = Math.max(1, Math.ceil(row.upfront / 1e5 - .2)), step = Math.min(6.2, 36 / layers);
  function fee(key: "deposit" | "keyMoney") {
    const months = key === "deposit" ? "depositMonths" : "keyMonths";
    const label = fieldLabel(key, locale), cash = yen(row[key]), duration = formatRental(row, months, locale);
    // 一个月、半个月沿用月数。反算出的零碎月数直接报整笔金额。
    const text = !row[key] ? "0" : Number.isInteger(row[months] * 2) ? duration : cash;
    return <span title={`${label} ${cash} · ${duration}`} data-free={!row[key]}>{label}<b>{text}</b></span>;
  }
  return <div className="rent-money">
    <div data-over={row.fixed > budget} title={ja ? `月額固定費 ${yen(row.fixed)}、予算 ${yen(budget)}` : `每月固定 ${yen(row.fixed)}，预算 ${yen(budget)}`}>
      <p><strong>{yen(row.fixed)}</strong>{fieldLabel("fixed", locale)}</p>
      {coins <= 24 && <svg aria-hidden="true" viewBox={`0 0 ${coins * gap + 12} 15`} width={coins * gap + 12} height="15">
        {Array.from({ length: coins }, (_, i) => {
          const over = i >= limit, full = Math.max(0, Math.min(1, cost - i)), x = i * gap + (over ? 8 : 0);
          return <g key={i} data-over={over}><circle cx={x + r + .5} cy="8.5" r={r} data-empty={!full} /><svg x={x} y="0" width={(r * 2 + 1) * full} height="15"><circle cx={r + .5} cy="8.5" r={r} className="rent-coin" /><path d={`M${r + .5} 6.3v4.4`} /></svg></g>;
        })}
        <path className="rent-flag" d={`M${Math.min(coins, limit) * gap + 1} 14V1l5.5 2.3-5.5 2.3`} />
      </svg>}
    </div>
    <div title={(ja ? "初期費用の目安 " : "签约时大约要付 ") + yen(row.upfront)}>
      <svg aria-hidden="true" viewBox="0 0 40 40" width="40" height="40">{Array.from({ length: layers }, (_, i) => {
        const width = 34 * Math.min(1, row.upfront / 1e5 - i);
        return <g key={i} transform={`translate(${1 + i % 2 * 2} ${(34 - i * step).toFixed(1)})`}><rect width={width} height="5" rx="1" />{width > 21 && <path d="M14 0h6v5h-6Z" />}</g>;
      })}</svg>
      <p>{ja ? "初期" : "签约"}<strong>{Math.round(row.upfront / 1e4)}</strong>万</p>
      <p>{fee("deposit")}{fee("keyMoney")}</p>
    </div>
  </div>;
}

/** 页脚的图例：一节、一枚、一层各是多少，数一数就是数字。 */
export function Legend() {
  const ja = useUiLocale().locale === "ja";
  return <span className="rent-legend">
    <span><svg aria-hidden="true" width="26" height="14"><rect width="26" height="14" rx="3" /><path d="M4 3.5h4v4.5H4ZM11 3.5h4v4.5h-4ZM18 3.5h4v4.5h-4Z" fill="#fff" /></svg>10 {ja ? "分" : "分钟"}</span>
    <span><svg aria-hidden="true" width="12" height="12"><circle cx="6" cy="6" r="5.5" className="rent-coin" /><path d="M6 3.5v5" stroke="#fff" strokeWidth="1.4" /></svg>1 {ja ? "万円" : "万"}</span>
    <span><svg aria-hidden="true" width="30" height="8"><rect x="1" y="1" width="28" height="6" rx="1" className="rent-bill" /><path d="M12 1h6v6h-6Z" /></svg>10 {ja ? "万円" : "万"}</span>
  </span>;
}

/** 能不能租下：打勾是可以，对话框是有条件或要商量，虚线加问号是没写。三种除了图还各配几个字，光靠颜色分不清。 */
function TermFigure({ state, children, wide }: { state: Term["state"]; children: ReactNode; wide?: boolean }) {
  const [x, y] = wide ? [22, 15] : [34, 21];
  return <svg aria-hidden="true" viewBox={wide ? "0 0 44 30" : "7 0 37 30"} width={wide ? 44 : 37} height="30">
    <g strokeDasharray={state === "ask" ? "3 3" : undefined}>{children}</g>
    {state === "yes" && <g className="rent-yes"><circle cx={x} cy={y} r="7" /><path d={`m${x - 3} ${y} 2.2 2.4 3.8-4.4`} /></g>}
    {state === "talk" && <g className="rent-talk"><path d={`M${x - 7} ${y - 7}h15v10.5h-7l-4 4v-4h-4Z`} /><path d={`M${x - 3} ${y - 1.8}h.01M${x + .5} ${y - 1.8}h.01M${x + 4} ${y - 1.8}h.01`} /></g>}
    {state === "ask" && <g className="rent-ask"><circle cx={x} cy={y} r="7.5" /><path d={`M${x - 2.4} ${y - 1.8}a2.4 2.4 0 1 1 3.4 2.4c-.7.4-1 .7-1 1.4m0 2v.1`} /></g>}
  </svg>;
}
const tub = (x: number) => <path d={`M${x} 16h15v2.5a4.5 4.5 0 0 1-4.5 4.5h-6a4.5 4.5 0 0 1-4.5-4.5ZM${x + 2.5} 16V9.5a2 2 0 0 1 4 0`} />;
const toilet = (x: number) => <path d={`M${x} 7h4v7h-4ZM${x} 14h10.5c0 3-1.8 4.7-4.5 5v4h-4v-4.2c-1.3-.8-2-2.3-2-4.8Z`} />;
export function Terms({ row }: { row: Rental }) {
  const ja = useUiLocale().locale === "ja";
  const foreign = foreignTerm(row.foreign), bath = bathTerm(row.bath), entry = entryTerm(row.entry);
  const dated = /\d+月/.test(entry.zh), third = ["上旬", "中旬", "下旬"].findIndex(part => entry.zh.endsWith(part));
  const items: [Term, string, ReactNode][] = [
    [foreign, (ja ? "外国籍：" : "外籍：") + row.foreign, <TermFigure key="foreign" state={foreign.state}><path d="M11 2h17a2 2 0 0 1 2 2v22a2 2 0 0 1-2 2H11Z" /><path d="M20.5 7a5 5 0 1 0 .01 0ZM15.5 12h10M20.5 7c-2.6 3-2.6 7 0 10 2.6-3 2.6-7 0-10M16 22.5h9" strokeWidth="1.3" strokeDasharray="none" /></TermFigure>],
    // 两间分开画两个框，一体的画一个框，比字先看懂。
    [bath, (ja ? "風呂・トイレ：" : "浴厕：") + row.bath, bath.state === "yes" ? <svg key="bath" aria-hidden="true" viewBox="0 0 44 30" width="44" height="30"><path d="M1 2h20v26H1ZM24 2h19v26H24Z" />{bathIcon(row) === "tub" ? tub(3.5) : <g transform="translate(3 7)"><RentalIcon name="shower" size={16} /></g>}{toilet(29)}</svg>
      : <TermFigure key="bath" state={bath.state} wide><path d="M3 2h38v26H3Z" />{bath.state === "one" && <>{tub(6.5)}{toilet(26.5)}</>}</TermFigure>],
    [entry, (ja ? "入居：" : "入住：") + row.entry, <TermFigure key="entry" state={entry.state}>{dated
      ? <><path d="M9 4h25v24H9ZM9 10h25M15.5 1.5V6M27.5 1.5V6" />{third >= 0 && [0, 1, 2].map(i => <path key={i} d={`M13 ${14.4 + i * 4.8}h17`} className={i === third ? "rent-then" : "rent-else"} />)}</>
      : <path d="M9 28V3h15v25M6 28h26M24 5l6.5 3v20M20.4 15.5v1" />}</TermFigure>],
  ];
  return <ul className="rent-terms">{items.map(([term, tip, art]) => <li key={tip} data-state={term.state} title={tip}>{art}<span>{ja ? term.ja : term.zh}</span></li>)}</ul>;
}

/** 优点是绿圆贴纸，要留意的是橙方牌，扣六分以上的是红牌。放不下时先舍优点：漏看一条坏处的代价更大。 */
export function Marks({ row, onMore }: { row: Rental; onMore: () => void }) {
  const ja = useUiLocale().locale === "ja";
  // 押金、礼金不用付，签约那一行已经画成金币了。
  const told = [!row.depositMonths && "免押金", !row.keyMonths && "免礼金", !row.depositMonths && !row.keyMonths && "押礼全免"];
  const all = rentalMarks(row).filter(mark => !told.includes(mark.zh)), bad = all.filter(mark => !mark.good).slice(0, 4), good = all.filter(mark => mark.good).slice(0, 5 - bad.length);
  const more = all.length - good.length - bad.length;
  return all.length > 0 && <ul className="rent-marks">
    {[...good, ...bad].map(mark => <li key={mark.zh} data-good={mark.good} data-heavy={mark.points <= -6} title={[mark.points && signed(mark.points), mark.text].filter(Boolean).join(" ")}><i><RentalIcon name={mark.icon} size={15} /></i>{ja ? mark.ja : mark.zh}</li>)}
    {more > 0 && <li><button type="button" onClick={onMore} aria-label={ja ? `ほか ${more} 件を詳細で見る` : `还有 ${more} 条，看详情`}>+{more}</button></li>}
  </ul>;
}
