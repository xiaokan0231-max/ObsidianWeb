import { positions, zBuffer } from "./housing-panorama-depth.ts";
import type { WalkEye } from "./housing-panorama-motion";
import type { Lens } from "./housing-panorama-navigation";
import type { panoramaPoints } from "./housing-panorama";

export type Alignment = { x:number; y:number; light:number };
type Point = ReturnType<typeof panoramaPoints>[number];
export type Pictures = {
  sphere:ImageData; focus?:ImageData; reverse?:ImageData; depth?:ImageData; layer?:ImageData; dressed:boolean;
};

// 以两个通道为一组做定点插值，避免为每个颜色通道重复计算四个邻点。
const pair=0x00ff00ff;
function mix(a:number,b:number,t:number) {
  const rb=(Math.imul(a&pair,256-t)+Math.imul(b&pair,t)+0x00800080)>>>8;
  const ag=(Math.imul((a>>>8)&pair,256-t)+Math.imul((b>>>8)&pair,t)+0x00800080)>>>8;
  return (rb&pair)|((ag&pair)<<8);
}

function packed(image:ImageData) {
  return {width:image.width,height:image.height,data:new Uint32Array(image.data.buffer,image.data.byteOffset,image.data.length/4)};
}
type Packed=ReturnType<typeof packed>;

function sample({width:w,height:h,data}:Packed,u:number,v:number) {
  const x=(u<0 ? u+1 : u>=1 ? u-1 : u)*w, y=Math.min(h-1,Math.max(0,v*h));
  const col=x|0,row=y|0,l=row*w+col,r=col+1===w ? row*w : l+1,below=row+1<h ? w : 0;
  const tx=((x-col)*256)|0;
  return mix(mix(data[l],data[r],tx),mix(data[l+below],data[r+below],tx),((y-row)*256)|0);
}

// 透明家具通常只占全景的一角。每块多查一行一列，双线性采样不能跳过相邻块的细椅腿。
export const coverage=new WeakMap<ImageData,Uint8Array>();
export function occupiedTiles(image:ImageData) {
  const {data,width,height}=image, cols=Math.ceil(width/64);
  const mask=new Uint8Array(cols*Math.ceil(height/64));
  for (let y=0;y<height;y+=64) for (let x=0;x<width;x+=64) {
    const endX=Math.min(width,x+65),endY=Math.min(height,y+65);
    scan: for (let j=y;j<endY;j++) for(let i=x;i<endX;i++) {
      if (data[4*(j*width+i)+3]) {
        mask[(y>>6)*cols+(x>>6)]=1;
        break scan;
      }
    }
  }

  return mask;
}

// 同一根门框上下要共用水平视差。用眼高附近一条带估计墙面，限制相邻列的变化，
// 避免把墙后新露出的远景当成前景的一部分，拉出波浪或把细椅腿拖长。
export function wallProfile(grid:ReturnType<typeof zBuffer>,h:number,center:number,lens:number) {
  const {width,z}=grid, out=new Float32Array(width);
  const row=Math.max(0,Math.min(Math.floor(h/5),Math.round(center/5)));
  const radius=Math.ceil(h/42);
  const lo=Math.max(0,row-radius),hi=Math.min(Math.floor(h/5),row+radius);
  for (let x=0;x<width;x++) {
    let sum=0;
    for(let y=lo;y<=hi;y++) sum+=z[y*width+x];
    out[x]=sum/(hi-lo+1);
  }
  const slope=4/lens;
  for(let x=1;x<width;x++) out[x]=Math.min(out[x],out[x-1]+slope);
  for(let x=width-2;x>=0;x--) out[x]=Math.min(out[x],out[x+1]+slope);
  return out;
}

// 昂贵的球面投影只在短线段的端点计算。线段内部逐像素双线性采样，
// 跨经度接缝时沿短边插值，在天顶和脚下则缩短线段以免极点放大误差。
export function raster(frame:ImageData,lens:number,view:Lens,point:Point,pic:Pictures,eye?:WalkEye,offset?:Alignment) {
  const {width:w,height:h}=frame;
  const buf=packed(frame).data, sphere=packed(pic.sphere), layer=pic.layer && packed(pic.layer);
  const mask=pic.layer && coverage.get(pic.layer);
  const {pitch}=view,yaw=view.yaw-point.pose[3];
  const alt=point.reverse, facing=point.focus?.heading ?? point.pose[3];
  const reverse=alt && pic.reverse && Math.cos(view.yaw-(alt.heading??point.pose[3]))>Math.cos(view.yaw-facing);
  const detail=reverse ? pic.reverse : pic.focus;
  const focus=detail && packed(detail), dressed=!reverse && pic.dressed;
  const tilt=reverse ? alt.pitch : dressed ? point.pitch : point.focus?.pitch ?? 0;
  const hdYaw=view.yaw-(reverse ? alt.heading??point.pose[3] : facing);
  const hc=Math.cos(hdYaw),hs=Math.sin(hdYaw),cy=Math.cos(yaw),sy=Math.sin(yaw);
  const cp=Math.cos(pitch),sp=Math.sin(pitch),ct=Math.cos(tilt),st=Math.sin(tilt);
  const dx=eye ? eye.x-point.pose[0] : 0, dz=eye ? eye.z-point.pose[2] : 0;
  const shift=Math.min(1,.42/Math.max(.001,Math.hypot(dx,dz)));
  const rx=(dx*Math.cos(view.yaw)+dz*Math.sin(view.yaw))*shift;
  const rz=(dx*Math.sin(view.yaw)-dz*Math.cos(view.yaw))*shift;
  const ry=eye ? eye.height-point.pose[1] : 0;
  const grid=eye && pic.depth && zBuffer(positions(pic.depth,point),{...eye,x:point.pose[0]+dx*shift,z:point.pose[2]+dz*shift},w,h,lens);
  const profile=grid && wallProfile(grid,h,h*.5+lens*sp/cp,lens);
  const shiftX=offset?.x ?? 0, shiftY=offset?.y ?? 0;
  // 只共享相邻扫描线的投影坐标。输出像素仍逐个从原图双线性采样，极点附近恢复逐行投影。
  let top=new Float64Array((Math.ceil(w/2)+1)*5), bottom=new Float64Array(top.length);
  function project(j:number,span:number,row:Float64Array) {
    const up=(h*.5-j-.5)/lens-shiftY, y0=sp+up*cp, front0=cp-up*sp;
    for(let start=-span,k=0;start<w;start+=span) {
      const end=Math.min(w,start+span),x=(end+.5-w*.5)/lens+shiftX;
      const col=Math.round(end/5);
      const inv=profile ? .18+.53*profile[col] : 0;
      const right=x+rx*inv, front=front0+rz*inv, y=y0+ry*inv;
      const z=front*hc-right*hs, f=z*ct+y*st;
      const fx=(right*hc+front*hs)/(1.5*.753554*Math.max(.01,f)), fy=(y*ct-z*st)/(.753554*Math.max(.01,f));
      const edge=focus && f>.01 ? Math.min(1,Math.max(0,(.995-Math.max(Math.abs(fx),Math.abs(fy)))/.13)) : 0;
      const na=edge*edge*(3-2*edge),nq=.5+.5*fx,nr=.5-.5*fy;
      const nu=.5+Math.atan2(right*cy+front*sy,front*cy-right*sy)/(2*Math.PI);
      const nv=.5-Math.atan2(y,Math.sqrt(right*right+front*front))/Math.PI;
      row[k++]=nu;row[k++]=nv;row[k++]=na;row[k++]=nq;row[k++]=nr;
    }
  }
  let first=0,last=0,span=0;
  for(let j=0,i=0;j<h;j++) {
    if (j===last) {
      const front=cp-(h*.5-j-.5)/lens*sp;
      const polar=Math.abs(front)<.25+Math.abs(rz);
      const previousSpan=span;
      span=polar || lens<120 ? 2 : 15;
      first=j;
      last=Math.min(h,j+(polar ? 1 : Math.max(1,Math.min(8,Math.floor(lens/70)))));
      if (previousSpan===span) {
        const swap=top;
        top=bottom;
        bottom=swap;
      } else project(first,span,top);
      project(last,span,bottom);
    }
    const t=(j-first)/(last-first);
    let u=0,v=0,a=0,q=0,r=0;
    for(let start=-span,k=0;start<w;start+=span,k+=5) {
      const end=Math.min(w,start+span);
      const diff=bottom[k]-top[k];
      const nu=top[k]+t*(diff-Math.round(diff));
      const nv=top[k+1]+t*(bottom[k+1]-top[k+1]);
      const na=top[k+2]+t*(bottom[k+2]-top[k+2]);
      const nq=top[k+3]+t*(bottom[k+3]-top[k+3]);
      const nr=top[k+4]+t*(bottom[k+4]-top[k+4]);
      if(start>=0) {
        const count=end-start;
        const du=(nu-u-Math.round(nu-u))/count,dv=(nv-v)/count,da=(na-a)/count,dq=(nq-q)/count,dr=(nr-r)/count;
        // 大多数线段完全落在一张图内，仅让交界处同时采样高清和球面。
        const onlyHD=focus && a===1 && na===1, onlySphere=!a && !na;
        const continuous=u>=0 && nu>=0 && Math.abs(u-nu)<.5;
        let withLayer=layer && (!dressed || !onlyHD);
        if (withLayer && layer && mask && continuous && u<1 && nu<1 && v<1 && nv<1) {
          const x=(u*layer.width)>>6,y=(v*layer.height)>>6;
          if (x===((nu*layer.width)>>6) && y===((nv*layer.height)>>6) && !mask[y*Math.ceil(layer.width/64)+x]) withLayer=false;
        }
        // 端点都在纹理内时，整段免去逐像素的经度取模和边界检查。
        const solid=onlyHD ? focus : onlySphere && continuous ? sphere : undefined;
        const startX=onlyHD ? q : u, startY=onlyHD ? r : v;
        if (!withLayer && solid && Math.max(startX,onlyHD ? nq : nu)*solid.width<solid.width-1
          && Math.max(startY,onlyHD ? nr : nv)*solid.height<solid.height-1) {
          const {data,width,height}=solid;
          let x=startX*width, y=startY*height;
          const stepX=(onlyHD ? dq : du)*width,stepY=(onlyHD ? dr : dv)*height;
          for(let n=0;n<count;n++,x+=stepX,y+=stepY) {
            const col=x|0,row=y|0,p=row*width+col;
            const tx=((x-col)*256)|0,ty=((y-row)*256)|0;
            buf[i++]=mix(mix(data[p],data[p+1],tx),mix(data[p+width],data[p+width+1],tx),ty)|0xff000000;
          }
        } else for(let k=start;k<end;k++,i++,u+=du,v+=dv,a+=da,q+=dq,r+=dr) {
          let color=onlyHD ? sample(focus,q,r) : sample(sphere,u,v);
          let overlay=0;
          if(withLayer && layer) {
            const x=((u<0 ? u+1 : u>=1 ? u-1 : u)*layer.width)|0;
            const y=Math.min(layer.height-1,(v*layer.height)|0);
            // 透明区域不需要双线性插值。
            if(layer.data[y*layer.width+x]>>>24) overlay=sample(layer,u,v);
          }
          const alpha=overlay>>>24, opacity=alpha+(alpha>>>7);
          if(alpha && dressed) color=mix(color,overlay,opacity);
          if(!onlyHD && !onlySphere && focus && a>0) {
            const hd=sample(focus,q,r);
            // 高清图和球面不是逐像素配准的，反差大的轮廓只在很窄的边带内交接。
            const gap=Math.max(Math.abs((hd&255)-(color&255)),Math.abs(((hd>>8)&255)-((color>>8)&255)),Math.abs(((hd>>16)&255)-((color>>16)&255)));
            const t=.5+(a-.5)*Math.max(1,Math.min(6,gap/16));
            color=t<=0 ? color : t>=1 ? hd : mix(color,hd,Math.round(t*256));
          }
          if(alpha && !dressed) color=mix(color,overlay,opacity);
          buf[i]=color | 0xff000000;
        }
      }
      u=nu;v=nv;a=na;q=nq;r=nr;
    }
  }
  const light=Math.round(offset?.light ?? 0);
  if (light) {
    const pixels=frame.data;
    for(let i=0;i<pixels.length;i+=4) {
      pixels[i]+=light;
      pixels[i+1]+=light;
      pixels[i+2]+=light;
    }
  }
}
