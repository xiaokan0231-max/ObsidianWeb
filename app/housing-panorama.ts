// 球面图只为已建模的固定表面上色。深度图来自同一机位的空房，不把模拟家具烘进房间。
import * as THREE from "three";
import type { RentalSpace } from "../lib/housing-space";

type Detail = { heading?: number; pitch: number; image: string };

type Panorama = {
  label: [string, string];
  pose: [x: number, height: number, z: number, heading: number];
  pitch: number;
  heading?: number;
  image: string;
  depth: string;
  staged?: { focus?: string; image: string; depth: string };
  focus?: Detail;
  reverse?: Detail;
};

function webp(data: unknown) {
  return typeof data === "string" && data.length < 4000000 && data.startsWith("UklGR");
}

export function panoramaPoints(space: RentalSpace): Panorama[] {
  return validPoints((space as RentalSpace & { panoramas?: Panorama[] }).panoramas);
}

// 过渡机位独立存放，只参与沿途投影，不改变可选地点、地图编号和键盘顺序。
export function panoramaSteps(space: RentalSpace): Panorama[] {
  return validPoints((space as RentalSpace & { panoramaSteps?: Panorama[] }).panoramaSteps);
}

function validDetail(d?: Detail) {
  return !d || (Number.isFinite(d.pitch) && (d.heading === undefined || Number.isFinite(d.heading)) && webp(d.image));
}

function validPoints(list?: Panorama[]): Panorama[] {
  if (!Array.isArray(list) || list.length > 16) return [];
  return list.filter(p => p && Array.isArray(p.pose) && p.pose.length === 4 && p.pose.every(Number.isFinite)
    && Number.isFinite(p.pitch) && (p.heading === undefined || Number.isFinite(p.heading)) && Array.isArray(p.label) && p.label.length === 2 && p.label.every(s => typeof s === "string")
    && (!p.staged || ((p.staged.focus===undefined || webp(p.staged.focus)) && webp(p.staged.image) && typeof p.staged.depth==="string" && p.staged.depth.length<1500000 && p.staged.depth.startsWith("iVBORw0KGgo")))
    && webp(p.image) && validDetail(p.focus) && validDetail(p.reverse)
    && typeof p.depth === "string" && p.depth.length < 1500000 && p.depth.startsWith("iVBORw0KGgo"));
}

// 一次最多使用三个相邻机位。在第四个机位超过第三个之前，把第三个权重降到零。
export function nearestPanoramas(points: Panorama[], camera: THREE.Vector3) {
  const order = points.map(({ pose: [x,y,z] }, index) => ({
    index, d2: (camera.x-x)**2 + (camera.y-y)**2 + (camera.z-z)**2,
  })).sort((a,b) => a.d2-b.d2);
  const edge = order[3]?.d2 ?? Infinity;
  return order.slice(0,3).map(({ index,d2 }, i) => ({
    index, weight: ((.027 + order[0].d2) / (.027 + d2)) ** 3 * (i === 0 ? 1 : THREE.MathUtils.smoothstep(edge-d2, 0, .32)),
  }));
}

const fragment = `
  varying vec3 panoWorld;
  uniform vec4 panoAt[3];
  uniform vec3 panoWeights, panoLight, panoTilt, panoHeading;
  uniform sampler2D panoColor[3], panoDepth[3], panoFocus[3];

  // 对同一个世界坐标逐机位检查可见性。被门套、柱子或柜体挡住时，沿用真实几何的材质。
  vec4 projectPanorama(vec4 at, float weight, sampler2D picture, sampler2D ranges, sampler2D detail, float tilt, float heading) {
    if(weight<.0001) return vec4(0.);
    vec3 delta=panoWorld-at.xyz;
    // 正好站到机位时，抵消拍摄高度与默认眼高之间的小偏差，防止窗框被切成两段。
    vec3 shift=cameraPosition-at.xyz;
    float aligned=(1.-smoothstep(.015,.38,length(shift.xz)))*(1.-smoothstep(.16,.3,abs(shift.y)));
    delta.y-=aligned*shift.y;
    float dist=max(.0001,length(delta));
    vec3 ray=delta/dist;
    vec2 uv=vec2(.5+(atan(ray.x,-ray.z)-at.w)*.1591549431,
                 .5+asin(clamp(ray.y,-1.,1.))*.3183098862);
    float z=texture2D(ranges,uv).r;
    float gap=abs(min(dist,12.)-12.*z*z);
    float tolerance=.025+.017*dist;
    float visible=1.-smoothstep(tolerance,2.4*tolerance,gap);
    // 两极与跨经度接缝处不能直接用隐式纹理导数。
    vec2 dx=dFdx(uv), dy=dFdy(uv);
    dx.x-=floor(dx.x+.5); dy.x-=floor(dy.x+.5);
    vec3 photo=textureGrad(picture,uv,dx,dy).rgb;
    float seam=min(fract(uv.x),1.-fract(uv.x));
    if(seam<.012) {
      vec3 opposite=textureGrad(picture,vec2(-uv.x,uv.y),dx,dy).rgb;
      photo=mix(photo,opposite,.5*(1.-smoothstep(0.,.012,seam)));
    }
    // 同机位向前拍摄的 3:2 高清视角，垂直视场 74 度。视野边缘过渡到球面。
    if(abs(tilt)<1.58) {
      vec2 front=vec2(sin(heading),-cos(heading));
      float f=dot(ray.xz,front);
      float v=ray.y*cos(tilt)-f*sin(tilt), w=f*cos(tilt)+ray.y*sin(tilt);
      vec2 q=vec2(dot(ray.xz,vec2(-front.y,front.x))/1.5,v)/(.753554*max(w,.001));
      float fade=(1.-smoothstep(.82,.995,max(abs(q.x),abs(q.y))))*step(.01,w);
      vec3 sharp=texture2D(detail,.5+.5*q).rgb;
      float gapRGB=distance(photo,sharp);
      photo=mix(photo,sharp,mix(fade,smoothstep(.38,.62,fade),smoothstep(.07,.34,gapRGB)));
    }
    float angle=dot(ray,normalize(panoWorld-cameraPosition));
    float confidence=visible*smoothstep(-.12,.48,angle);
    float nearCamera=max(aligned,1.-smoothstep(.11,.4,length(shift)));
    float amount=weight*mix(confidence,1.,nearCamera);
    return vec4(photo*amount,amount);
  }
  // 可见性最高的机位决定轮廓。只让颜色接近的邻居参与曝光过渡，保留遮挡检查的总覆盖率。
  vec4 agree(vec4 sampleColor, vec3 reference) {
    vec3 diff=sampleColor.rgb/max(.0001,sampleColor.a)-reference;
    return sampleColor*(1.-smoothstep(.0064,.09,dot(diff,diff)));
  }
  vec3 panoramaFinish(vec3 base){
    if(panoWeights.x<=0.) return base;
    vec4 a=projectPanorama(panoAt[0],panoWeights.x,panoColor[0],panoDepth[0],panoFocus[0],panoTilt.x,panoHeading.x);
    vec4 b=projectPanorama(panoAt[1],panoWeights.y,panoColor[1],panoDepth[1],panoFocus[1],panoTilt.y,panoHeading.y);
    vec4 c=projectPanorama(panoAt[2],panoWeights.z,panoColor[2],panoDepth[2],panoFocus[2],panoTilt.z,panoHeading.z);
    float strength=smoothstep(.0002,.025,a.a+b.a+c.a);
    vec4 lead=a.a>=b.a ? a : b;
    if(c.a>lead.a) lead=c;
    vec3 reference=lead.rgb/max(.0001,lead.a);
    vec4 sum=agree(a,reference)+agree(b,reference)+agree(c,reference);
    // 靠近细小构件时保留近景材质的高频细节。
    float nearDetail=(1.-smoothstep(.18,.86,length(panoWorld-cameraPosition)))
      *smoothstep(.04,.38,distance(cameraPosition.xz,panoAt[0].xz));
    vec3 rgb=(sum.rgb/max(.0001,sum.a))*panoLight;
    return mix(base,rgb,strength*(.985-.41*nearDetail));
  }
`;

export function makePanoramaLayer(space: RentalSpace, draw: () => void) {
  const stops = panoramaPoints(space);
  if (!stops.length) return;
  const points = stops.concat(panoramaSteps(space));
  const loader = new THREE.TextureLoader();
  const pending = points.map(() => 2);
  let disposed = false, current: number | undefined;
  const visible = new Set<number>();
  // 同时只有三个机位可能上屏。其余大图等到靠近时加载，回头还能复用上一个机位。
  const details = new Map<number, THREE.Texture>();
  function load(encoded: string, depth: boolean, index: number) {
    const texture = loader.load("data:image/" + (depth ? "png" : "webp") + ";base64," + encoded, () => {
      if (disposed) return;
      const map=maps.get(index);
      if (map && (depth ? map.ranges : map.picture)===texture && --pending[index]===0 && visible.has(index)) draw();
    });
    texture.wrapS = THREE.RepeatWrapping;
    if (depth) {
      texture.generateMipmaps = false;
      texture.minFilter = texture.magFilter = THREE.NearestFilter;
    } else texture.anisotropy = 4;
    return texture;
  }
  // 中间图按行进方向提前一站解码，远离后释放，避免在显存里常驻整套漫游。
  const maps = new Map<number,{picture: THREE.Texture; ranges: THREE.Texture}>();
  function ensure(i:number) {
    if (maps.has(i)) return;
    const { image,depth }=points[i];
    maps.set(i,{picture: load(image,false,i), ranges: load(depth,true,i)});
  }
  stops.forEach((_,i)=>ensure(i));
  const fallback=maps.get(0)!;
  const ready = new Set<number>();
  function detailAt(index: number) {
    const focus = points[index].focus;
    if (!focus) return;
    const cached = details.get(index);
    if (cached) return cached;
    const texture = loader.load("data:image/webp;base64," + focus.image, t => {
      if (disposed || details.get(index) !== t) return;
      ready.add(index);
      if (!pending[index] && visible.has(index)) draw();
    });
    texture.anisotropy = 4;
    details.set(index,texture);
    return texture;
  }
  const uniforms = {
    panoAt: { value: Array.from({ length: 3 }, () => new THREE.Vector4()) },
    panoWeights: { value: new THREE.Vector3() },
    panoLight: { value: new THREE.Vector3(1,1,1) },
    panoHeading: { value: new THREE.Vector3() },
    panoTilt: { value: new THREE.Vector3(5,5,5) },
    panoFocus: { value: Array<THREE.Texture>(3).fill(fallback.picture) },
    panoColor: { value: Array<THREE.Texture>(3).fill(fallback.picture) },
    panoDepth: { value: Array<THREE.Texture>(3).fill(fallback.ranges) },
  };
  const restore = new Map<THREE.Material, () => void>();

  function attach(material: THREE.Material) {
    if (restore.has(material) || material.transparent || !material.visible) return;
    const compile = material.onBeforeCompile, cache = material.customProgramCacheKey;
    const key = cache.call(material);
    material.customProgramCacheKey = () => key + ":room-panorama";
    material.onBeforeCompile = function(shader,renderer) {
      compile.call(this,shader,renderer);
      Object.assign(shader.uniforms,uniforms);
      shader.vertexShader = "varying vec3 panoWorld;\n" + shader.vertexShader.replace(/void main\s*\(\s*\)\s*\{/,
        "$&\n panoWorld=(modelMatrix*vec4(position,1.)).xyz;\n");
      shader.fragmentShader = fragment + shader.fragmentShader.replace(/}\s*$/, "\n gl_FragColor.rgb=panoramaFinish(gl_FragColor.rgb);\n}");
    };
    material.needsUpdate = true;
    restore.set(material, () => {
      material.onBeforeCompile = compile;
      material.customProgramCacheKey = cache;
      material.needsUpdate = true;
    });
  }
  return {
    attach,
    get current() { return current; },
    update(camera: THREE.Vector3, enabled: boolean, sky: number, lamp: number) {
      const weights = uniforms.panoWeights.value;
      weights.set(0,0,0);
      current = undefined;
      visible.clear();
      if (!enabled) return;
      const nearby=nearestPanoramas(points,camera);
      for (const {index} of nearby) ensure(index);
      // 未就绪时沿用已解码的投影，不能在门口突然露出底模。
      const nearest=nearby.filter(p=>!pending[p.index] && p.weight>0);
      if (!nearest.length) nearest.push(...nearestPanoramas(stops,camera));
      for (const [i,map] of maps) {
        if (maps.size<=stops.length+5) break;
        if (i<stops.length || nearby.some(p=>p.index===i)) continue;
        maps.delete(i);
        pending[i]=2;
        map.picture.dispose();
        map.ranges.dispose();
      }
      for (const {index} of nearby) visible.add(index);
      for (const { index } of nearest) {
        visible.add(index);
        detailAt(index);
      }
      for (const [index, texture] of details) {
        if (details.size <= 4) break;
        if (visible.has(index)) continue;
        texture.dispose();
        ready.delete(index);
        details.delete(index);
      }
      // WebGL 也会绑定零权重的纹理槽，不可在槽里保留已释放的旧图。
      for (let i=nearest.length;i<3;i++) {
        uniforms.panoColor.value[i]=uniforms.panoFocus.value[i]=fallback.picture;
        uniforms.panoDepth.value[i]=fallback.ranges;
      }
      if (pending[nearest[0].index]) return;
      current = nearest[0].index<stops.length ? nearest[0].index : undefined;
      const tint = uniforms.panoLight.value;
      if (sky === 2) tint.set(.17,.23,.36);
      else if (sky === 1) tint.set(1,.77,.58);
      else tint.set(1,1,1);
      if (lamp) tint.addScaledVector(new THREE.Vector3(1,.84,.65),sky === 2 ? .73 : .12);
      nearest.forEach(({index,weight},i) => {
        if (pending[index]) return;
        uniforms.panoAt.value[i].set(...points[index].pose);
        const map=maps.get(index)!;
        uniforms.panoColor.value[i] = map.picture;
        uniforms.panoDepth.value[i] = map.ranges;
        const detail=ready.has(index) && details.get(index);
        uniforms.panoFocus.value[i] = detail || map.picture;
        uniforms.panoHeading.value.setComponent(i, points[index].focus?.heading ?? points[index].pose[3]);
        uniforms.panoTilt.value.setComponent(i, detail ? points[index].focus!.pitch : 5);
        weights.setComponent(i,weight / nearest[0].weight);
      });
    },
    dispose() {
      disposed = true;
      restore.forEach(reset => reset());
      maps.forEach(({ picture,ranges }) => { picture.dispose(); ranges.dispose(); });
      details.forEach(t => t.dispose());
      details.clear();
    },
  };
}
