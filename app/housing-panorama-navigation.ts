import { canStand, roomAt, type RentalSpace } from "../lib/housing-space.ts";
import type { panoramaPoints } from "./housing-panorama";

type Point = ReturnType<typeof panoramaPoints>[number];
export type Lens = { yaw: number; pitch: number; zoom: number };

export function homeLens(point: Point): Lens {
  return { yaw: point.heading ?? point.pose[3], pitch: point.pitch, zoom: 1 };
}

// 贴在两个房间的同一张照片只算一次。站在阳台时，不能把从洋室拍出去的照片当作阳台视角。
export function roomPhotos(space: RentalSpace, point: Point) {
  const [x,,z] = point.pose;
  const room = roomAt(space,x*space.scale,z*space.scale);
  if (!room) return [];
  const files = new Set<string>();
  const angle = (yaw: number) => 1-Math.cos(yaw+(point.heading ?? point.pose[3]));
  return space.photos.filter(photo => {
    const [u,v] = photo.camera.at;
    const from = roomAt(space,u,v);
    if (photo.other || photo.room !== room.id || (from && from.id !== room.id) || files.has(photo.file)) return false;
    files.add(photo.file);
    return true;
  }).sort((a,b) => angle(a.camera.turn[0])-angle(b.camera.turn[0]));
}

export function focalLength(w: number, h: number, zoom: number) {
  return Math.max(h/.71,w/1.1)*.5*zoom;
}

// 地面落点与画图使用同一组投影参数。深度比落点近时，前面有墙、门框或柜子。
export function floorTargets(space: RentalSpace, points: Point[], from: Point, depth: ImageData, furnished=false) {
  const [x,y,z,heading] = from.pose;
  const { width,height,data } = depth;
  const doors = space.openings.map(o => o.open);
  return points.flatMap(({ pose: [tx,,tz] }, index) => {
    const dx = tx-x, dz = tz-z, run = Math.hypot(dx,dz);
    if (run < .32 || run > 4.5) return [];
    const u = .5+(Math.atan2(dx,-dz)-heading)/(2*Math.PI);
    const v = .5+Math.atan2(y,run)/Math.PI;
    const offset = Math.floor(v*height)*width+Math.floor((u-Math.floor(u))*width);
    const range = 12*(data[offset*4]/255)**2;
    if (Math.hypot(run,y)>range+.09) return [];
    // 玻璃不写深度。再沿直线检查站立范围，防止点到固定窗扇另一侧。
    const steps = Math.ceil(run/.06);
    for (let i=1;i<=steps;i++) {
      if (!canStand(space,doors,(x+dx*i/steps)*space.scale,(z+dz*i/steps)*space.scale,furnished ? space.furniture??[] : [],.14)) return [];
    }
    return [{ index,dx,dz,run }];
  }).sort((a,b) => a.run-b.run);
}

export function screenTargets(targets: ReturnType<typeof floorTargets>, height: number, view: Lens, w: number, h: number) {
  const { yaw,pitch,zoom } = view;
  const lens = focalLength(w,h,zoom);
  const shown: {index: number; left: number; top: number}[] = [];
  for (const {index,dx,dz} of targets) {
    const forward = dx*Math.sin(yaw)-dz*Math.cos(yaw);
    const distance = forward*Math.cos(pitch)-height*Math.sin(pitch);
    if (distance<.05) continue;
    const left = w*.5 + lens*(dx*Math.cos(yaw)+dz*Math.sin(yaw))/distance;
    const top = h*.5 + lens*(height*Math.cos(pitch)+forward*Math.sin(pitch))/distance;
    if (left<40 || left>w-40 || top<90 || top>h-48 || (Math.abs(left-w*.5)<180 && top>h-100)) continue;
    if (!shown.some(p => Math.hypot(p.left-left,p.top-top)<76)) shown.push({index,left,top});
  }
  return shown;
}
