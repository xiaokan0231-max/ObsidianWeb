"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion } from "../lib/motion";
import { passBy, walkTrack, walkRoute, type WalkEye } from "./housing-panorama-motion";
import { matchViews } from "./housing-panorama-match";
import { positions } from "./housing-panorama-depth";
import { coverage, raster, type Alignment, type Pictures } from "./housing-panorama-raster";
import { RentalDialog } from "./housing-dialog";
import { panoramaSteps, type panoramaPoints } from "./housing-panorama";
import type { RentalSpace } from "../lib/housing-space";

import { photoUrl } from "./housing-fields";
import { homeLens, floorTargets, focalLength, roomPhotos, screenTargets, type Lens } from "./housing-panorama-navigation";

type Points = ReturnType<typeof panoramaPoints>;

async function localPixels(url:string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const temp = document.createElement("canvas");
  temp.width = image.width;
  temp.height = image.height;
  const ctx = temp.getContext("2d",{willReadFrequently:true})!;
  ctx.drawImage(image,0,0);
  const data=ctx.getImageData(0,0,image.width,image.height);
  temp.width=0;
  return data;
}

function imageDecoder() {
  let worker:Worker | undefined, sequence=0, disabled=false;
  const pending=new Map<number,(image?:ImageData|null)=>void>();
  function close() {
    worker?.terminate();
    worker=undefined;
    for (const resolve of pending.values()) resolve(disabled ? undefined : null);
    pending.clear();
  }
  function disable() {
    disabled=true;
    close();
  }
  async function pixels(encoded:string,format="webp",layer=false) {
    const url="data:image/"+format+";base64,"+encoded;
    if (!disabled && typeof OffscreenCanvas!=="undefined" && typeof Worker!=="undefined") {
      let image:ImageData|null|undefined;
      try {
        if (!worker) {
          worker=new Worker(new URL("./housing-panorama-decode.worker.ts",import.meta.url),{type:"module"});
          worker.onerror=worker.onmessageerror=disable;
          worker.onmessage=({data:{id,image,mask}})=>{
            if (mask) coverage.set(image,mask);
            pending.get(id)?.(image);
            pending.delete(id);
          };
        }
        const id=++sequence;
        const result=new Promise<ImageData|null|undefined>(resolve=>pending.set(id,resolve));
        worker.postMessage({id,url,layer});
        image=await result;
      } catch { disable(); }
      if (image===null) throw new DOMException("取消加载","AbortError");
      if (image) return image;
    }
    return localPixels(url);
  }
  return {pixels,close};
}

function eyeAt(point: Points[number], view:Lens) {
  const [x,height,z]=point.pose;
  return {x,height,z,yaw:view.yaw,pitch:view.pitch};
}

// 每条屏幕射线先与移动相机的深度面相交，再投回拍摄机位。视差超过可靠范围时平滑收敛。
function paint(canvas: HTMLCanvasElement, view: Lens, point: Points[number], pic: Pictures, moving: boolean,
  eye?: WalkEye, transition?:ImageData, offset?:Alignment) {
  if (!canvas.clientWidth || !canvas.clientHeight) return;
  const {focus,layer,dressed}=pic;
  const budget=moving ? 840000 : 1750000;
  const ratio=Math.min(devicePixelRatio, Math.sqrt(budget/(canvas.clientWidth*canvas.clientHeight)));
  const w=Math.max(1,Math.round(canvas.clientWidth*ratio)), h=Math.max(1,Math.round(canvas.clientHeight*ratio));
  if (canvas.width!==w || canvas.height!==h) { canvas.width=w; canvas.height=h; }
  const ctx=canvas.getContext("2d")!;
  const { pitch,zoom }=view;
  const tilt=dressed ? point.pitch : point.focus?.pitch ?? 0;
  const hdYaw=view.yaw-(point.focus?.heading ?? point.pose[3]);
  const lens=focalLength(w,h,zoom);
  if (!eye && (!layer || dressed) && focus && hdYaw===0 && pitch===tilt && Math.max(w/1.5,h)<=lens*1.421) {
    const temp=document.createElement("canvas");
    temp.width=focus.width;
    temp.height=focus.height;
    temp.getContext("2d")!.putImageData(focus,0,0);
    const height=lens*1.507108, width=height*1.5;
    ctx.drawImage(temp,(w-width)/2,(h-height)/2,width,height);
    return;
  }
  const frame=transition?.width===w && transition.height===h ? transition : ctx.createImageData(w,h);
  raster(frame,lens,view,point,pic,eye,offset);
  ctx.putImageData(frame,0,0);
  return frame;
}

async function pictures(point: Points[number], furnished:boolean, pixels:ReturnType<typeof imageDecoder>["pixels"]) {
  const staged=furnished && point.staged;
  const dressed=staged && staged.focus;
  const [sphere,focus,depth,layer,reverse] = await Promise.all([
    pixels(point.image), dressed ? pixels(dressed).catch(()=>undefined) : point.focus ? pixels(point.focus.image).catch(() => undefined) : undefined,
    pixels(staged ? staged.depth : point.depth,"png").catch(() => undefined),
    staged ? pixels(staged.image,"webp",true).catch(()=>undefined) : undefined,
    point.reverse ? pixels(point.reverse.image).catch(()=>undefined) : undefined,
  ]);
  if (depth) positions(depth,point);
  return { sphere,focus,depth,layer,reverse,dressed:!!dressed && !!focus };
}


// 只解码真正经过的机位。复用回头路上刚用过的两张图，不预读菜单上不相邻的房间。
function cachePictures(points: Points, furnished:boolean) {
  const cache = new Map<number, Promise<Pictures>>();
  const {pixels,close}=imageDecoder();
  function get(index: number) {
    const cached=cache.get(index);
    if (cached) cache.delete(index);
    const pending=cached ?? pictures(points[index],furnished,pixels);
    cache.set(index,pending);
    if (cache.size>3) cache.delete(cache.keys().next().value!);
    if (!cached) pending.catch(() => { if (cache.get(index) === pending) cache.delete(index); });
    return pending;
  }
  return {get,close(){ cache.clear(); close(); }};
}

function FloorPlan({space,points,index,ja,choose,arrow}: {
  space: RentalSpace; points: Points; index: number; ja: boolean; choose: (i: number) => void;
  arrow: React.RefObject<SVGGElement | null>;
}) {
  const corners = space.rooms.flatMap(r => r.outline);
  const xs = corners.map(p => p[0]), zs = corners.map(p => p[1]);
  const left = Math.min(...xs)-18, top = Math.min(...zs)-18;
  const width = Math.max(...xs)-left+18, height = Math.max(...zs)-top+18;
  const [x,,z] = points[index].pose;
  const scale = space.scale;
  // 视锥留在实际相机位置，只把贴得太近的按钮沿上下方向错开。
  const dots = points.map(({pose:[px,,pz]}) => ({u:(px*scale-left)/width, v:(pz*scale-top)/height}));
  const dy = dots.map(({u,v},i) => {
    const neighbor = dots.find((p,j) => j!==i && Math.hypot((p.u-u)*width,(p.v-v)*height)<30);
    return !neighbor ? 0 : v>neighbor.v || (v===neighbor.v && u>neighbor.u) ? 8 : -8;
  });
  return <div className="pano-map" style={{aspectRatio: width+"/"+height}}>
    <svg aria-hidden="true" viewBox={[left,top,width,height].join(" ")}>
      {space.rooms.map(r=><polygon key={r.id} points={r.outline.join(" ")} fill="#ecebe0" stroke="#6f8279" strokeWidth="3" />)}
      {space.openings.map(({rect:[a,b,c,d],open},i)=>open && <rect key={i} x={a-2} y={b-2} width={c-a+4} height={d-b+4} fill="#ecebe0" />)}
      <g transform={"translate("+x*scale+" "+z*scale+")"}>
        <g ref={arrow}><path d="M0 0 L-51 -53 Q0 -92 51 -53 Z" fill="#139c7960"/><path d="M0 -30 L-11 -14 L11 -14 Z" fill="#0b6553"/></g>
      </g>
    </svg>
    {points.map(({label},i)=><button key={i} type="button" title={label[ja?1:0]}
      aria-label={(ja?"移動 ":"前往 ")+label[ja?1:0]} aria-pressed={i===index} onClick={()=>choose(i)}
      style={{left:dots[i].u*100+"%",top:"calc("+dots[i].v*100+"% + "+dy[i]+"px)"}} />)}
  </div>;
}

export function PanoramaView({ points, space, title, ja, onClose, onPhoto }: {
  points: Points; space: RentalSpace; title: string; ja: boolean;
  onClose: () => void; onPhoto: (file: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const arrow = useRef<SVGGElement>(null);
  const markers = useRef<HTMLDivElement>(null);
  const [index,setIndex] = useState(0);
  const [failed,setFailed] = useState<number>();
  const [plan,setPlan] = useState(false);
  const [compare,setCompare] = useState(false);
  const [reset,setReset] = useState(0);
  const point = points[index], count = points.length;
  const photos = useMemo(() => roomPhotos(space,point), [space,point]);
  const [furnished,setFurnished] = useState(true);
  const anchors=useMemo(()=>points.concat(panoramaSteps(space)),[points,space]);
  const {get,close}=useMemo(()=>cachePictures(anchors,furnished),[anchors,furnished]);
  useEffect(()=>close,[close]);
  const held=useRef(0);
  const previous=useRef<{index:number;picture:Pictures;view:Lens;furnished:boolean}|null>(null);
  function choose(i: number) {
    if (i===index) setReset(r=>r+1);
    else setIndex(i);
  }
  const go = (offset: number) => choose((index+offset+count)%count);
  useEffect(() => {
    const el = canvas.current!;
    let stopped = false, raf = 0, timer = 0;
    const pins = markers.current!.children;
    const view = previous.current?.index===index && previous.current.furnished!==furnished ? {...previous.current.view} : homeLens(point);
    let picture: Pictures | undefined;
    let targets: ReturnType<typeof floorTargets> = [];
    function render(moving = false) {
      if (!picture || traveling) return;
      paint(el,view,point,picture,moving);
      arrow.current?.setAttribute("transform","rotate("+view.yaw*180/Math.PI+")");

      const visible = screenTargets(targets,point.pose[1],view,el.clientWidth,el.clientHeight);
      for (let i=0;i<pins.length;i++) {
        const button = pins[i] as HTMLButtonElement, p = visible.find(t=>t.index===i);
        button.hidden = !p;
        if (p) button.style.transform = "translate("+p.left+"px,"+p.top+"px) translate(-50%,-50%)";
      }
    }
    function refresh() {
      if (traveling) return;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(true); });
      clearTimeout(timer);
      timer = window.setTimeout(() => render(),110);
    }
    let traveling=false;
    const resize = new ResizeObserver(() => { if (picture && !traveling) refresh(); });
    resize.observe(el);
    function arrive() {
      if (!picture || stopped) return;
      const again=traveling && held.current!==0 && !prefersReducedMotion() && index+held.current>=0 && index+held.current<count;
      traveling=false;
      previous.current={index,picture,view,furnished};
      markers.current!.hidden=false;
      if (again) setIndex(index+held.current);
      else render();
    }
    get(index).then(next => {
      if (stopped) return;
      picture=next;
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      raf=0;
      if (next.depth) targets=floorTargets(space,points,point,next.depth,furnished);
      setFailed(undefined);
      const prev=previous.current;
      if (!prev || prev.index===index || prev.furnished!==furnished || prefersReducedMotion()) return arrive();
      const source=points[prev.index];
      const from=eyeAt(source,prev.view), to=eyeAt(point,view);
      const path=walkRoute(space,space.openings.map(o=>o.open),furnished ? space.furniture??[] : [],from,to);
      if (!path) return arrive();
      const track=walkTrack(path,from,to);
      traveling=true;
      markers.current!.hidden=true;
      const sequence=passBy(track,anchors.map(p=>({x:p.pose[0],z:p.pose[2]})),prev.index,index);
      // 只保留过渡两侧的临时机位，长路径也不一次性解码所有全景。
      const loaded=new Map<number,Pictures>([[prev.index,prev.picture],[index,next]]);
      const started=new Set<number>();
      let segment=0;
      function prepare(k:number) {
        const mid=sequence[k]?.index;
        if (mid===undefined || loaded.has(mid) || started.has(mid)) return;
        started.add(mid);
        get(mid).then(pic=>{
          if (!stopped && segment<=k) loaded.set(mid,pic);
        }).catch(()=>{ /* 单张损坏时保留原机位直到下一站。 */ });
      }
      prepare(1);
      let buffer:ImageData | undefined;
      let match:Alignment | undefined;
      let current={index:prev.index,pic:prev.picture};
      let last=0, elapsed=0;
      function step(now:number) {
        raf=0;
        if (stopped || !traveling || !prev) return;
        if (last) elapsed+=Math.max(0,Math.min(.092,(now-last)/1000));
        last=now;
        if (elapsed>=track.duration || prefersReducedMotion()) return arrive();
        const eye=track.sample(elapsed);
        const t=elapsed/track.duration;
        // 走动中仍可拖动环视，保留手动转过的角度直到到达。
        eye.yaw+=view.yaw-to.yaw;
        eye.pitch=Math.min(1.57,Math.max(-1.57,eye.pitch+view.pitch-to.pitch));
        const lens={yaw:eye.yaw,pitch:eye.pitch,zoom:prev.view.zoom+(view.zoom-prev.view.zoom)*t};
        while (elapsed>=sequence[segment+1].time) {
          loaded.delete(sequence[segment++].index);
          match=undefined;
          prepare(segment+1);
        }
        const a=sequence[segment], b=sequence[segment+1];
        if (loaded.has(b.index)) prepare(segment+2);
        const left=loaded.get(a.index), right=loaded.get(b.index);
        // 只从一个机位采样纹理。用中点的构图和曝光偏差渐进对齐，避免混出两套家具。
        const width=Math.min(.24,b.time-a.time,2*(a.cross-a.time),2*(b.time-a.cross));
        const phase=width>0 ? (elapsed-a.cross)/width+.5 : Number(elapsed>=a.cross);
        const incoming=right && (!left || elapsed>=a.cross);
        if (incoming) current={index:b.index,pic:right};
        else if (left) current={index:a.index,pic:left};
        let offset:Alignment | undefined;
        if (left && right && phase>0 && phase<1) {
          if (!match) {
            const mid=track.sample(a.cross);
            match=matchViews({...mid,yaw:mid.yaw+view.yaw-to.yaw,pitch:mid.pitch+view.pitch-to.pitch},
              anchors[a.index],left,anchors[b.index],right);
          }
          const weight=phase*phase*(3-2*phase)-(incoming ? 1 : 0);
          offset={x:-weight*match.x,y:-weight*match.y,light:weight*match.light};
        }
        buffer=paint(el,lens,anchors[current.index],current.pic,true,eye,buffer,offset);
        arrow.current?.setAttribute("transform","translate("+((eye.x-to.x)*space.scale)+" "+((eye.z-to.z)*space.scale)+") rotate("+eye.yaw*180/Math.PI+")");
        raf=requestAnimationFrame(step);
      }
      raf=requestAnimationFrame(step);
    }).catch(() => { if (!stopped) setFailed(index); });
    let lastX = 0, lastY = 0;
    function down(e: PointerEvent) {
      el.setPointerCapture(e.pointerId);
      lastX=e.clientX; lastY=e.clientY;
      el.focus({ preventScroll: true });
    }
    function move(e: PointerEvent) {
      if (!el.hasPointerCapture(e.pointerId)) return;
      const speed = 1/focalLength(el.clientWidth,el.clientHeight,view.zoom);
      view.yaw -= (e.clientX-lastX)*speed;
      view.pitch = Math.min(1.57,Math.max(-1.57,view.pitch+(e.clientY-lastY)*speed));
      lastX=e.clientX; lastY=e.clientY;
      refresh();
    }
    function wheel(e: WheelEvent) {
      e.preventDefault();
      view.zoom = Math.min(2.6, Math.max(.76,view.zoom*Math.exp(-e.deltaY*.0015)));
      refresh();
    }
    function key(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLSelectElement || !el.closest("dialog")?.contains(e.target as Node)) return;
      const k = e.key.toLowerCase();
      if (k==="w" || k==="arrowup" || k==="s" || k==="arrowdown") {
        if (!e.repeat) {
          held.current=k==="w" || k==="arrowup" ? 1 : -1;
          setIndex((index+held.current+count)%count);
        }
      } else if (["a","d","arrowleft","arrowright"].includes(k)) {
        view.yaw += k==="a" || k==="arrowleft" ? -.15 : .15;
        refresh();
      } else if (k==="r") setReset(n=>n+1);
      else if (k==="f" && !e.repeat && points.some(p=>p.staged)) setFurnished(on=>!on);
      else if (k==="m" && !e.repeat) setPlan(on=>!on);
      else if (k==="v" && !e.repeat && photos.length) setCompare(on=>!on);
      else return;
      e.preventDefault();
    }
    el.focus({ preventScroll: true });
    el.addEventListener("pointerdown",down);
    el.addEventListener("pointermove",move);
    el.addEventListener("wheel",wheel,{ passive:false });
    const stopHolding=()=>{held.current=0;};
    const release=(e:KeyboardEvent)=>{ if (["w","s","arrowup","arrowdown"].includes(e.key.toLowerCase())) stopHolding(); };
    window.addEventListener("blur",stopHolding);
    window.addEventListener("keyup",release);
    window.addEventListener("keydown",key);
    return () => {
      stopped=true;
      resize.disconnect();
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      el.removeEventListener("pointerdown",down);
      el.removeEventListener("pointermove",move);
      el.removeEventListener("wheel",wheel);
      window.removeEventListener("keydown",key);
      window.removeEventListener("keyup",release);
      window.removeEventListener("blur",stopHolding);
    };
  },[anchors,point,points,index,get,photos,count,reset,space,furnished]);

  return <RentalDialog title={title} onClose={onClose} tools={<>
    <strong className="pano-label">AI 360°</strong>
    <select className="pano-location" aria-label={ja ? "視点" : "切换全景机位"} value={index} onChange={e=>choose(Number(e.target.value))}>
      {points.map((p,i)=><option key={i} value={i}>{p.label[ja ? 1 : 0]}</option>)}
    </select>
    {points.some(p=>p.staged) && <button type="button" aria-pressed={furnished} title={ja?"初期配置のイメージ (F)":"默认摆放示意 (F)"} onClick={()=>setFurnished(!furnished)}>{ja?"家具":"模拟家具"}</button>}
    <button type="button" aria-pressed={plan} title="M" onClick={()=>setPlan(!plan)}>{ja ? "間取り" : "户型图"}</button>
    <button type="button" aria-pressed={compare && !!photos.length} disabled={!photos.length} title="V" onClick={()=>setCompare(!compare)}>
      {!photos.length ? ja ? "写真なし" : "暂无原片" : ja ? "写真比較" : "原片对照"}
    </button>
  </>}>
    <div className="rent-space pano-only">
      <div className="rent-space-view">
        <canvas ref={canvas} tabIndex={0} aria-label={point.label[ja ? 1 : 0]+" 360°"} onDoubleClick={()=>choose(index)} />
        {failed===index && <p role="alert">{ja ? "画像を読み込めません" : "全景加载失败"}<button onClick={()=>choose(index)}>{ja?"再試行":"重试"}</button></p>}
        <div className="pano-spots" ref={markers} key={index}>
          {points.map(({label},i)=><button key={i} hidden type="button" onClick={()=>choose(i)}
            aria-label={(ja?"床から移動 ":"从地面前往 ")+label[ja?1:0]}><span>{label[ja?1:0]}</span></button>)}
        </div>
        <div hidden={!plan}><FloorPlan {...{space,points,index,ja,choose,arrow}} /></div>
        {compare && photos.length>0 && <div className="pano-compare">
          <div>{ja?"室内写真":"房源原片"}<button type="button" aria-label={ja?"比較を閉じる":"收起对照"} onClick={()=>setCompare(false)}>×</button></div>
          {photos.map(p=><button type="button" key={p.file} onClick={()=>onPhoto(p.file)}>
            {/* 需要与原始文件逐像素对照，直接读取房源私有照片。 */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoUrl(p)} alt={ja?"室内写真を拡大":"放大房源原片"} /></button>)}
        </div>}
        <div className="pano-nav">
          <button type="button" onClick={()=>go(-1)} aria-label={ja ? "前の視点" : "上一机位"}>←</button>
          <span aria-live="polite">{point.label[ja ? 1 : 0]}　{index+1} / {count}</span>
          <button type="button" onClick={()=>go(1)} aria-label={ja ? "次の視点" : "下一机位"}>→</button>
          <button type="button" aria-label={ja?"視点を戻す":"回正视角"} title={ja?"正面に戻る (R)":"回正视角 (R)"} onClick={()=>choose(index)}>⟲</button>
        </div>
        <div className="pano-tip">{ja ? "ドラッグで見回す · W / S 長押しで連続移動" : "拖动环视 · 滚轮缩放 · 长按 W / S 连续漫游"}</div>
      </div>
    </div>
  </RentalDialog>;
}
