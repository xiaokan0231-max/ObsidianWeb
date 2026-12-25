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
  function at(m:number) {
    for (const [i,len] of lengths.entries()) {
      if (m<=len && len>0) return {x:mix(path[i].x,path[i+1].x,m/len),z:mix(path[i].z,path[i+1].z,m/len)};
      m-=len;
    }
    return path[path.length-1];
  }
  const ahead=at(length*.74), back=at(length*.26);
  const forward=Math.atan2(ahead.x-back.x,back.z-ahead.z);
  const middle=turn(from.yaw,forward,1);
  const startAngle=Math.abs(middle-from.yaw), endAngle=Math.abs(turn(middle,to.yaw,1)-middle);
  // 从背对房门转到朝向房内时，给原地转身留出时间，穿门期间保持朝向通道。
  const facePath=distance(from,to)>3.5 || (length>1.4 && Math.min(startAngle,endAngle)<.85 && Math.max(startAngle,endAngle)>2.25);
  // 弯道朝向前后各一小段路的弦，避免镜头过早对着拐角的墙，跨过 ±π 时也不反转。
  function direction(m:number) {
    const a=at(Math.max(0,m-.82)), b=at(Math.min(length,m+1.08));
    return turn(middle,Math.atan2(b.x-a.x,a.z-b.z),1);
  }
  const initial=turn(direction(0),from.yaw,1), final=turn(direction(length),to.yaw,1);
  const walk=Math.max(.48,Math.min(6.5,length/1.65+.35),Math.abs(turn(from.yaw,to.yaw,1)-from.yaw)/2.25);
  const lead=facePath ? Math.max(0,Math.abs(initial-direction(0))/2.6-walk*.24) : 0;
  const tail=facePath ? Math.max(0,Math.abs(final-direction(length))/2.6-walk*.24) : 0;
  const duration=walk+lead+tail;
  function sample(seconds:number):WalkEye {
    const t=Math.min(1,Math.max(0,seconds/duration));
    if (!t) return from;
    if (t===1) return to;
    // 加减速只放在头尾，中间匀速。步幅约 60cm，首尾脚步振幅归零。
    const stride=Math.max(0,Math.min(1,(seconds-lead)/walk));
    const edge=Math.min(stride,1-stride);
    const ramp=edge<.16 ? edge*edge/.32 : edge-.08;
    const u=stride<.5 ? ramp/.84 : 1-ramp/.84;
    const meters=u*length, pos=at(meters);
    let heading=turn(from.yaw,to.yaw,ease(t));
    if (facePath) {
      const enter=lead+walk*.33, leave=tail+walk*.33;
      const facing=direction(meters);
      heading=seconds<enter ? mix(initial,facing,ease(seconds/enter))
        : mix(facing,final,ease(Math.max(0,(seconds-duration+leave)/leave)));
    }
    const gait=Math.sin(stride*Math.PI)*Math.min(1,length);
    const height=mix(from.height,to.height,u)+gait*.011*Math.sin(meters*10.47);
    return {...pos,height,yaw:heading,pitch:mix(from.pitch,to.pitch,ease(t))};
  }
  return {duration,sample,length};
}

// 越过多间房时按路径经过的顺序取材，避免从玄关直接混到阳台。
export function passBy(track:ReturnType<typeof walkTrack>, anchors:Position[], start:number, end:number) {
  const steps=Math.ceil(track.duration*48);
  const samples=Array.from({length:steps+1},(_,k)=>track.sample(k/steps*track.duration));
  const neighbors=anchors.flatMap((anchor,index)=>{
    if (index===start || index===end) return [];
    const distances=samples.map(p=>distance(p,anchor));
    const near=Math.min(...distances);
    const closest=distances.indexOf(near), sample=samples[closest];
    if (Math.min(distance(sample,anchors[start]),distance(sample,anchors[end]))<=near+.06) return [];
    const time=track.duration*closest/steps;
    return near<.48 && time>.2 && time<track.duration-.2 ? [{index,time,near}] : [];
  }).sort((a,b)=>a.near-b.near);
  const stops=[{index:start,time:0},{index:end,time:track.duration}];
  for (const {index,time} of neighbors) {
    if (!stops.some(s=>Math.abs(s.time-time)<.21)) stops.push({index,time});
  }
  stops.sort((a,b)=>a.time-b.time);
  // 原地转身时位置不变，按时间平分会在脚还没迈出去时就换图。沿路线找等距点。
  return stops.map(({index,time},k)=>{
    let lo=time, hi=stops[k+1]?.time ?? time;
    if (hi>lo) {
      const a=anchors[index], b=anchors[stops[k+1].index];
      for(let i=0;i<10;i++) {
        const mid=(lo+hi)/2, p=track.sample(mid);
        if (distance(p,a)<=distance(p,b)) lo=mid;
        else hi=mid;
      }
    }
    return {index,time,cross:(lo+hi)/2};
  });
}
