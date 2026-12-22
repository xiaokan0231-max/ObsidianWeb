"use client";

import { useEffect, useRef, useState } from "react";
import { useUiLocale } from "./ui-locale";
import { dayName, fieldLabel, formatRental, photoName, photoUrl, placeName, yen } from "./housing-fields";
import { RentalDialog, SourceLink } from "./housing-dialog";
import { RentalScoreParts, RouteLink } from "./housing-score";
import { photoKinds, type Rental, type RentalCatalog, type RentalPhoto } from "../lib/housing";

/** 图读不到时留一句话，不留破图。 */
function Picture({ photo, alt, lazy = true }: { photo: RentalPhoto; alt: string; lazy?: boolean }) {
  const { locale } = useUiLocale();
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="rent-photo-missing">{photoName(photo.kind, locale)} · {locale === "ja" ? "読み込めません" : "读取失败"}</span>;
  // 本机私有附件，不经过图片优化服务。
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={photoUrl(photo)} alt={alt} loading={lazy ? "lazy" : undefined} decoding="async" onError={() => setFailed(true)} />;
}

/** 认房只靠两张：户型图和一张实拍。没有室内照时用外观顶上。 */
function coverPhotos(photos: RentalPhoto[] = []) {
  const plan = photos.find(p => p.kind === "plan");
  const shot = photos.find(p => p.kind === "room") ?? photos.find(p => p.kind === "exterior") ?? photos.find(p => p !== plan);
  return [plan, shot].filter(p => p !== undefined);
}

export function RentalCover({ row, onOpen }: { row: Rental; onOpen: (row: Rental, photo: number) => void }) {
  const { locale } = useUiLocale();
  const photos = row.photos ?? [];
  const cover = coverPhotos(photos);
  return <div className="rent-cover" data-count={cover.length}>
    {cover.map(photo => {
      const name = photoName(photo.kind, locale);
      return <button type="button" key={photo.file} data-kind={photo.kind} onClick={() => onOpen(row, photos.indexOf(photo))}
        aria-label={(locale === "ja" ? "拡大 " : "放大 ") + row.name + " " + name}>
        <Picture photo={photo} alt="" /><span>{name}{photo !== cover[0] && photos.length > 2 && ` · ${photos.length} ${locale === "ja" ? "枚" : "张"}`}</span>
      </button>;
    })}
    {!cover.length && <span className="rent-photo-missing">{locale === "ja" ? "画像なし" : "没有找到图片"}</span>}
  </div>;
}

export function RentalGallery({ row, start, onClose }: { row: Rental; start: number; onClose: () => void }) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  // 按类别排，左右键的顺序才和分组后的缩略图一致。
  const photos = photoKinds.flatMap(kind => row.photos?.filter(p => p.kind === kind) ?? []);
  const [index, setIndex] = useState(() => photos.indexOf(row.photos![start]));
  const thumbs = useRef<HTMLElement>(null);
  const move = (step: number) => setIndex(i => (i + step + photos.length) % photos.length);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "ArrowLeft") move(-1);
      if (event.key === "ArrowRight") move(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => { thumbs.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" }); }, [index]);
  const photo = photos[index];
  // 图多时缩略图放到右侧单独滚动，堆在下面会把大图挤没。
  const many = photos.length > 12;
  return <RentalDialog title={`${row.name} · ${photoName(photo.kind, locale)}`} compact={!many} onClose={onClose}
    tools={<a href={photo.source} target="_blank" rel="noopener noreferrer">{ja ? "元画像" : "原图"} ↗</a>}>
    <div className="rent-gallery" data-many={many}>
      <figure data-kind={photo.kind}>
        <Picture key={photo.file} photo={photo} alt={photoName(photo.kind, locale)} lazy={false} />
        {photo.note && <figcaption>{photo.note}</figcaption>}
      </figure>
      {photos.length > 1 && <nav ref={thumbs} aria-label={ja ? "画像一覧" : "全部图片"}>
        {photoKinds.map(kind => {
          const group = photos.filter(p => p.kind === kind);
          return group.length > 0 && <section key={kind}>
            <h3>{photoName(kind, locale)} <span>{group.length}</span></h3>
            {group.map(p => <button type="button" key={p.file} aria-current={p === photo} title={p.note} onClick={() => setIndex(photos.indexOf(p))}>
              <Picture photo={p} alt={photoName(kind, locale)} />
            </button>)}
          </section>;
        })}
      </nav>}
    </div>
  </RentalDialog>;
}

/** 高分档只留给前四分之一左右，都标绿就等于没标。 */
export const scoreGrade = (score: number) => score >= 73 ? "high" : score >= 62 ? "middle" : "low";
const tripScale = 60;
export function RentalTrips({ row, catalog }: { row: Rental; catalog: RentalCatalog }) {
  const { locale } = useUiLocale();
  return <dl className="rent-trips">
    {(["office", "work", "friend"] as const).map(key => {
      const trip = row[key];
      // 下限实色、上限浅色：同一条尺上一眼看出三处谁近，也看得出估计有多宽。
      return <div key={key} data-reach={!trip ? "none" : trip.min <= 20 ? "near" : trip.min <= 35 ? "fair" : "far"}>
        <dt>{placeName(key, catalog, locale)}</dt>
        <dd>{trip ? <RouteLink row={row} place={key} catalog={catalog} name={placeName(key, catalog, locale)}>
          <strong>{trip.min}–{trip.max}</strong> 分{trip.mode !== "电车" && <small> {trip.mode}</small>}
        </RouteLink> : "—"}</dd>
        {trip && <svg aria-hidden="true" viewBox="0 0 100 4" preserveAspectRatio="none">
          <rect width="100" height="4" /><rect width={Math.min(100, trip.max / tripScale * 100)} height="4" /><rect width={Math.min(100, trip.min / tripScale * 100)} height="4" />
        </svg>}
      </div>;
    })}
  </dl>;
}

/** 查过的房子在名字后面放一个放大镜，不写字：列表里要一眼分得出，又不能挤掉房名。没查过的不占位置。 */
export function SurveyMark({ row }: { row: Rental }) {
  const { locale } = useUiLocale();
  if (!row.survey) return null;
  const label = `${locale === "ja" ? "詳しく調査済み" : "已深入调查"} · ${dayName(row.survey.on, locale)}`;
  return <span className="rent-surveyed" role="img" aria-label={label} title={label}>
    <svg aria-hidden="true" width="11" height="11" viewBox="0 0 12 12"><circle cx="5" cy="5" r="3.4"/><path d="m7.6 7.6 3 3"/></svg>
  </span>;
}

/** 只有照着户型图搭过的才有，所以没有时不占位置。 */
export function WalkButton({ row, onWalk }: { row: Rental; onWalk?: (row: Rental) => void }) {
  const ja = useUiLocale().locale === "ja";
  return row.space && onWalk && <button type="button" className="rent-walk" onClick={() => onWalk(row)} aria-label={(ja ? "室内を歩く " : "进屋走走 ") + row.name}>
    {ja ? "室内を歩く" : "进屋走走"}</button>;
}

export function RentalCard({ row, catalog, budget, starred, checked, full, onStar, onCheck, onDetail, onPhoto, onWalk }: {
  row: Rental; catalog: RentalCatalog; budget: number; starred: boolean; checked: boolean; full: boolean;
  onStar: () => void; onCheck: () => void; onDetail: () => void; onPhoto: (row: Rental, photo: number) => void; onWalk?: (row: Rental) => void;
}) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const facts = [formatRental(row, "area", locale), row.layout, formatRental(row, "floor", locale), row.year > 0 && `${row.year} 年`, row.structure].filter(Boolean);
  const conditions = [
    [ja ? "外国籍" : "外籍", row.foreign], [ja ? "浴室" : "浴厕", row.bath], [ja ? "入居" : "入住", row.entry],
  ];
  return <article className="rent-card" data-status={row.status} data-selected={checked}>
    <RentalCover row={row} onOpen={onPhoto} />
    {row.found && <time className="rent-found" dateTime={row.found}>{dayName(row.found, locale)}{ja ? "に発見" : "找到"}</time>}
    <div className="rent-card-body">
      <header>
        <button type="button" className="rent-score" data-grade={scoreGrade(row.score)} onClick={onDetail}
          title={ja ? "点数の内訳を見る" : "看分数怎么来的"} aria-label={(ja ? "おすすめ度 " : "推荐分 ") + row.score + " · " + row.name}>{row.score}<small>分</small></button>
        <div>
          <h3><span>{String(row.rank).padStart(2, "0")}</span> <a href={row.url} target="_blank" rel="noopener noreferrer">{row.name}</a> <SurveyMark row={row} /></h3>
          <p>{row.station}</p>
        </div>
        {row.priority !== "待看" && <span className="rent-priority" data-status={row.status}>{row.priority}</span>}
        <button className="rent-star" aria-pressed={starred} aria-label={(ja ? "お気に入り " : "收藏 ") + row.name} onClick={onStar}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20"><path d="m10 1.8 2.5 5.1 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8Z"/></svg>
        </button>
      </header>
      <RentalTrips row={row} catalog={catalog} />
      <RentalScoreParts row={row} />
      <div className="rent-card-price">
        <p><strong data-over={row.fixed > budget}>{yen(row.fixed)}</strong> {ja ? "/ 月" : "/ 月固定"}</p>
        <span>{ja ? "初期費用" : "签约约"} {yen(row.upfront)}</span>
      </div>
      <p className="rent-card-facts">{facts.join(" · ")}{row.twoRooms && <span>{fieldLabel("twoRooms", locale)}：{row.twoRooms}</span>}</p>
      <dl className="rent-card-conditions">{conditions.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>
      {row.merit && <p className="rent-card-merit">{row.merit}</p>}
      {row.survey && <button type="button" className="rent-card-survey" onClick={onDetail}>
        {ja ? `詳しく調査済み：良い点 ${row.survey.good.length}、注意点 ${row.survey.bad.length}` : `已深入调查：优点 ${row.survey.good.length} 条，要留意 ${row.survey.bad.length} 条`}
      </button>}
      {row.verify && <p className="rent-card-verify"><b>{ja ? "要確認" : "先问"}</b>{row.verify}</p>}
      <footer>
        {row.checked && <p>{row.checked.replace(/^\d{4}-\d{2}-\d{2}/, day => dayName(day, locale))}</p>}
        <div>
          <label><input type="checkbox" checked={checked} disabled={full && !checked} onChange={onCheck} />{ja ? "比較" : "对比"}</label>
          <WalkButton row={row} onWalk={onWalk} />
          <button type="button" onClick={onDetail} aria-label={(ja ? "詳細 " : "详情 ") + row.name}>{ja ? "詳細" : "详情"}</button>
          <a href={row.map} target="_blank" rel="noopener noreferrer">{ja ? "地図" : "地图"} <span aria-hidden="true">↗</span></a>
          <SourceLink row={row} />
        </div>
      </footer>
    </div>
  </article>;
}
