// 生成素材只参与漫游。标来源时换回原有深度投影，拾取、量距、通行仍使用同一组面。
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Panel, RentalSpace } from "../lib/housing-space";

type Point = [number, number, number];
type Rect = [number, number, number, number];
type Solid = { mesh: THREE.Mesh; panels: Panel[] };
type Finish = {
  color?: string;
  kind?: "wall" | "floor" | "ceiling" | "plaster" | "metal" | "glass" | "lamp" | "outside" | "hidden";
  image?: string; lower?: string;
  crop?: Rect; // 图集左上角为原点，归一化坐标
  repeat?: number;
  gloss?: number;
};
type Part = {
  style: string; room?: string;
  at: Point; size: Point; rotation?: Point; high?: boolean;
  shape?: "plate" | "round" | "oval" | "pipe";
  path?: Point[]; radius?: number;
};
// 窗口使用局部坐标，横向、朝外各一个单位向量。室内外可共用一个窗洞。
type WindowLight = { center: Point; out: [number, number]; width: number; height: number; depth: number };
type Room = { casters?: { center: Point; size: Point }[]; surfaces: Record<string, string>; windows?: WindowLight[]; light?: Point };
type Reconstruction = {
  images: Record<string, string>;
  styles: Record<string, Finish>;
  rooms: Record<string, Room>;
  parts: Part[];
};

export function hasReconstruction(space: RentalSpace) {
  return !!("reconstruction" in space && space.reconstruction);
}

// 把墙脚、柜底和梁边离采样点的距离预先烘在一张小图里，避免逐像素遍历整份户型。
function contacts(space: RentalSpace, solids: Solid[]) {
  const points = space.rooms.flatMap(r => r.outline);
  const xs = points.map(p => p[0] / space.scale), zs = points.map(p => p[1] / space.scale);
  const x0 = Math.min(...xs) - 1, z0 = Math.min(...zs) - 1;
  const w = Math.max(...xs) - x0 + 1, h = Math.max(...zs) - z0 + 1;
  const nx = Math.min(1024, Math.ceil(w * 90)), nz = Math.min(1024, Math.ceil(h * 90));
  const data = new Uint8Array(nx * nz * 4);
  function shade(x: number, z: number, right: number, back: number, channel: number) {
    const start = Math.max(0, Math.floor((x - .6 - x0) * nx / w));
    const end = Math.min(nx, Math.ceil((right + .6 - x0) * nx / w));
    for (let j = Math.max(0, Math.floor((z - .6 - z0) * nz / h)); j < Math.min(nz, (back + .6 - z0) * nz / h); j++) {
      const b = z0 + (j + .5) * h / nz, dz = Math.max(0, z - b, b - back);
      for (let i = start; i < end; i++) {
        const a = x0 + (i + .5) * w / nx, dx = Math.max(0, x - a, a - right);
        const distance = Math.sqrt(dx * dx + dz * dz);
        const at = (j * nx + i) * 4 + channel;
        data[at] = Math.max(data[at], 150 * Math.exp(-6 * distance) + 105 * Math.exp(-45 * distance));
      }
    }
  }
  for (const { panels } of solids) {
    for (const { kind, origin: [x,y,z], across: [u,,v], when } of panels) {
      if (kind === "wall" && !when && y < .12) shade(Math.min(x,x+u), Math.min(z,z+v), Math.max(x,x+u), Math.max(z,z+v), 0);
    }
  }
  for (const box of space.boxes) {
    const [x,z,u,v] = box.rect.map(n => n / space.scale);
    if (box.from < .08 && box.to > .25) shade(x,z,u,v,1);
    if (box.to >= space.ceiling - .04 && box.from > 1.6) shade(x,z,u,v,2);
  }
  const map = new THREE.DataTexture(data, nx, nz);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return { map, bounds: new THREE.Vector4(x0,z0,w,h) };
}

const vertexShader = `
  varying vec3 p, n;
  varying vec2 st;
  void main(){
    p = (modelMatrix * vec4(position,1.)).xyz;
    n = normalize(mat3(modelMatrix)*normal);
    st = uv;
    gl_Position = projectionMatrix * viewMatrix * vec4(p,1.);
  }
`;

// 使用照片的显示色值调光。木地板反射按视线与窗平面的交点算，移动时亮斑随视点滑动。
const fragmentShader = `
  varying vec3 p, n;
  varying vec2 st;
  uniform sampler2D photo, lower, ao;
  uniform vec3 center;
  uniform vec3 boxCenter[6], boxRadius[6];
  uniform int boxCount;
  uniform vec3 tint, lightPos;
  uniform vec4 crop, bounds, windowPos[2], windowAxis[2];
  uniform float sky, bulb, ceiling, period, gloss;
  uniform int mode;
  vec2 mirrorUV(vec2 uv){ return 1.-abs(mod(uv,2.)-1.); }
  vec3 sampleAt(vec2 uv, float blur){
    vec2 q = mix(crop.xy,crop.zw,uv);
    return texture2D(photo, vec2(q.x,1.-q.y), blur).rgb;
  }
  void main(){
    vec3 N = normalize(n), V = normalize(cameraPosition-p);
    vec3 R = reflect(-V,N);
    vec3 a = abs(N);
    vec2 flatUV = a.y>.7 ? p.xz : vec2(a.x>.7 ? p.z : p.x,-p.y);
    vec2 uv = period>0. ? mirrorUV(flatUV/max(period,.001)) : vec2(st.x,1.-st.y);
    vec3 c = tint * sampleAt(uv,0.);
    float daylight = 0., shine = 0., reveal = 0.;
    for (int i=0;i<2;i++) {
      vec4 axis = windowAxis[i], win = windowPos[i];
      if(win.w<=0.) continue;
      vec2 delta = p.xz-win.xz, across = vec2(axis.y,-axis.x);
      float depth = dot(delta,axis.xy), offset = dot(delta,across);
      vec2 edge = abs(vec2(offset,p.y-win.y))-vec2(win.w,axis.z);
      if (mode==1 && abs(depth)<axis.w && max(edge.x,edge.y)<0.) discard;
      if(abs(depth)<axis.w) reveal += exp(-max(0.,max(edge.x,edge.y))*16.);
      vec3 toLight = win.xyz-p;
      float facing = max(0.,dot(N,normalize(toLight)));
      daylight += (.18+facing)*1.65/(1.+dot(toLight,toLight)*.58);
      float dir = dot(R.xz,axis.xy);
      if(dir>.01 && depth<0.) {
        vec3 q = p - R*depth/dir - win.xyz;
        vec2 diff = abs(vec2(dot(q.xz,across),q.y));
        float blur = .035 + .065*length(p-cameraPosition);
        vec2 lit = 1.-smoothstep(vec2(win.w,axis.z)-blur,vec2(win.w,axis.z)+blur,diff);
        shine += lit.x*lit.y*(.68+.32*smoothstep(0.,blur,diff.x));
      }
    }
    vec3 contact = texture2D(ao,(p.xz-bounds.xy)/bounds.zw).rgb;
    float top = max(0.,ceiling-p.y), bottom = max(0.,p.y);
    float pool = exp(-.55*distance(p,lightPos));
    float night = max(0.,sky-1.), dusk = 1.-abs(1.-sky);
    vec3 sun = mix(vec3(1.),vec3(1.,.72,.52),dusk);
    sun = mix(sun,vec3(.22,.29,.42),night);
    vec3 lamp = vec3(1.,.84,.65)*bulb*(.14+.6*night+.22*dusk)*(.58+1.35*pool);
    vec3 light = sun*(.76+.11*N.y-.045*N.x+.018*N.z+min(.28,daylight*.38)*vec3(.86,.98,1.12))+lamp;
    if(mode==1 || mode==2 || mode==4) light *= vec3(.96,.965,.99);
    if(mode==1 || mode==4){
      // 取墙内一步的遮蔽值，压暗内角，避免墙本身把自己的立面染黑。
      vec3 inset = texture2D(ao,(p.xz+.21*N.xz-bounds.xy)/bounds.zw).rgb;
      float corner = max(0.,inset.r-.18);
      c *= 1.-.16*exp(-top*7.)-.21*exp(-bottom*6.)-.13*contact.b*exp(-top*2.);
      c *= 1.-.33*corner-.12*reveal-.21*inset.g*exp(-bottom);
      light *= .89+.12*pool;
      if(mode==1 && p.y<.063) c = vec3(.57,.42,.30) * (1.-.25*exp(-bottom*80.));
    }
    // 墙上的设备和细管没有落在地面的投影。用它们到墙面的距离近似软接触影。
    if(mode==1 || mode==4 || mode==5 || mode==0){
      float shadow = 0.;
      for(int i=0;i<6;i++){
        if(i>=boxCount) break;
        vec3 d = p-boxCenter[i];
        vec3 edge = max(abs(d)-boxRadius[i],vec3(0.));
        float gap = length(edge);
        float shade = exp(-gap*13.)*.18 + exp(-gap*55.)*.3;
        shadow = max(shadow,shade*(.8-.2*sign(d.y)));
      }
      c *= 1.-shadow;
    }
    if(mode==2 || mode==3){
      c *= 1.-.45*max(contact.r,mode==2 ? contact.g : contact.b);
      if(mode==3) light += sun*(.034+.21*pool);
      if(mode==2) light *= 1.-.18*contact.b;
    }
    if(mode==5){
      float band = .69 + .21*sin(R.y*9.)+.065*sin(R.y*21.)+.14*pow(abs(R.z),6.);
      c = c*band + vec3(.3)*pow(max(0.,R.y),12.);
    }
    if(mode==0) c *= 1.-.19*contact.b*exp(-top*1.8)-.12*exp(-bottom*5.);
    c *= light;
    float sheen = gloss * min(shine,1.) * (.54+.46*pow(1.-abs(dot(V,N)),2.));
    c = mix(c,sun*vec3(.84,.92,1.05),sheen) + lamp*pool*gloss*.24;
    float alpha = 1.;
    if(mode==6){
      float fresnel = pow(1.-abs(dot(V,N)),3.);
      c = sun*vec3(.75,.86,.95)+lamp*.52;
      alpha = .11+.49*fresnel+.08*night+.085*(1.-smoothstep(.9,1.,p.y));
    }
    if(mode==7) c = mix(c,vec3(1.,.985,.90),bulb);
    if(mode==8){
      vec3 ray = normalize(p-mix(cameraPosition,center,.55));
      vec2 panorama = vec2(atan(ray.z,ray.x)*.63662+.5,.53-ray.y*1.52);
      vec3 trees = sampleAt(vec2(mirrorUV(panorama).x,clamp(panorama.y,.002,.998)),.7);
      vec2 pavement = vec2(mirrorUV(panorama).x, clamp(1.27+ray.y*1.51,.006,.994));
      trees = mix(trees,texture2D(lower,pavement,.8).rgb,smoothstep(.83,.994,panorama.y));
      trees = mix(trees,vec3(.78,.89,1.),smoothstep(.21,.38,ray.y));
      c = sun*(trees*1.28+.115);
    }
    // 平滑滚降高光，保留靠窗白墙与白瓷的纹理。
    vec3 hot = max(vec3(0.),c-.83);
    c = min(c,vec3(.83)) + .17*hot/(hot+.17);
    gl_FragColor = vec4(c,alpha);
  }
`;

function geometry(part: Part) {
  const [w,h,d] = part.size;
  switch (part.shape) {
    case "plate": return new THREE.PlaneGeometry(w,h);
    case "round": return new THREE.CylinderGeometry(w/2,w/2,h,36).scale(1,1,d/w);
    case "oval": return new THREE.SphereGeometry(1,32,20).scale(w/2,h/2,d/2);
    case "pipe": return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(part.path!.map(p => new THREE.Vector3(...p))),36,part.radius,12);
    default: return part.radius ? new RoundedBoxGeometry(w,h,d,2,part.radius) : new THREE.BoxGeometry(w,h,d);
  }
}

export function makeReconstruction(space: RentalSpace, scene: THREE.Scene, solids: Solid[], draw: () => void) {
  const data = (space as RentalSpace & { reconstruction?: Reconstruction }).reconstruction;
  if (!data?.images || !data.styles || !data.rooms || !Array.isArray(data.parts)) return;
  const images = Object.entries(data.images);
  if (!images.length || images.length > 16 || data.parts.length > 1000 ||
      images.some(([,s]) => typeof s !== "string" || s.length > 4000000 || !/^UklGR[a-zA-Z0-9+/]+=*$/.test(s))) return;

  const root = new THREE.Group(), high = new THREE.Group();
  root.visible = false;
  root.add(high);
  const trash = new Set<{ dispose(): void }>();
  const swaps: { mesh: THREE.Mesh; old: THREE.Mesh["material"]; next: THREE.Material }[] = [];
  let disposed = false, loaded = 0, active = false;
  function dispose() {
    disposed = true;
    for (const { mesh, old } of swaps) mesh.material = old;
    scene.remove(root);
    trash.forEach(obj => obj.dispose());
  }
  try {
    // 只接受模型自带的 WebP，不让房源数据指定外部请求或着色器。
    const loader = new THREE.TextureLoader(), textures = new Map<string, THREE.Texture>();
    for (const [id, bytes] of images) {
      const map = loader.load("data:image/webp;base64," + bytes, t => {
        if (disposed) return t.dispose();
        if (++loaded === images.length) draw();
      });
      map.anisotropy = 4;
      textures.set(id,map);
      trash.add(map);
    }
    const white = new THREE.DataTexture(new Uint8Array([255,255,255,255]),1,1);
    white.needsUpdate = true;
    trash.add(white);
    const { map, bounds } = contacts(space,solids);
    trash.add(map);
    const materials = new Map<string, THREE.Material>();
    const modes = ["plain","wall","floor","ceiling","plaster","metal","glass","lamp","outside"];
    const source = solids.map(s => s.mesh.material).find(m => m instanceof THREE.ShaderMaterial && m.uniforms.uSky);
    const lighting = source instanceof THREE.ShaderMaterial ? source.uniforms : {};
    function material(id: string, roomId = "") {
      const room = data!.rooms[roomId];
      const key = roomId + "/" + id;
      const cached = materials.get(key);
      if (cached) return cached;
      const style = data!.styles[id];
      if (!style || (style.image && !textures.has(style.image))) throw new Error("找不到漫游材质");
      const glass = style.kind === "glass", outside = style.kind === "outside";
      const pos = [new THREE.Vector4(0,0,0,0),new THREE.Vector4(0,0,0,0)];
      const axis = pos.map(v => v.clone());
      room?.windows?.slice(0,2).forEach((win,i) => {
        pos[i].set(...win.center,win.width/2);
        axis[i].set(...win.out,win.height/2,win.depth);
      });
      const casters = room?.casters?.slice(0,6) ?? [];
      const centers = Array.from({ length: 6 }, () => new THREE.Vector3());
      const radii = centers.map(v => v.clone());
      casters.forEach(({ center, size }, i) => {
        centers[i].set(...center);
        radii[i].set(...size).multiplyScalar(.5);
      });
      const mat = new THREE.ShaderMaterial({
        vertexShader, fragmentShader, transparent: glass, depthWrite: !glass,
        side: outside ? THREE.BackSide : glass ? THREE.DoubleSide : THREE.FrontSide,
        visible: style.kind !== "hidden",
        uniforms: {
          sky: lighting.uSky ?? { value: 0 }, bulb: lighting.uLamp ?? { value: 0 },
          lightPos: { value: new THREE.Vector3(...(room?.light ?? [0,0,0] as Point)) },
          windowPos: { value: pos }, windowAxis: { value: axis },
          boxCount: { value: casters.length }, boxCenter: { value: centers }, boxRadius: { value: radii },
          ao: { value: map }, bounds: { value: bounds }, ceiling: { value: space.ceiling },
          mode: { value: modes.indexOf(style.kind ?? "plain") },
          tint: { value: new THREE.Color(style.color ?? "#ffffff").convertLinearToSRGB() },
          photo: { value: style.image ? textures.get(style.image) : white },
          lower: { value: textures.get(style.lower ?? style.image ?? "") ?? white },
          center: { value: new THREE.Vector3() },
          crop: { value: new THREE.Vector4(...(style.crop ?? [0,0,1,1] as Rect)) },
          period: { value: style.repeat ?? 0 }, gloss: { value: style.gloss ?? 0 },
        },
      });
      materials.set(key,mat);
      trash.add(mat);
      return mat;
    }
    for (const { mesh, panels: [panel] } of solids) {
      const room = data.rooms[panel.room];
      if (!room || panel.when) continue;
      const key = panel.box === undefined ? panel.kind : space.boxes[panel.box].name;
      const id = room.surfaces[key];
      if (id) swaps.push({ mesh, old: mesh.material, next: material(id,panel.room) });
    }
    for (const part of data.parts) {
      const geo = geometry(part);
      trash.add(geo);
      const mat = material(part.style,part.room);
      if (data.styles[part.style].kind === "outside" && mat instanceof THREE.ShaderMaterial) {
        mat.uniforms.center.value.set(...part.at);
      }
      const mesh = new THREE.Mesh(geo,mat);
      mesh.position.set(...part.at);
      if (part.rotation) mesh.rotation.set(...part.rotation);
      (part.high ? high : root).add(mesh);
    }
    scene.add(root);
    return {
      dispose,
      surfaces: materials.values(),
      get active() { return active; },
      update(above: boolean, marks: boolean) {
        const enabled = loaded === images.length && !marks;
        high.visible = !above;
        if (active === enabled) return;
        root.visible = active = enabled;
        for (const { mesh, old, next } of swaps) mesh.material = active ? next : old;
      },
    };
  } catch (error) {
    console.warn("室内补全数据有误，保留原有投影", error);
    dispose();
  }
}
