import * as THREE from "three";
import type { Furniture, RentalSpace } from "../lib/housing-space";

// 材质随房间私有存储。保留原模型的法线、接缝和光照，桌面和布料随物体移动。
export function furnitureFinish(space: RentalSpace, draw: () => void) {
  const data = (space as RentalSpace & { upholstery?: Record<string,string> }).upholstery;
  if (!data) return;
  const loader = new THREE.TextureLoader();
  const textures = new Map<string,THREE.Texture>();
  const seen = new WeakSet<THREE.Material>();
  let closed = false;
  function texture(id: string) {
    const bytes = data?.[id];
    if (typeof bytes !== "string" || bytes.length>1500000 || !/^UklGR[\w+/]+=*$/.test(bytes)) return;
    const loaded = textures.get(id);
    if (loaded) return loaded;
    const map = loader.load("data:image/webp;base64,"+bytes, () => { if (!closed) draw(); });
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 6;
    map.wrapS = map.wrapT = THREE.MirroredRepeatWrapping;
    textures.set(id,map);
    return map;
  }
  function apply(mesh: THREE.Mesh, mat: THREE.Material, kind: Furniture["kind"]) {
    if (seen.has(mat) || mat.transparent) return;
    const simple = mat instanceof THREE.MeshLambertMaterial;
    const screen = kind==="desk" && mat instanceof THREE.MeshBasicMaterial && mat.map;
    const wood = kind==="desk" && (simple || (mat instanceof THREE.MeshStandardMaterial && mat.map));
    const bed = ["bed","double","futon"].includes(kind);
    const id = screen ? "monitor" : wood ? "desk" : bed && (simple || /duvet|sheet|pillow|linen|matress/i.test(mat.name))
      ? "linen" : kind==="chair" && (simple || /fabric|weave/i.test(mat.name)) ? "seat" : "";
    if (!id) return;
    const map = texture(id);
    if (!map) return;
    seen.add(mat);
    const hasUV = !!mesh.geometry.attributes.uv;
    const sampler = hasUV && (screen || wood) ? "uv" :
      "mix(position.xz, vec2(position.x+position.z,position.y),step(abs(normal.y),.55))";
    // 被套使用原有褶皱和明暗，再叠加纤维细节。屏幕不受窗光二次照亮。
    const dye = screen ? "texel * .86" : wood ? "texel * .88" :
      id==="linen" ? "diffuseColor.rgb * mix(vec3(1.),texel*1.14,.87)" :
      "diffuseColor.rgb * clamp(.48 + texel * 5.,.5,1.55)";
    const key = mat.customProgramCacheKey(), compile = mat.onBeforeCompile;
    mat.customProgramCacheKey = () => key + ":weave:" + id + Number(hasUV);
    mat.onBeforeCompile = function(shader,renderer) {
      compile.call(this,shader,renderer);
      shader.uniforms.grain = {value:map};
      shader.vertexShader = "varying vec2 weaveUV;\n" + shader.vertexShader.replace("#include <begin_vertex>",
        "#include <begin_vertex>\nweaveUV="+sampler+"*"+(id==="seat"?"4.":id==="linen"?"1.65":"1.")+";");
      shader.fragmentShader = "uniform sampler2D grain; varying vec2 weaveUV;\n" + shader.fragmentShader.replace("#include <map_fragment>",
        "#include <map_fragment>\nvec3 texel=texture2D(grain,weaveUV).rgb; diffuseColor.rgb="+dye+";");
    };
    mat.needsUpdate = true;
  }
  return {
    dress(root: THREE.Object3D,kind: Furniture["kind"]) {
      root.traverse(child => {
        if (child instanceof THREE.Mesh) for (const mat of [child.material].flat()) apply(child,mat,kind);
      });
    },
    dispose() { closed=true; textures.forEach(t=>t.dispose()); textures.clear(); },
  };
}

// 只有原摆放、原光照、同机位时才补上细化过的投影。离开锚点即由活动模型接管，
// 这样拖动桌椅、清空房间或打开冰箱后不会留下另一套家具。
export function defaultArrangement(space:RentalSpace, items:Furniture[], doors:boolean[]) {
  const current=space.furniture;
  return current?.length===items.length && space.openings.every((o,i)=>o.open===doors[i]) &&
    current.every((a,i) => {
      const b=items[i];
      return a.kind===b.kind && a.turn===b.turn && a.at.every((v,j)=>v===b.at[j]) &&
        a.size.every((v,j)=>v===b.size[j]) && ("look" in a ? a.look : undefined)===("look" in b ? b.look : undefined);
    });
}

export function furnishedView(scene:THREE.Scene, points:ReturnType<typeof import("./housing-panorama").panoramaPoints>, draw:()=>void) {
  if (!points.some(p=>p.staged?.focus)) return;
  const material=new THREE.ShaderMaterial({
    uniforms:{ photo:{value:null as THREE.Texture|null}, opacity:{value:0} },
    transparent:true, depthTest:false,depthWrite:false,
    vertexShader:`varying vec2 v;
      void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 v; uniform sampler2D photo;uniform float opacity;
      void main(){vec2 border=abs(2.*v-1.);
        float a=1.-smoothstep(.84,.996,max(border.x,border.y));
        gl_FragColor=vec4(texture2D(photo,v).rgb,opacity*a);}`,
  });
  const panel=new THREE.Mesh(new THREE.PlaneGeometry(.753554*1.5,.753554),material);
  panel.renderOrder=999;
  panel.raycast=()=>{};
  panel.visible=false;
  scene.add(panel);
  const loader=new THREE.TextureLoader();
  let selected:number|undefined, map:THREE.Texture|undefined;
  return {
    update(camera:THREE.Camera,index:number|undefined) {
      panel.visible=false;
      const p=index===undefined ? undefined : points[index];
      if (!p?.staged?.focus) return;
      const [x,y,z,heading]=p.pose;
      const d=Math.hypot(camera.position.x-x,camera.position.z-z);
      if (d>.65 || Math.abs(camera.position.y-y)>.17) return;
      if (index!==selected) {
        selected=index;
        map?.dispose();
        material.uniforms.photo.value=null;
        map=loader.load("data:image/webp;base64,"+p.staged.focus,t=>{
          if (t!==map) return;
          material.uniforms.photo.value=t;
          draw();
        });
      }
      if (!material.uniforms.photo.value || d>=.2) return;
      material.uniforms.opacity.value=1-THREE.MathUtils.smoothstep(d,.012,.2);
      panel.rotation.set(p.pitch,-(p.heading??heading),0,"YXZ");
      panel.position.copy(camera.position);
      panel.translateZ(-.5);
      panel.visible=true;
    },
    dispose() {
      scene.remove(panel);
      map?.dispose();
      map=undefined;
      panel.geometry.dispose();
      material.dispose();
    },
  };
}
