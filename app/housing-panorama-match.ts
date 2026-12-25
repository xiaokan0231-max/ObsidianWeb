import type { panoramaPoints } from "./housing-panorama";
import type { WalkEye } from "./housing-panorama-motion";
import { raster, type Alignment, type Pictures } from "./housing-panorama-raster.ts";

type Point = ReturnType<typeof panoramaPoints>[number];

// 先把两台相机投到同一眼位，只拿小图估计剩余的取景误差。小图的像素绝不放大上屏。
export function matchViews(eye:WalkEye,a:Point,left:Pictures,b:Point,right:Pictures) {
  const frame=new ImageData(96,72), lens=64;
  function preview(point:Point,picture:Pictures) {
    raster(frame,lens,{...eye,zoom:1},point,picture,eye);
    const gray=new Uint8Array(frame.width*frame.height);
    for (let i=0,j=0;i<gray.length;i++,j+=4) {
      gray[i]=(frame.data[j]+2*frame.data[j+1]+frame.data[j+2])>>2;
    }
    return gray;
  }
  return alignment(preview(a,left),preview(b,right),frame.width,frame.height,lens);
}

export function alignment(a:Uint8Array,b:Uint8Array,w:number,h:number,lens:number):Alignment {
  // 限制搜索半径和单点误差，避免窗外强光、突然露出的物体把整个画面带跑。
  const score=(dx:number,dy:number)=>{
    let error=0, light=0, n=0;
    for (let y=5;y<h-5;y+=2) for (let x=7;x<w-7;x+=2) {
      const i=y*w+x,d=b[i+dy*w+dx]-a[i];
      light+=Math.max(-32,Math.min(32,d));
      error+=Math.min(48,Math.abs(d));
      n++;
    }
    return {error:error/n,light:light/n};
  };
  const start=score(0,0);
  let best=start,x=0,y=0;
  for (let dy=-3;dy<=3;dy++) for (let dx=-5;dx<=5;dx++) {
    const sample=score(dx,dy);
    const error=sample.error+.18*(Math.abs(dx)+Math.abs(dy));
    if (error<best.error) {
      best={...sample,error};
      x=dx;
      y=dy;
    }
  }
  // 对不上时保留三维相机本身的方向，只平衡曝光，不在两张图之间拉伸家具。
  const confidence=Math.min(1,(start.error-best.error)/Math.max(1,start.error*.15));
  return {x:x*confidence/lens,y:y*confidence/lens,light:Math.max(-20,Math.min(20,best.light))};
}
