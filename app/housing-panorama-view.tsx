"use client";

import { useEffect, useRef, useState } from "react";
import { RentalDialog } from "./housing-dialog";
import type { panoramaPoints } from "./housing-panorama";
import type { RentalSpace } from "../lib/housing-space";

type Points = ReturnType<typeof panoramaPoints>;
type View = { yaw: number; pitch: number; zoom: number };

async function pixels(encoded: string) {
  const image = new Image();
  image.src = "data:image/webp;base64," + encoded;
  await image.decode();
  const temp = document.createElement("canvas");
  temp.width = image.width;
  temp.height = image.height;
  const ctx = temp.getContext("2d")!;
  ctx.drawImage(image,0,0);
  return ctx.getImageData(0,0,image.width,image.height);
}

// 无 WebGL 时直接把屏幕射线投到球面。拖动时降低采样密度，停下来再画清晰的一帧。
function paint(canvas: HTMLCanvasElement, view: View, sphere: ImageData, focus: ImageData | undefined, tilt: number, moving: boolean) {
  if (!canvas.clientWidth || !canvas.clientHeight) return;
  const ratio = Math.min(devicePixelRatio, Math.sqrt((moving ? 175000 : 1750000)/(canvas.clientWidth*canvas.clientHeight)));
  const w = Math.round(canvas.clientWidth*ratio), h = Math.round(canvas.clientHeight*ratio);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext("2d")!, frame = ctx.createImageData(w,h);
  const { yaw,pitch,zoom } = view;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const lens = Math.max(h/.71,w/1.1)*.5*zoom;
  for (let j=0, i=0;j<h;j++) {
    const up = (h*.5-j-.5)/lens, y = sp+up*cp, front = cp-up*sp;
    for (let k=0;k<w;k++,i+=4) {
      const right = (k+.5-w*.5)/lens;
      const x = right*cy+front*sy, z = front*cy-right*sy;
      const f = z*ct+y*st;
      const u = x/(1.5*.753554*f), v = (y*ct-z*st)/(.753554*f);
      const a = focus && f>0 ? Math.min(1,Math.max(0,(.995-Math.max(Math.abs(u),Math.abs(v)))/.175)) : 0;
      if (a<1) {
        const lon = Math.atan2(x,z), lat = Math.atan2(y,Math.sqrt(x*x+z*z));
        sample(sphere,.5+lon/(2*Math.PI),.5-lat/Math.PI,frame.data,i,1);
      }
      if (a && focus) sample(focus,.5+.5*u,.5-.5*v,frame.data,i,a*a*(3-2*a));
      frame.data[i+3] = 255;
    }
  }
  ctx.putImageData(frame,0,0);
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

export function PanoramaView({ points, space, title, ja, onClose, onPhoto }: {
  points: Points; space: RentalSpace; title: string; ja: boolean;
  onClose: () => void; onPhoto: (file: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [index,setIndex] = useState(0);
  const [problem,setProblem] = useState(false);
  const point = points[index], count = points.length;
  const [x,,z,heading] = point.pose;
  const dist = ({ camera: { at } }: RentalSpace["photos"][number]) => Math.hypot(at[0]/space.scale-x,at[1]/space.scale-z);
  const source = space.photos.filter(p => !p.other).sort((a,b) => dist(a)-dist(b))[0];
  const go = (offset: number) => setIndex(i => (i+offset+count)%count);
  useEffect(() => {
    const el = canvas.current!;
    let stopped = false, raf = 0, timer = 0;
    const view = { yaw: (point.heading ?? heading)-heading, pitch: point.pitch, zoom: 1 };
    let picture: ImageData | undefined, detail: ImageData | undefined;
    function render(moving = false) {
      if (picture) paint(el,view,picture,detail,point.focus?.pitch ?? 0,moving);
    }
    function refresh() {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(true); });
      clearTimeout(timer);
      timer = window.setTimeout(() => render(),130);
    }
    const ready = point.focus ? pixels(point.focus.image).catch(() => undefined) : undefined;
    Promise.all([pixels(point.image),ready]).then(([image,hd]) => {
      if (stopped) return;
      picture = image;
      detail = hd;
      render();
      setProblem(false);
    }).catch(() => { if (!stopped) setProblem(true); });
    const resize = new ResizeObserver(refresh);
    resize.observe(el);
    let lastX = 0, lastY = 0;
    function down(e: PointerEvent) {
      el.setPointerCapture(e.pointerId);
      lastX=e.clientX; lastY=e.clientY;
      el.focus({ preventScroll: true });
    }
    function move(e: PointerEvent) {
      if (!el.hasPointerCapture(e.pointerId)) return;
      const speed = 1.55/(el.clientHeight*view.zoom);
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
      if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLSelectElement) return;
      const k = e.key.toLowerCase();
      if (k==="w" || k==="arrowup" || k==="s" || k==="arrowdown") {
        if (!e.repeat) setIndex(i => (i+(k==="w" || k==="arrowup" ? 1 : -1)+count)%count);
      } else if (["a","d","arrowleft","arrowright"].includes(k)) {
        view.yaw += k==="a" || k==="arrowleft" ? -.15 : .15;
        refresh();
      } else return;
      e.preventDefault();
    }
    el.focus({ preventScroll: true });
    el.addEventListener("pointerdown",down);
    el.addEventListener("pointermove",move);
    el.addEventListener("wheel",wheel,{ passive:false });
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
    };
  },[point,heading,count]);

  return <RentalDialog title={title} onClose={onClose} tools={<>
    <strong className="pano-label">AI 360°</strong>
    <select className="pano-location" aria-label={ja ? "視点" : "切换全景机位"} value={index} onChange={e=>setIndex(Number(e.target.value))}>
      {points.map((p,i)=><option key={i} value={i}>{p.label[ja ? 1 : 0]}</option>)}
    </select>
    {source && <button type="button" onClick={()=>onPhoto(source.file)}>{ja ? "元の写真" : "看原照片"}</button>}
  </>}>
    <div className="rent-space pano-only">
      <div className="rent-space-view">
        <canvas ref={canvas} tabIndex={0} aria-label={point.label[ja ? 1 : 0]+" 360°"} />
        {problem && <p role="alert">{ja ? "画像を読み込めません" : "全景加载失败"}</p>}
        <div className="pano-nav">
          <button type="button" onClick={()=>go(-1)} aria-label={ja ? "前の視点" : "上一机位"}>←</button>
          <span aria-live="polite">{point.label[ja ? 1 : 0]}　{index+1} / {count}</span>
          <button type="button" onClick={()=>go(1)} aria-label={ja ? "次の視点" : "下一机位"}>→</button>
        </div>
        <div className="pano-tip">{ja ? "ドラッグで見回す · W / S で移動 · 3D には WebGL が必要です" : "拖动环视 · 滚轮缩放 · W / S 换机位 · 启用 WebGL 可自由走动"}</div>
      </div>
    </div>
  </RentalDialog>;
}
