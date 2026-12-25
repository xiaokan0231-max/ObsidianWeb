import { canStand, type RentalSpace, type Furniture } from "../lib/housing-space.ts";

export type Position = { x:number; z:number };
export type WalkEye = Position & { height:number; yaw:number; pitch:number };
const distance = (a:Position,b:Position) => Math.hypot(a.x-b.x,a.z-b.z);
const mix = (a:number,b:number,t:number) => a+(b-a)*t;
const turn = (a:number,b:number,t:number) => a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*t;
const ease = (v:number) => v*v*(3-2*v);

// 规划和投影都用米。先试直线，绕行时在已打开的门和家具之间搜索，再裁掉多余的折点。
export function walkRoute(space:RentalSpace, doors:boolean[], items:Furniture[], start:Position, end:Position) {
  const valid = ({x,z}:Position) => canStand(space,doors,x*space.scale,z*space.scale,items,.14);
  function clear(a:Position,b:Position) {
    const n = Math.ceil(distance(a,b)/.048);
    for (let i=1;i<=n;i++) if (!valid({x:mix(a.x,b.x,i/n),z:mix(a.z,b.z,i/n)})) return false;
    return true;
  }
  if (!valid(start) || !valid(end)) return;
  if (clear(start,end)) return [start,end];
  type Node = Position & { parent?: Node; cost:number; score:number };
  const source:Node = {...start,cost:0,score:0};
  const queue = [source], costs = new Map<number,number>();
  const step=.12;
  for (let tries=0;queue.length && tries<6500;tries++) {
    let best=0;
    for (let i=1;i<queue.length;i++) if (queue[i].score<queue[best].score) best=i;
    const [p]=queue.splice(best,1);
    if (distance(p,end)<step*1.5 && clear(p,end)) {
      const path=[end];
      let node: Node | undefined=p;
      while (node) {
        let next:Node=node;
        while (next.parent && clear(path[0],next.parent)) next=next.parent;
        path.unshift({x:next.x,z:next.z});
        node=next.parent;
      }
      return path;
    }
    for (let i=-1;i<=1;i++) for (let j=-1;j<=1;j++) {
      if (!i && !j) continue;
      const x=p.x+step*i,z=p.z+step*j,cost=p.cost+step*Math.hypot(i,j);
      const k=Math.round(x/step)*65536+Math.round(z/step);
      if ((costs.get(k)??Infinity)<=cost+.0001 || !valid({x,z}) || !clear(p,{x,z})) continue;
      costs.set(k,cost);
      queue.push({x,z,cost,parent:p,score:cost+distance({x,z},end)*1.09});
    }
  }
}

export function walkTrack(path:Position[], from:WalkEye, to:WalkEye) {
  const lengths=path.slice(1).map((p,i)=>distance(p,path[i]));
  const length=lengths.reduce((a,b)=>a+b,0);
  const duration=Math.max(.48,Math.min(6.5,length/1.65+.35),Math.abs(turn(from.yaw,to.yaw,1)-from.yaw)/2.25);
  function at(m:number) {
    for (const [i,len] of lengths.entries()) {
      if (m<=len && len>0) return {x:mix(path[i].x,path[i+1].x,m/len),z:mix(path[i].z,path[i+1].z,m/len)};
      m-=len;
    }
    return path[path.length-1];
  }
  function sample(seconds:number):WalkEye {
    const t=Math.min(1,Math.max(0,seconds/duration));
    if (!t) return from;
    if (t===1) return to;
    // 加减速只放在头尾，中间匀速。步幅约 60cm，首尾脚步振幅归零。
    const edge=Math.min(t,1-t);
    const ramp=edge<.16 ? edge*edge/.32 : edge-.08;
    const u=t<.5 ? ramp/.84 : 1-ramp/.84;
    const meters=u*length, pos=at(meters);
    let heading=turn(from.yaw,to.yaw,ease(t));
    if (distance(from,to)>3.5) {
      const ahead=at(length*.74), back=at(length*.26);
      const forward=Math.atan2(ahead.x-back.x,back.z-ahead.z);
      const middle=turn(from.yaw,forward,1);
      heading=t<.5 ? turn(from.yaw,middle,ease(t*2)) : turn(middle,to.yaw,ease(t*2-1));
    }
    const gait=Math.sin(t*Math.PI)*Math.min(1,length);
    const height=mix(from.height,to.height,u)+gait*.011*Math.sin(meters*10.47);
    return {...pos,height,yaw:heading,pitch:mix(from.pitch,to.pitch,ease(t))};
  }
  return {duration,sample,length};
}

// 越过多间房时按路径经过的顺序取材，避免从玄关直接混到阳台。
export function passBy(track:ReturnType<typeof walkTrack>, anchors:Position[], start:number, end:number) {
  const steps=Math.ceil(track.duration*18);
  const samples=Array.from({length:steps+1},(_,k)=>track.sample(k/steps*track.duration));
  const neighbors=anchors.flatMap((anchor,index)=>{
    if (index===start || index===end) return [];
    const distances=samples.map(p=>distance(p,anchor));
    const near=Math.min(...distances);
    const time=track.duration*distances.indexOf(near)/steps;
    return near<.64 && time>.52 && time<track.duration-.52 ? [{index,time,near}] : [];
  }).sort((a,b)=>a.near-b.near);
  const stops=[{index:start,time:0},{index:end,time:track.duration}];
  for (const {index,time} of neighbors) {
    if (!stops.some(s=>Math.abs(s.time-time)<.6)) stops.push({index,time});
  }
  return stops.sort((a,b)=>a.time-b.time);
}
