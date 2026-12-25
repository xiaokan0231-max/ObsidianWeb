"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion } from "../lib/motion";
import { passBy, walkTrack, walkRoute, type WalkEye } from "./housing-panorama-motion";
import { positions, zBuffer } from "./housing-panorama-depth";
import { RentalDialog } from "./housing-dialog";
import type { panoramaPoints } from "./housing-panorama";
import type { RentalSpace } from "../lib/housing-space";

import { photoUrl } from "./housing-fields";
import { homeLens, floorTargets, focalLength, roomPhotos, screenTargets, type Lens } from "./housing-panorama-navigation";

type Points = ReturnType<typeof panoramaPoints>;

async function pixels(encoded: string, format = "webp") {
  const image = new Image();
  image.src = "data:image/"+format+";base64," + encoded;
  await image.decode();
  const temp = document.createElement("canvas");
  temp.width = image.width;
  temp.height = image.height;
  const ctx = temp.getContext("2d")!;
  ctx.drawImage(image,0,0);
  return ctx.getImageData(0,0,image.width,image.height);
}

function eyeAt(point: Points[number], view:Lens) {
  const [x,height,z]=point.pose;
  return {x,height,z,yaw:view.yaw,pitch:view.pitch};
}

// 每条屏幕射线先与移动相机的深度面相交，再投回拍摄机位。视差超过可靠范围时平滑收敛。
function paint(canvas: HTMLCanvasElement, view: Lens, point: Points[number], pic: Pictures, moving: boolean,
  eye?: WalkEye, weight=1, transition?:ImageData) {
  if (!canvas.clientWidth || !canvas.clientHeight) return;
  const {sphere,focus,layer,depth,dressed}=pic;
  const budget=eye ? 164000 : moving ? 285000 : 1750000;
  const ratio=Math.min(devicePixelRatio, Math.sqrt(budget/(canvas.clientWidth*canvas.clientHeight)));
  const w=Math.max(1,Math.round(canvas.clientWidth*ratio)), h=Math.max(1,Math.round(canvas.clientHeight*ratio));
  if (canvas.width!==w || canvas.height!==h) { canvas.width=w; canvas.height=h; }
  const ctx=canvas.getContext("2d")!;
  const { pitch,zoom }=view, yaw=view.yaw-point.pose[3];
  const tilt=dressed ? point.pitch : point.focus?.pitch ?? 0;
  const hdYaw=view.yaw-(point.focus?.heading ?? point.pose[3]);
  const hc=Math.cos(hdYaw), hs=Math.sin(hdYaw);
  const cy=Math.cos(yaw), sy=Math.sin(yaw), cp=Math.cos(pitch), sp=Math.sin(pitch);
  const ct=Math.cos(tilt), st=Math.sin(tilt);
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
  const frame=weight<1 && transition?.width===w && transition.height===h ? transition : ctx.createImageData(w,h);

  const buf=frame.data;
  const dx=eye ? eye.x-point.pose[0] : 0, dz=eye ? eye.z-point.pose[2] : 0;
  const shift=Math.min(1,.58/Math.max(.001,Math.hypot(dx,dz)));
  const rx=(dx*Math.cos(view.yaw)+dz*Math.sin(view.yaw))*shift;
  const rz=(dx*Math.sin(view.yaw)-dz*Math.cos(view.yaw))*shift;
  const ry=eye ? eye.height-point.pose[1] : 0;
  const grid=eye && depth && zBuffer(positions(depth,point),{...eye,x:point.pose[0]+dx*shift,z:point.pose[2]+dz*shift},w,h,lens);
  for (let j=0,i=0;j<h;j++) {
    const up=(h*.5-j-.5)/lens, y0=sp+up*cp, front0=cp-up*sp;
    const line=grid ? Math.floor(j/5)*grid.width : 0;
    const ty=j%5/5;
    for (let k=0;k<w;k++,i+=4) {
      let inv=0;
      if (grid) {
        const o=line+Math.floor(k/5), z=grid.z, s=grid.width, tx=k%5/5;
        inv=(1-ty)*((1-tx)*z[o]+tx*z[o+1])+ty*((1-tx)*z[o+s]+tx*z[o+s+1]);
        inv=inv*.68+.32/2.75;
      }
      const right=(k+.5-w*.5)/lens+rx*inv, front=front0+rz*inv, y=y0+ry*inv;
      const fx=right*hc+front*hs, z=front*hc-right*hs;
      const f=z*ct+y*st;
      const u=fx/(1.5*.753554*f), v=(y*ct-z*st)/(.753554*f);
      const a=focus && f>0 ? Math.min(1,Math.max(0,(.995-Math.max(Math.abs(u),Math.abs(v)))/.13)) : 0;
      const red=buf[i], green=buf[i+1], blue=buf[i+2];
      const hd=a*a*(3-2*a);
      if (hd<1 || (layer && !dressed)) {
        const col=.5+Math.atan2(right*cy+front*sy,front*cy-right*sy)/(2*Math.PI);
        const row=.5-Math.atan2(y,Math.sqrt(right*right+front*front))/Math.PI;
        if (hd<1) sample(sphere,col,row,buf,i,1);
        if (layer && dressed) furniture(layer,col,row,buf,i);
        if (hd && focus) sample(focus,.5+.5*u,.5-.5*v,buf,i,hd);
        if (layer && !dressed) furniture(layer,col,row,buf,i);
      } else if (focus) sample(focus,.5+.5*u,.5-.5*v,buf,i,1);
      if (weight<1) {
        buf[i]=red+(buf[i]-red)*weight;
        buf[i+1]=green+(buf[i+1]-green)*weight;
        buf[i+2]=blue+(buf[i+2]-blue)*weight;
      }
      buf[i+3]=255;
    }
  }
  if (weight>0) ctx.putImageData(frame,0,0);
  return frame;
}

function sample({width,height,data}: ImageData, u: number, v: number, out: Uint8ClampedArray, dest: number, weight: number) {
  const x = u*width, y = Math.min(height-1,v*height);
  const col = Math.floor(x)%width, row = Math.floor(y), dx = x-Math.floor(x), dy = y-row;
  const l = (row*width+col)*4, r = l+(col+1===width ? 1-width : 1)*4, below = row+1<height ? width*4 : 0;
  for (let c=0;c<3;c++) {
    const top = data[l+c]*(1-dx)+data[r+c]*dx;
    const bottom = data[l+below+c]*(1-dx)+data[r+below+c]*dx;
    out[dest+c] = out[dest+c]*(1-weight)+(top*(1-dy)+bottom*dy)*weight;
  }
}

// 透明家具层和距离图从同一版三维场景同步导出，球面、高清视图共用一套遮挡。
function furniture(layer:ImageData, u:number, v:number, out:Uint8ClampedArray, i:number) {
  const ix=(Math.min(layer.height-1,Math.floor(v*layer.height))*layer.width+Math.floor(u*layer.width)%layer.width)*4;
  const a=layer.data[ix+3]/255;
  if (a===0) return;
  for (let c=0;c<3;c++) out[i+c]=out[i+c]*(1-a)+layer.data[ix+c]*a;
}

async function pictures(point: Points[number], furnished:boolean) {
  const staged=furnished && point.staged;
  const dressed=staged && staged.focus;
  const [sphere,focus,depth,layer] = await Promise.all([
    pixels(point.image), dressed ? pixels(dressed).catch(()=>undefined) : point.focus ? pixels(point.focus.image).catch(() => undefined) : undefined,
    pixels(staged ? staged.depth : point.depth,"png").catch(() => undefined),
    staged ? pixels(staged.image).catch(()=>undefined) : undefined,
  ]);
  if (depth) positions(depth,point);
  return { sphere,focus,depth,layer,dressed:!!dressed && !!focus };
}
type Pictures = Awaited<ReturnType<typeof pictures>>;

// 解码后的整组图片远大于下载体积。只缓存当前与前后两站，并复用正在解码的任务。
function cachePictures(points: Points, furnished:boolean) {
  const cache = new Map<number, Promise<Pictures>>();
  return (index: number) => {
    const keys = new Set([index,(index+1)%points.length,(index+points.length-1)%points.length]);
    for (const key of cache.keys()) if (!keys.has(key)) cache.delete(key);
    for (const key of keys) {
      if (cache.has(key)) continue;
      const pending = pictures(points[key],furnished);
      cache.set(key,pending);
      pending.catch(() => { if (cache.get(key) === pending) cache.delete(key); });
    }
    return cache.get(index)!;
  };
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
  const get = useMemo(() => cachePictures(points,furnished), [points,furnished]);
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
      el.style.filter="";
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
      const sequence=passBy(track,points.map(p=>({x:p.pose[0],z:p.pose[2]})),prev.index,index);
      // 只保留过渡两侧的临时机位，长路径也不一次性解码所有全景。
      const loaded=new Map<number,Pictures>([[prev.index,prev.picture],[index,next]]);
      let segment=0;
      function prepare(k:number) {
        const mid=sequence[k]?.index;
        if (mid===undefined || loaded.has(mid)) return;
        pictures(points[mid],furnished).then(pic=>{
          if (!stopped && segment<=k) loaded.set(mid,pic);
        }).catch(()=>{ /* 单张损坏时保留原机位直到下一站。 */ });
      }
      prepare(1);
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
        if (elapsed>=sequence[segment+1].time) {
          loaded.delete(sequence[segment++].index);
          prepare(segment+1);
        }
        const a=sequence[segment], b=sequence[segment+1];
        const left=loaded.get(a.index), right=loaded.get(b.index);
        const fade=!right ? 0 : !left ? 1 : Math.min(1,Math.max(0,(elapsed-(a.time+b.time)/2)/.155+.5));
        // 两个生成视角的细节未必逐像素一致，只在两张图交替的一瞬模拟快门模糊。
        const blur=4*fade*(1-fade);
        el.style.filter=blur>.02 ? "blur("+(blur*2.4)+"px)" : "";
        const frame=fade<1 && left ? paint(el,lens,points[a.index],left,true,eye) : undefined;
        if (fade>0 && right) paint(el,lens,points[b.index],right,true,eye,fade*fade*(3-2*fade),frame);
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
      el.style.filter="";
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
  },[point,points,index,get,photos,count,reset,space,furnished]);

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
