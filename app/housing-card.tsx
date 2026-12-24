"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useUiLocale } from "./ui-locale";
import { dayName, guestLabel, photoName, photoUrl, siteName, updateLabel } from "./housing-fields";
import { RentalDialog } from "./housing-dialog";
import { HomeFigure, Marks, MoneyFigure, ScoreSeal, Terms, TripLanes } from "./housing-figures";
import { DoorIcon, RentalIcon, SurveyIcon, type RentalIconName } from "./housing-icons";
import { measurePhoto, measurePlan, planBox } from "./housing-plan";
import { reviewWarning } from "../lib/housing-review";
import { rentalStations, rentalStatus } from "../lib/housing-marks";
import { photoKinds, type Rental, type RentalCatalog, type RentalPhoto } from "../lib/housing";

/** 图读不到时留一句话，不留破图。 */
function Picture({ photo, alt, lazy = true, style, onLoad }: { photo: RentalPhoto; alt: string; lazy?: boolean; style?: CSSProperties; onLoad?: (img: HTMLImageElement) => void }) {
  const { locale } = useUiLocale();
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="rent-photo-missing">{photoName(photo.kind, locale)} · {locale === "ja" ? "読み込めません" : "读取失败"}</span>;
  // 本机私有附件，不经过图片优化服务。
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={photoUrl(photo)} alt={alt} style={style} loading={lazy ? "lazy" : undefined} decoding="async" onLoad={event => onLoad?.(event.currentTarget)} onError={() => setFailed(true)} />;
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
        <Picture photo={photo} alt="" style={{ objectViewBox: planBox(photo.file)?.inset } as CSSProperties} /><span>{name}{photo !== cover[0] && photos.length > 2 && ` · ${photos.length} ${locale === "ja" ? "枚" : "张"}`}</span>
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

/** 表格一行很矮，只在房名后面放图；没查过的不占位置。 */
export function SurveyMark({ row }: { row: Rental }) {
  const { locale } = useUiLocale();
  if (!row.survey) return null;
  const label = `${locale === "ja" ? "詳しく調査済み" : "已深入调查"} · ${dayName(row.survey.on, locale)}`;
  return <span className="rent-surveyed" role="img" aria-label={label} title={label}><SurveyIcon size={18} /></span>;
}

/** 写「已深查」避免用户误以为点了才开始调查。 */
function SurveyLogo({ row, onOpen }: { row: Rental; onOpen: () => void }) {
  const { locale } = useUiLocale();
  if (!row.survey) return null;
  const { on, good, bad } = row.survey;
  const label = locale === "ja" ? `詳しく調査済み · ${dayName(on, locale)}：良い点 ${good.length}、注意点 ${bad.length}`
    : `已深入调查 · ${dayName(on, locale)}：优点 ${good.length} 条，要留意 ${bad.length} 条`;
  return <button type="button" className="rent-survey-logo" onClick={onOpen} title={label} aria-label={`${label} · ${row.name}`}>
    <SurveyIcon size={15} />{locale === "ja" ? "調査済" : "已深查"}
  </button>;
}

/** 事先拍好的房间小图。还没拍的就不放，按钮照样能用。 */
export function Doll({ rank }: { rank: number }) {
  const [missing, setMissing] = useState(false);
  // 本机私有附件，不经过图片优化服务。
  // eslint-disable-next-line @next/next/no-img-element
  return !missing && <img className="rent-doll" src={"/api/housing/doll?rank=" + rank} alt="" loading="lazy" decoding="async" onError={() => setMissing(true)} />;
}

/** 卡片、表格和详情共用小入口，不占用实拍照片的位置。 */
export function WalkButton({ row, onWalk }: { row: Rental; onWalk?: (row: Rental) => void }) {
  const ja = useUiLocale().locale === "ja";
  return row.space && onWalk && <button type="button" className="rent-walk" onClick={() => onWalk(row)} aria-label={(ja ? "室内を歩く " : "进屋走走 ") + row.name}>
    <DoorIcon size={17} />{ja ? "室内を歩く" : "进屋走走"}</button>;
}

/** 有的中介站把照片补白成正方形，裁掉白边才铺得满。 */
function Shot({ photo }: { photo: RentalPhoto }) {
  const [box, setBox] = useState(() => planBox(photo.file));
  return <Picture photo={photo} alt="" style={{ objectViewBox: box?.inset } as CSSProperties} onLoad={img => { if (!box) setBox(measurePhoto(img, photo.file)); }} />;
}

/** 每类先取一张，几格照片才不会全是同一个房间。 */
const shotOrder: RentalPhoto["kind"][] = ["room", "kitchen", "bath", "exterior", "balcony", "storage", "fitting", "common"];
/** 状态有独立的一行，照片和户型图的每一处都可以点开放大。 */
function CardCover({ row, onPhoto, children }: { row: Rental; onPhoto: (row: Rental, photo: number) => void; children: ReactNode }) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const photos = row.photos ?? [], plan = photos.find(p => p.kind === "plan"), rest = photos.filter(p => p.kind !== "plan");
  const [box, setBox] = useState(() => plan && planBox(plan.file));
  const first = shotOrder.flatMap(kind => rest.find(p => p.kind === kind) ?? []);
  const shots = [...first, ...rest.filter(p => !first.includes(p))].slice(0, 4);
  const zoom = (photo: RentalPhoto) => ({
    type: "button" as const, onClick: () => onPhoto(row, photos.indexOf(photo)), title: photo.note ?? photoName(photo.kind, locale),
    "aria-label": (ja ? "拡大 " : "放大 ") + row.name + " " + photoName(photo.kind, locale),
  });
  return <div className="rent-show" data-shape={!plan ? "none" : !shots.length ? "plan" : box && box.ratio > 1.9 ? "band" : "side"} style={{ "--ratio": box?.ratio } as CSSProperties}>
    <div className="rent-card-status">{children}</div>
    <div className="rent-media">
      {plan && <button className="rent-plan" {...zoom(plan)}>
        <Picture photo={plan} alt="" style={{ objectViewBox: box?.inset } as CSSProperties} onLoad={img => { if (!box) setBox(measurePlan(img, plan.file)); }} />
      </button>}
      {shots.length > 0 && <div className="rent-shots" data-count={shots.length}>
        {shots.map((photo, i) => <button key={photo.file} {...zoom(photo)}>
          <Shot photo={photo} />{i === shots.length - 1 && photos.length > shots.length + Number(!!plan) && <span className="rent-total">{photos.length} {ja ? "枚" : "张"}</span>}
        </button>)}
      </div>}
      {!photos.length && <span className="rent-photo-missing">{ja ? "画像なし" : "没有找到图片"}</span>}
    </div>
  </div>;
}

export function RentalCard({ row, catalog, budget, starred, checked, full, fresh, showUpdate, onStar, onCheck, onDetail, onPhoto, onWalk, application }: {
  row: Rental; catalog: RentalCatalog; budget: number; starred: boolean; checked: boolean; full: boolean; fresh?: boolean; showUpdate?: boolean;
  application?: ReactNode;
  onStar?: () => void; onCheck: () => void; onDetail: () => void; onPhoto: (row: Rental, photo: number) => void; onWalk?: (row: Rental) => void;
}) {
  const { locale } = useUiLocale();
  const ja = locale === "ja";
  const warning = reviewWarning(row, ja);
  const site = siteName(row.url, locale);
  const update = showUpdate && updateLabel(row, locale);
  const status = rentalStatus(row), checkedOn = row.checked?.replace(/^\d{4}-\d{2}-\d{2}/, day => dayName(day, locale));
  const act = (icon: RentalIconName, text: string) => <><RentalIcon name={icon} size={15} />{text}</>;
  return <article className="rent-card" data-rank={row.rank} data-status={row.status} data-selected={checked}>
    {/* 换了户型图要重新量，所以按图的文件名重建。 */}
    <CardCover key={row.photos?.find(p => p.kind === "plan")?.file} row={row} onPhoto={onPhoto}>
      {update ? <time className="rent-tape" data-update="" dateTime={update.at} title={update.full} aria-label={update.full}>{update.text}</time>
        : row.found && <time className="rent-tape" dateTime={row.found} title={[dayName(row.found, locale) + (ja ? "に発見" : "找到"), checkedOn].filter(Boolean).join(ja ? "、" : "，")}>
        {fresh && <b>{ja ? "新着" : "新"}</b>}{row.found.split("-").slice(1).map(Number).join("/")}{ja ? " 発見" : " 找到"}</time>}
      <SurveyLogo row={row} onOpen={onDetail} />
      {status && !row.application?.status && <span className="rent-plate" data-tone={status.tone} title={[row.priority, checkedOn].filter(Boolean).join(ja ? "、" : "，")}>{ja ? status.ja : status.zh}</span>}
      {application}
    </CardCover>
    <div className="rent-card-body">
      <header>
        <div>
          <h3><span>{String(row.rank).padStart(2, "0")}</span><a href={row.url} target="_blank" rel="noopener noreferrer">{row.name}</a>
            {row.application?.archived && <small className="rent-outside">{ja ? "候補外" : "历史房源"}</small>}
          </h3>
          <p title={row.station}>
            <b className="rent-origin" data-source={site.toLowerCase()} title={ja ? "掲載元" : "房源来源"}>{site}</b>
            {rentalStations(row.station).map(({ name, minutes }) => <span key={name}>{name}{minutes && <><RentalIcon name="walk" size={13} />{minutes}<small>分</small></>}</span>)}
          </p>
        </div>
        <div className="rent-card-actions">
          <ScoreSeal row={row} onOpen={onDetail} />
          <WalkButton row={row} onWalk={onWalk} />
        </div>
      </header>
      <MoneyFigure row={row} budget={budget} />
      <TripLanes row={row} catalog={catalog} />
      <HomeFigure row={row} />
      {row.guestSleep && row.guestMat && <details className="rent-guest" data-fit={row.guestSleep}>
        <summary>
          <span><RentalIcon name="rooms" size={16} />{ja ? "別室で宿泊" : "临时分睡"} <strong>{guestLabel(row.guestSleep, locale)}</strong></span>
          <span>{ja ? "マット" : "地垫"} 90×190 <strong>{guestLabel(row.guestMat, locale)}</strong></span>
          <RentalIcon name="chevron" size={14} />
        </summary>
        <p>{row.guestNote}</p>
      </details>}
      <Terms row={row} />
      <Marks row={row} onMore={onDetail} />
      {warning && <button type="button" className="rent-review-warning" onClick={onDetail} title={warning}>
        <RentalIcon name="alert" size={15} /><span>{warning}</span><b>{ja ? "詳細" : "核对详情"}<RentalIcon name="chevron" size={13} /></b>
      </button>}
      <footer>
        <button type="button" aria-pressed={starred} aria-label={(ja ? "お気に入り " : "收藏 ") + row.name} disabled={!onStar} onClick={onStar}>{act("star", starred ? ja ? "保存済" : "已收藏" : ja ? "保存" : "收藏")}</button>
        <button type="button" aria-pressed={checked} disabled={full && !checked} title={full && !checked ? ja ? "比較は6件まで" : "最多对比 6 套" : undefined} aria-label={(ja ? "比較 " : "对比 ") + row.name} onClick={onCheck}>{act("compare", ja ? "比較" : "对比")}</button>
        <button type="button" aria-label={(ja ? "詳細 " : "详情 ") + row.name} onClick={onDetail}>{act("detail", ja ? "詳細" : "详情")}</button>
        <a href={row.map} target="_blank" rel="noopener noreferrer" aria-label={(ja ? "地図 " : "地图 ") + row.name}>{act("map", ja ? "地図" : "地图")}</a>
        <a href={row.url} target="_blank" rel="noopener noreferrer" title={row.url} aria-label={`${site} · ${row.name}`}>{act("source", site)}</a>
      </footer>
    </div>
  </article>;
}
