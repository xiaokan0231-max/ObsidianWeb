import type { WalkEye } from "./housing-panorama-motion";
import type { panoramaPoints } from "./housing-panorama";

type Point = ReturnType<typeof panoramaPoints>[number];
const clouds = new WeakMap<ImageData,Float32Array>();

// 从同位距离图还原世界坐标，家具版与空房版分开缓存。释放照片后点云即可回收。
export function positions(depth:ImageData, point:Point) {
  const loaded=clouds.get(depth);
  if (loaded) return loaded;
  const {width,height,data}=depth, [x,y,z,heading]=point.pose;
  const step=Math.max(1,Math.round(width/350));
  const xyz=new Float32Array(3*Math.ceil(width/step)*Math.ceil(height/step));
  const sin=new Float32Array(width), cos=new Float32Array(width);
  for (let i=0;i<width;i+=step) {
    const a=(i/width-.5)*Math.PI*2+heading;
    sin[i]=Math.sin(a);
    cos[i]=Math.cos(a);
  }
  for (let j=0,k=0;j<height;j+=step) {
    const lat=(.5-j/height)*Math.PI, up=Math.sin(lat), side=Math.cos(lat);
    for (let i=0;i<width;i+=step) {
      const d=12*(data[(j*width+i)*4]/255)**2;
      xyz[k++]=x+sin[i]*side*d;
      xyz[k++]=y+up*d;
      xyz[k++]=z-cos[i]*side*d;
    }
  }
  clouds.set(depth,xyz);
  return xyz;
}

// 用移动后的相机重新计算遮挡。低分辨率只用于深度，颜色仍从高清原图采样。
export function zBuffer(cloud:Float32Array, eye:WalkEye, w:number,h:number,lens:number) {
  const cy=Math.cos(eye.yaw), sy=Math.sin(eye.yaw), cp=Math.cos(eye.pitch), sp=Math.sin(eye.pitch);
  const width=Math.ceil(w/5)+2, height=Math.ceil(h/5)+2;
  const z=new Float32Array(width*height);
  for (let k=0;k<cloud.length;k+=3) {
    const dx=cloud[k]-eye.x, dy=cloud[k+1]-eye.height, dz=cloud[k+2]-eye.z;
    const f=dx*sy-dz*cy, d=f*cp+dy*sp;
    if (d<.08) continue;
    const u=Math.round((w*.5+lens*(dx*cy+dz*sy)/d)/5);
    const v=Math.round((h*.5-lens*(dy*cp-f*sp)/d)/5);
    if (u<0 || v<0 || u>=width || v>=height) continue;
    const i=v*width+u;
    if (!z[i] || z[i]>d) z[i]=d;
  }
  // 对遮挡后新露出的窄缝优先延伸远处的背景，避免把桌腿拉成一片。
  for (let i=0;i<z.length;i++) if (!z[i]) z[i]=Math.max(z[i+1]||0,z[i+width]||0,z[i-1]||0,z[i-width]||0);
  // 模型深度只有八位，轮廓与生成图也有少量误差。平滑逆深度，让细栏杆和椅腿保持连续。
  const temp=new Float32Array(z.length);
  for (let i=0;i<z.length;i++) z[i]=1/Math.max(1.15,z[i]||2.6);
  for (let pass=0;pass<3;pass++) {
    for (let j=0;j<height;j++) for (let i=0;i<width;i++) {
      const p=j*width+i;
      temp[p]=(z[p-Math.min(pass+1,i)]+z[p+Math.min(pass+1,width-i-1)]+2*z[p])*.25;
    }
    for (let j=0;j<height;j++) for (let i=0;i<width;i++) {
      const p=j*width+i;
      z[p]=(temp[p-Math.min(pass+1,j)*width]+temp[p+Math.min(pass+1,height-j-1)*width]+2*temp[p])*.25;
    }
  }
  return {width,z};
}
