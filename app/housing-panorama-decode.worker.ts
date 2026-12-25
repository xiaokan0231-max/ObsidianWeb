import { occupiedTiles } from "./housing-panorama-raster";

// 高清图、家具和深度图的解码与像素回读会阻塞行走。把缓冲区直接交给主线程，避免再复制整张图。
async function decode(url:string) {
  const blob=await (await fetch(url)).blob();
  const bitmap=await createImageBitmap(blob);
  const {width,height}=bitmap;
  const canvas=new OffscreenCanvas(width,height);
  try {
    const ctx=canvas.getContext("2d",{willReadFrequently:true})!;
    ctx.drawImage(bitmap,0,0);
    return ctx.getImageData(0,0,width,height);
  } finally {
    bitmap.close();
    canvas.width=0;
  }
}

self.onmessage=async ({data:{id,url,layer}}:MessageEvent<{id:number;url:string;layer:boolean}>)=>{
  try {
    const image=await decode(url);
    const mask=layer ? occupiedTiles(image) : undefined;
    self.postMessage({id,image,mask},{transfer:[image.data.buffer]});
  } catch {
    self.postMessage({id});
  }
};

export {};
