"use client";

import "./styles/housing-space.css";
import { PanoramaView } from "./housing-panorama-view";
import { panoramaPoints } from "./housing-panorama";
import "./styles/housing-panorama.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { useUiLocale } from "./ui-locale";
import { RentalDialog } from "./housing-dialog";
import { photoUrl } from "./housing-fields";
import { SpaceStage, type Sight } from "./housing-space-stage";
import { conflicts, footprint, furnitureSizes, validFurniture, validSpace, type Furniture, type FurnitureKind, type RentalSpace, type SpaceRoom } from "../lib/housing-space";
import type { Rental } from "../lib/housing";

const names: Record<FurnitureKind, [string, string]> = {
  bed: ["单人床", "シングルベッド"], double: ["双人床", "ダブルベッド"], futon: ["被褥", "布団"], desk: ["书桌", "デスク"], chair: ["椅子", "椅子"],
  table: ["餐桌", "食卓"], sofa: ["沙发", "ソファ"], wardrobe: ["衣柜", "洋服だんす"], shelf: ["书架", "本棚"], fridge: ["冰箱", "冷蔵庫"], washer: ["洗衣机", "洗濯機"],
};
const problems = {
  wall: ["伸进墙里了", "壁にぶつかる"], ceiling: ["比天花板高", "天井より高い"], fixture: ["压到固定设备", "設備にぶつかる"], step: ["跨在台阶上", "段差にかかる"], furniture: ["和别的家具重叠", "他の家具と重なる"], door: ["挡住门口", "出入口をふさぐ"],
};

/** 摆法只是试摆，跟收藏一样存在浏览器里，不写回笔记。 */
const storageKey = "echo:housing-space:v1";
function saved(url: string): Furniture[] | undefined {
  try {
    const items = JSON.parse(localStorage.getItem(storageKey) || "{}")[url];
    return Array.isArray(items) && items.every(validFurniture) ? items : undefined;
  } catch { return undefined; }
}
function store(url: string, items: Furniture[] | undefined) {
  try { localStorage.setItem(storageKey, JSON.stringify({ ...JSON.parse(localStorage.getItem(storageKey) || "{}"), [url]: items })); } catch { /* 存不下时只在这次有效 */ }
}

const span = (room: SpaceRoom, scale: number) => [0, 1].map(axis => {
  const values = room.outline.map(p => p[axis]);
  return ((Math.max(...values) - Math.min(...values)) / scale).toFixed(1);
}).join(" × ");

type Walk = { row: Rental; onClose: () => void; onPhoto: (row: Rental, photo: number) => void };

/** 房间数据一套十几 KB，点开这一套才取。 */
export default function HousingSpace(props: Walk) {
  const { row, onClose } = props, { rank } = row, ja = useUiLocale().locale === "ja";
  // 只认打开时的那份：笔记重新读取会换一个内容相同的新对象，不该把人送回起点。
  const [files] = useState(() => (row.photos ?? []).map(photo => photo.file));
  const [space, setSpace] = useState<RentalSpace | null>();
  useEffect(() => {
    let live = true;
    fetch("/api/housing/space?rank=" + rank).then(response => response.ok ? response.json() as Promise<RentalSpace> : null).catch(() => null)
      .then(value => { if (live) setSpace(value && validSpace(value, files) ? value : null); });
    return () => { live = false; };
  }, [rank, files]);
  if (space) return <Rooms {...props} space={space} />;
  return <RentalDialog title={row.name} compact onClose={onClose}>
    {space === null ? <p className="rent-status" role="alert">{ja ? "部屋のデータを読めません。写真を差し替えた場合は作り直しが必要です。" : "这套的房间数据读不出来。先确认 Obsidian 开着；换过照片的话要重新搭一次。"}</p>
      : <p className="rent-status" role="status">{ja ? "部屋を準備しています…" : "正在搭房间…"}</p>}
  </RentalDialog>;
}

function Rooms({ row, space, onClose, onPhoto }: Walk & { space: RentalSpace }) {
  const ja = useUiLocale().locale === "ja";
  const lang = ja ? 1 : 0;
  const host = useRef<HTMLDivElement>(null);
  const arrow = useRef<SVGGElement>(null);
  const stage = useRef<SpaceStage>(null);
  const [items, setItems] = useState<Furniture[]>(() => saved(row.url) ?? space.furniture ?? []);
  const [selected, setSelected] = useState<number | null>(null);
  const [doors, setDoors] = useState(() => space.openings.map(o => o.open));
  const [sight, setSight] = useState<Sight>();
  const [above, setAbove] = useState(false);
  const panoramas = useMemo(() => panoramaPoints(space), [space]);
  const [panoramic, setPanoramic] = useState(true);
  const reconstructed = "reconstruction" in space && !!space.reconstruction;
  const [marks, setMarks] = useState(!reconstructed);
  const [failed, setFailed] = useState(false);
  const label = ja ? "室内を歩く" : "进屋走走";

  // 舞台自己管状态，页面只听它说。换语言时不必重建整个房间。
  const first = useRef({ items, label });
  useEffect(() => {
    let made: SpaceStage;
    try {
      made = new SpaceStage(host.current!, first.current.label, space, first.current.items, file => photoUrl({ file }), {
        onMove(x, y, turn, high) {
          arrow.current?.setAttribute("transform", `translate(${x} ${y}) rotate(${-turn * 180 / Math.PI})`);
          arrow.current?.setAttribute("opacity", high ? "0.35" : "1");
        },
        onSight: setSight, onDoors: setDoors, onSelect: setSelected, onAbove: setAbove,
        onFurniture(next) { first.current.items = next; setItems(next); store(row.url, next); },
      });
    } catch { queueMicrotask(() => setFailed(true)); return; }
    stage.current = made;
    return () => { stage.current = null; made.dispose(); };
  }, [space, row.url]);

  const live = useMemo(() => ({ ...space, openings: space.openings.map((o, i) => ({ ...o, open: doors[i] })) }), [space, doors]);
  const clashes = items.map((_, i) => conflicts(live, items, i));
  const item = selected === null ? undefined : items[selected];
  const passages = space.openings.flatMap((o, i) => o.open ? [doors[i]] : []);
  if (failed && panoramas.length) return <PanoramaView points={panoramas} space={space} title={row.name}
    ja={ja} onClose={onClose} onPhoto={file => {
      const i = row.photos?.findIndex(p => p.file === file);
      if (i !== undefined && i >= 0) onPhoto(row,i);
    }} />;
  const photo = sight?.photo && row.photos?.findIndex(p => p.file === sight.photo!.file);
  const plan = row.photos!.find(p => p.file === space.plan)!;
  const [planWidth, planHeight] = space.planSize;

  return <RentalDialog title={`${row.name} · ${label}`} onClose={onClose}>
    <div className="rent-space">
      <div className="rent-space-view" ref={host}>
        {failed ? <p role="alert">{ja ? "この環境では 3D 表示を開けません。" : "这个浏览器打不开三维画面，请换一个浏览器或打开硬件加速。"}</p> : <>
          <p className="rent-space-keys">{above ? ja ? "ドラッグで回転、ホイールで拡大縮小。床を押すとそこに立つ" : "拖动旋转，滚轮缩放，点地板就站到那里"
            : ja ? "W A S D で移動、ドラッグで見回す、床を押すと歩く。扉は押すと開閉" : "W A S D 走动，拖动转头，点地板走过去，点门开关"}</p>
          {!above && sight && <p className="rent-space-sight" data-source={sight.source}>
            {panoramas.length > 0 && sight.generated ? <>
              <select className="panorama-picker" aria-label={ja ? "360°の視点へ移動" : "切换全景机位"}
                value="" onChange={e => {
                  const index = Number(e.currentTarget.value);
                  setPanoramic(true);
                  stage.current?.setPanorama(true, index);
                }}>
                <option value="" disabled>{sight.panorama === undefined ? ja ? "AI 補完" : "AI 补全" : "AI 360° · " + panoramas[sight.panorama].label[ja ? 1 : 0]}</option>
                {panoramas.map((point,i) => <option key={i} value={i}>{point.label[ja ? 1 : 0]}</option>)}
              </select>
              <button type="button" onClick={() => {
                setPanoramic(!panoramic);
                stage.current?.setPanorama(!panoramic);
              }}>{panoramic ? ja ? "3D に戻る" : "看模型" : ja ? "360° 表示" : "看全景"}</button>
            </> : sight.generated ? ja ? "AIで室内を再現 · 眺望はイメージ" : "AI 补全 · 窗景为示意"
              : sight.source === "own" ? ja ? "正面：この部屋の写真" : "正前方：这间房的照片"
              : sight.source === "other" ? ja ? "正面：同じ建物の別の部屋の写真" : "正前方：借用同楼另一间的照片"
                : ja ? "正面：写真なし、間取り図から作成" : "正前方：没有照片，按户型图补的"}
            {photo !== undefined && photo >= 0 && <button type="button" onClick={() => onPhoto(row, photo)}>{ja ? "元の写真" : "看原照片"}</button>}
          </p>}
        </>}
      </div>
      <aside>
        <svg className="rent-space-plan" viewBox={`0 0 ${planWidth} ${planHeight}`} role="img" aria-label={ja ? "間取り図。押すとそこに移動" : "户型图，点哪里就站到哪里"} onClick={event => {
          const box = event.currentTarget.getScreenCTM();
          if (!box) return;
          const spot = new DOMPoint(event.clientX, event.clientY).matrixTransform(box.inverse());
          stage.current?.stand(spot.x, spot.y);
        }}>
          <image href={photoUrl(plan)} width={planWidth} height={planHeight} />
          {items.map((piece, i) => {
            const [x0, y0, x1, y1] = footprint(piece, space.scale);
            return <rect key={i} x={x0} y={y0} width={x1 - x0} height={y1 - y0} data-clash={clashes[i].length > 0} data-selected={i === selected} />;
          })}
          <g ref={arrow}><path d="M0 0 -26 -58 A64 64 0 0 1 26 -58Z" /><circle r="11" /></g>
        </svg>
        <div className="rent-space-rooms" role="group" aria-label={ja ? "部屋へ移動" : "去哪间"}>
          {space.rooms.map(room => room.view && <button type="button" key={room.id} onClick={() => stage.current?.stand(...room.view!)}>
            {room.name}<small>{span(room, space.scale)} m</small>
          </button>)}
        </div>
        <div className="rent-space-switches">
          <button type="button" aria-pressed={above} onClick={() => stage.current?.setAbove(!above)}>{ja ? "上から見る" : "俯视"}</button>
          <button type="button" aria-pressed={marks} title={ja ? "黄色は別の部屋の写真、斜線は写真なし" : "黄色是借用同楼另一间的照片，斜线是没有照片"}
            onClick={() => { setMarks(!marks); stage.current?.setMarks(!marks); }}>{reconstructed && marks ? ja ? "AI再現に戻る" : "恢复 AI 补全" : ja ? "写真の出所を表示" : "标出照片来源"}</button>
          <button type="button" onClick={() => stage.current?.setDoors(!passages.some(Boolean))}>{passages.some(Boolean) ? ja ? "扉を閉める" : "关上房门" : ja ? "扉を開ける" : "打开房门"}</button>
        </div>
        <section>
          <h3>{ja ? "家具を置く" : "摆家具"}
            {items.length > 0 && <button type="button" onClick={() => stage.current?.replace([])}>{ja ? "すべて消す" : "清空"}</button>}</h3>
          {item ? <div className="rent-space-piece">
            <p><strong>{names[item.kind][lang]}</strong>
              <span role="status" data-clash={clashes[selected!].length > 0}>{clashes[selected!].length ? clashes[selected!].map(key => problems[key][lang]).join(ja ? "、" : "，") : ja ? "図面上は置ける" : "按图纸放得下"}</span></p>
            <div>{([ja ? "幅" : "宽", ja ? "奥行" : "深", ja ? "高さ" : "高"]).map((name, axis) => <label key={axis}>{name}
              <input key={`${selected} ${item.size[axis]}`} type="number" min={5} max={300} step={1} defaultValue={Math.round(item.size[axis] * 100)}
                onBlur={event => {
                  const value = Number(event.currentTarget.value) / 100;
                  if (!(value >= 0.05 && value <= 3)) { event.currentTarget.value = String(Math.round(item.size[axis] * 100)); return; }
                  if (value !== item.size[axis]) stage.current?.edit(selected!, { size: item.size.map((n, i) => i === axis ? value : n) as Furniture["size"] });
                }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>)}<span>cm</span></div>
            <div><button type="button" onClick={() => stage.current?.rotate()}>{ja ? "回す" : "转 90 度"}</button>
              <button type="button" onClick={() => stage.current?.remove()}>{ja ? "外す" : "拿走"}</button></div>
          </div> : <p>{ja ? "押すと目の前に置く。画面の中でドラッグして動かし、押すと寸法を変えられる。" : "点一件放到眼前，在画面里拖动。点中后可以改尺寸、转方向。"}</p>}
          <div className="rent-space-pieces">{(Object.keys(names) as FurnitureKind[]).map(kind =>
            <button type="button" key={kind} onClick={() => stage.current?.add(kind, furnitureSizes[kind])}>{names[kind][lang]}</button>)}</div>
        </section>
        <p className="rent-space-margin">{space.margin}</p>
      </aside>
    </div>
  </RentalDialog>;
}
