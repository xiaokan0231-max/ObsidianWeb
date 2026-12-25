// 房间漫游的 three.js 部分。只允许被 housing-space.tsx 引用，它本身按需加载，three 才不会进首屏。
import { walkRoute, walkTrack } from "./housing-panorama-motion";
import { prefersReducedMotion as lessPanoramaMotion } from "../lib/motion";
import { defaultArrangement, furnitureFinish, furnishedView } from "./housing-furniture-finish";
import * as THREE from "three";
import { makePanoramaLayer, panoramaPoints } from "./housing-panorama";
import { hasReconstruction, makeReconstruction } from "./housing-reconstruction";
import {
  beyond, boxPanels, canStand, conflicts, footprint, groundAt, groundLevels, OVERHEAD, project, roomAt, skipped, spacePanels, throughDoor,
  type Furniture, type FurnitureKind, type Panel, type PlanRect, type RentalSpace, type SpacePhoto, type Surface,
} from "../lib/housing-space";

const EYE = 1.55, WALK = 1.5, TURN = 1.9, DOWN = -0.2;
const NEAR = 0.05, FAR = 20;
export type Sight = { generated?: boolean; panorama?: number; source: "own" | "other" | "none"; photo?: SpacePhoto };
type Events = {
  /** 每一帧都可能来，页面直接改小地图上的箭头，不重新渲染。 */
  onMove(x: number, y: number, turn: number, above: boolean): void;
  onSight(sight: Sight): void;
  onDoors(open: boolean[]): void;
  onSelect(index: number | null): void;
  onAbove(above: boolean): void;
  onFurniture(items: Furniture[]): void;
};

const vertex = `
  varying vec3 vWorld; varying vec3 vNormal2; varying vec3 vTint;
  attribute vec3 tint;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz; vNormal2 = normalize(mat3(modelMatrix) * normal); vTint = tint;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

/**
 * 每个像素自己去问：哪张照片拍到了我？排在前面的照片优先，边缘淡出后由下一张补。
 * 有水印的部分不算数，但整张照片另记在 spare 里垫底，没有干净的照片时才露出来。
 * 深度图记着每张照片当时能看到多远，被灶台、梁挡住的墙就不会贴上灶台的样子。
 * 没有照片的地方留底色，画淡斜线；用了别的房间的照片，盖一层淡黄。
 */
const fragment = (count: number) => `
  varying vec3 vWorld; varying vec3 vNormal2; varying vec3 vTint;
  uniform float uMarks;
  ${count ? `uniform mat4 uView[${count}]; uniform vec3 uFrom[${count}]; uniform vec3 uGain[${count}]; uniform float uOther[${count}]; uniform vec4 uHide[${count * 2}]; uniform vec4 uStamp[${count * 2}]; uniform vec3 uCut[${count}];` : ""}
  ${Array.from({ length: count }, (_, i) => `uniform sampler2D uPhoto${i}; uniform sampler2D uDepth${i};`).join("\n")}
  ${count ? `
  // 框里全不用，框外一小圈慢慢淡出，两张照片交界的地方才不会有一条硬边。
  float hidden(vec2 uv, vec4 box) {
    vec2 in0 = smoothstep(box.xy - 0.02, box.xy, uv), in1 = 1.0 - smoothstep(box.zw, box.zw + 0.02, uv);
    return in0.x * in0.y * in1.x * in1.y;
  }
  float seen(int i, mat4 view, vec3 from, sampler2D depth, out vec2 uv) {
    vec4 clip = view * vec4(vWorld, 1.0);
    if (clip.w < ${NEAR.toFixed(2)}) return 0.0;
    uv = clip.xy / clip.w * 0.5 + 0.5;
    float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    if (edge <= 0.0) return 0.0;
    float facing = dot(vNormal2, normalize(from - vWorld));
    float d = texture2D(depth, uv).r;
    float nearest = ${(NEAR * FAR).toFixed(2)} / (${FAR.toFixed(1)} - d * ${(FAR - NEAR).toFixed(2)});
    float slack = 0.03 + 0.09 * (1.0 - facing);
    return smoothstep(0.0, 0.05, edge) * smoothstep(0.03, 0.12, facing) * (1.0 - smoothstep(slack, slack + 0.05, clip.w - nearest));
  }` : ""}
  void main() {
    vec3 light = normalize(vec3(0.35, 0.9, 0.5));
    vec3 plain = vTint * (0.86 + 0.14 * dot(vNormal2, light));
    vec3 color = vec3(0.0); float left = 1.0; float borrowed = 0.0;
    vec3 spare = vec3(0.0); float bare = 1.0; float lent = 0.0;
    ${Array.from({ length: count }, (_, i) => `{
      vec2 uv; float a = seen(${i}, uView[${i}], uFrom[${i}], uDepth${i}, uv);
      if (a > 0.0) {
        a *= 1.0 - max(hidden(uv, uHide[${i * 2}]), hidden(uv, uHide[${i * 2 + 1}]));
        a *= 1.0 - smoothstep(-0.015, 0.0, dot(uCut[${i}], vec3(uv, 1.0)));
        vec3 shot = min(texture2D(uPhoto${i}, uv).rgb * uGain[${i}], vec3(1.0));
        float b = a; a *= 1.0 - max(hidden(uv, uStamp[${i * 2}]), hidden(uv, uStamp[${i * 2 + 1}]));
        color += left * a * shot; borrowed += left * a * uOther[${i}]; left *= 1.0 - a;
        spare += bare * b * shot; lent += bare * b * uOther[${i}]; bare *= 1.0 - b;
      }
    }`).join("\n")}
    float stripe = fract((vWorld.x + vWorld.y + vWorld.z) * 7.0);
    float width = fwidth((vWorld.x + vWorld.y + vWorld.z) * 7.0);
    float line = 1.0 - smoothstep(0.09, 0.09 + width, stripe);
    color += left * (spare + bare * plain * (1.0 - 0.13 * uMarks * line * (1.0 - smoothstep(0.2, 0.7, width))));
    borrowed += left * lent;
    color = mix(color, color * vec3(1.0, 0.86, 0.6), 0.55 * uMarks * borrowed);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }`;

const quad = (panels: Pick<Panel, "origin" | "across" | "up" | "color">[]) => {
  const position: number[] = [], normal: number[] = [], tint: number[] = [], index: number[] = [];
  const color = new THREE.Color(), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  panels.forEach((panel, k) => {
    n.crossVectors(a.fromArray(panel.across), b.fromArray(panel.up)).normalize();
    color.set(panel.color);
    for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      position.push(...panel.origin.map((v, i) => v + s * panel.across[i] + t * panel.up[i]));
      normal.push(n.x, n.y, n.z);
      tint.push(color.r, color.g, color.b);
    }
    index.push(...[0, 1, 2, 0, 2, 3].map(i => i + k * 4));
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("tint", new THREE.Float32BufferAttribute(tint, 3));
  geometry.setIndex(index);
  return geometry;
};

/** 家具由几个方块拼成，能认出是什么就够。数值是占整件的比例，依次是左、前后、右、前后、下、上。 */
type Part = [number, number, number, number, number, number, string];
const legs = (color: string): Part[] => [[0, 0], [0.94, 0], [0, 0.9], [0.94, 0.9]].map(([x, z]) => [x, z, x + 0.06, z + 0.1, 0, 0.95, color]);
const parts: Record<FurnitureKind, Part[]> = {
  bed: [[0, 0, 1, 1, 0.1, 0.6, "#a98660"], [0.02, 0.02, 0.98, 0.99, 0.6, 0.95, "#eceae4"], [0.02, 0.3, 0.98, 0.99, 0.95, 1, "#8fabc4"], [0.18, 0.04, 0.82, 0.2, 0.95, 1.12, "#ffffff"]],
  double: [[0, 0, 1, 1, 0.1, 0.6, "#a98660"], [0.02, 0.02, 0.98, 0.99, 0.6, 0.95, "#eceae4"], [0.02, 0.3, 0.98, 0.99, 0.95, 1, "#8fabc4"], [0.07, 0.04, 0.46, 0.2, 0.95, 1.12, "#ffffff"], [0.54, 0.04, 0.93, 0.2, 0.95, 1.12, "#ffffff"]],
  futon: [[0, 0, 1, 1, 0, 0.6, "#f0ede6"], [0.02, 0.28, 0.98, 1, 0.6, 1, "#b9c7a7"], [0.22, 0.02, 0.78, 0.17, 0.6, 1.3, "#ffffff"]],
  desk: [[0, 0, 1, 1, 0.95, 1, "#c9a77a"], ...legs("#6d6a66")],
  table: [[0, 0, 1, 1, 0.95, 1, "#d3b58c"], ...legs("#9b7c56")],
  chair: [[0, 0, 1, 1, 0.5, 0.58, "#5e6b75"], [0, 0, 1, 0.12, 0.58, 1, "#5e6b75"], [0.03, 0.03, 0.13, 0.13, 0, 0.5, "#44474a"], [0.87, 0.03, 0.97, 0.13, 0, 0.5, "#44474a"], [0.03, 0.87, 0.13, 0.97, 0, 0.5, "#44474a"], [0.87, 0.87, 0.97, 0.97, 0, 0.5, "#44474a"]],
  sofa: [[0, 0, 1, 1, 0.08, 0.55, "#8a8f7c"], [0, 0, 1, 0.28, 0.55, 1, "#7d826f"], [0, 0.28, 0.12, 1, 0.55, 0.75, "#7d826f"], [0.88, 0.28, 1, 1, 0.55, 0.75, "#7d826f"]],
  wardrobe: [[0, 0, 1, 0.96, 0, 1, "#d9cdb8"], [0.01, 0.96, 0.495, 1, 0.03, 0.98, "#e6dcc9"], [0.505, 0.96, 0.99, 1, 0.03, 0.98, "#e6dcc9"]],
  shelf: [[0, 0, 1, 0.06, 0, 1, "#b9986d"], [0, 0, 0.04, 1, 0, 1, "#c9a77a"], [0.96, 0, 1, 1, 0, 1, "#c9a77a"], ...[0, 0.24, 0.48, 0.72, 0.98].map((h): Part => [0, 0, 1, 1, h, h + 0.02, "#c9a77a"])],
  fridge: [[0, 0, 1, 0.95, 0, 1, "#d5d9db"], [0.01, 0.95, 0.99, 1, 0.02, 0.6, "#e6e9ea"], [0.01, 0.95, 0.99, 1, 0.62, 0.99, "#e6e9ea"]],
  washer: [[0, 0, 1, 1, 0, 0.9, "#eef0f1"], [0, 0, 1, 0.25, 0.9, 1, "#dfe3e5"], [0.12, 0.32, 0.88, 0.95, 0.9, 0.93, "#aab4ba"]],
};

/** 与 project() 同一套数，写成矩阵交给显卡。 */
function photoCamera({ camera: { at, turn, focal }, size: [w, h] }: SpacePhoto, scale: number) {
  const camera = new THREE.PerspectiveCamera(2 * Math.atan(h / (2 * focal * w)) * 180 / Math.PI, w / h, NEAR, FAR);
  camera.position.set(at[0] / scale, at[2], at[1] / scale);
  camera.rotation.set(turn[1], turn[0], turn[2], "YXZ");
  camera.updateMatrixWorld();
  return camera;
}

export class SpaceStage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(68, 1, NEAR, 60);
  private uMarks = { value: 1 };
  private reconstruction?: ReturnType<typeof makeReconstruction>;
  private panorama?: ReturnType<typeof makePanoramaLayer>;
  private panoramic = true;
  private journey?: { track:ReturnType<typeof walkTrack>; elapsed:number };
  private stride = 0;
  private stopJourney() {
    this.journey=undefined;
    this.stride=0;
  }
  private photoFurniture?: ReturnType<typeof furnishedView>;
  private fabrics?: ReturnType<typeof furnitureFinish>;
  private leaves: { mesh: THREE.Mesh; opening: number; when: "open" | "closed" }[] = [];
  private solids: { mesh: THREE.Mesh; panels: Panel[] }[] = [];
  private overhead: THREE.Mesh[] = [];
  private pieces: THREE.Group[] = [];
  private outline = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ depthTest: false, transparent: true }));
  private ray = new THREE.Raycaster();
  private keys = new Set<string>();
  private target?: { x: number; y: number };
  private frame = 0;
  private last = 0;
  private x: number;
  private y: number;
  private turn: number;
  /** 视线跟着的地面高度。上台阶、过门槛时慢慢赶上脚下，不会一下子跳起来。 */
  private ground: number;
  private pitch = DOWN;
  private above = false;
  private orbit = { turn: 0, tilt: 1.15, far: 9 };
  private doors: boolean[];
  private selected: number | null = null;
  /** grab 是抓着的那点正下方的地面：离指针多远（画面像素），离家具中心多远（户型图像素）。 */
  private drag?: { x: number; y: number; moved: boolean; piece: boolean; grab?: { left: number; top: number; dx: number; dy: number } };
  private sight = "";
  private trash: { dispose(): void }[] = [];
  private stop = new AbortController();
  private resize: ResizeObserver;

  private canvas: HTMLCanvasElement;

  /** 画布由这里新建、关掉时整个扔掉：同一块画布不能换显卡上下文，留着会越开越多。 */
  constructor(private host: HTMLElement, label: string, private space: RentalSpace, private items: Furniture[], photoUrl: (file: string) => string, private events: Events) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.canvas = this.renderer.domElement;
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute("role", "application");
    this.canvas.setAttribute("aria-label", label);
    host.appendChild(this.canvas);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.scene.background = new THREE.Color("#c9d3da");
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#a89a86", 2.4));
    const sun = new THREE.DirectionalLight("#fff8ec", 1.1);
    sun.position.set(1.2, 3, 1.8);
    this.scene.add(sun);
    this.ray.near = NEAR;
    this.outline.renderOrder = 5;
    this.outline.visible = false;
    this.scene.add(this.outline);
    [this.x, this.y, this.turn] = space.start;
    this.ground = groundAt(space, this.x, this.y);
    this.doors = space.openings.map(o => o.open);
    this.build(photoUrl);
    this.reconstruction = makeReconstruction(space, this.scene, this.solids, () => this.draw());
    if (this.reconstruction) {
      this.uMarks.value = 0;
      this.trash.push(this.reconstruction);
      const layer = this.panorama = makePanoramaLayer(space, () => this.draw());
      if (layer) {
        this.trash.push(layer);
        this.fabrics = furnitureFinish(space, () => this.draw());
        if (this.fabrics) this.trash.push(this.fabrics);
        this.photoFurniture = furnishedView(this.scene,panoramaPoints(space),()=>this.draw());
        if (this.photoFurniture) this.trash.push(this.photoFurniture);
        for (const material of this.reconstruction.surfaces) layer.attach(material);
        // 只给固定设备补图。试摆的家具和它们的投影随后才加入场景。
        this.scene.traverse(node => {
          if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshStandardMaterial) layer.attach(node.material);
        });
      }
    }
    this.showDoors();
    this.placeFurniture();
    this.listen();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
    this.focus();
  }

  private build(photoUrl: (file: string) => string) {
    const { scale, photos } = this.space, panels = spacePanels(this.space);
    const loader = new THREE.TextureLoader();
    const empty = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    this.trash.push(empty);
    const shots = photos.map(photo => {
      const camera = photoCamera(photo, scale);
      const [w, h] = photo.size, k = 1024 / Math.max(w, h);
      const target = new THREE.WebGLRenderTarget(Math.round(w * k), Math.round(h * k), { depthTexture: new THREE.DepthTexture(Math.round(w * k), Math.round(h * k), THREE.UnsignedIntType) });
      this.trash.push(target);
      const areas = (list: PlanRect[] = []) => [0, 1].map(i => list[i]
        ? new THREE.Vector4(list[i][0] / w, 1 - list[i][3] / h, list[i][2] / w, 1 - list[i][1] / h) : new THREE.Vector4(2, 2, 2, 2));
      // 到斜线的距离在画面上是线性的，取三个角的值就能还原出系数。
      const cut = (x: number, y: number) => photo.cut ? beyond(photo.cut, x * w, (1 - y) * h) / w : -1;
      const shot = {
        photo, camera, target, hide: areas(photo.hide), stamp: areas(photo.stamp), cut: new THREE.Vector3(cut(1, 0) - cut(0, 0), cut(0, 1) - cut(0, 0), cut(0, 0)), map: { value: empty as THREE.Texture },
        view: new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      };
      // 读到之前当作没有照片，读不到就一直留底色。
      loader.load(photoUrl(photo.file), texture => {
        if (this.stop.signal.aborted) return texture.dispose();
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
        this.trash.push(texture);
        shot.map.value = texture;
        shot.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        this.draw();
      }, undefined, () => {});
      // 没读到图时让它什么都看不见。必须连 w 也清零，只缩成一点的话整间会变黑。
      shot.view.multiplyScalar(0);
      return shot;
    });
    const materials = new Map<string, THREE.ShaderMaterial>();
    const material = (room: string, kind: Panel["kind"]) => {
      const key = room + " " + kind, made = materials.get(key);
      if (made) return made;
      const own = kind === "frame" ? [] : shots.filter(({ photo }) => photo.room === room && (!photo.only || photo.only.includes(kind)));
      const uniforms: Record<string, THREE.IUniform> = { uMarks: this.uMarks };
      if (own.length) Object.assign(uniforms, {
        uView: { value: own.map(s => s.view) }, uFrom: { value: own.map(s => s.camera.position) }, uGain: { value: own.map(({ photo }) => new THREE.Vector3(...photo.gains?.[kind as Surface] ?? photo.gain)) },
        uOther: { value: own.map(s => s.photo.other ? 1 : 0) }, uHide: { value: own.flatMap(s => s.hide) }, uStamp: { value: own.flatMap(s => s.stamp) }, uCut: { value: own.map(s => s.cut) },
      });
      own.forEach((s, i) => { uniforms["uPhoto" + i] = s.map; uniforms["uDepth" + i] = { value: s.target.depthTexture }; });
      const result = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment(own.length), uniforms });
      materials.set(key, result);
      this.trash.push(result);
      return result;
    };
    const groups = new Map<string, Panel[]>();
    const separate = hasReconstruction(this.space);
    for (const panel of panels) {
      const high = panel.box !== undefined && this.space.boxes[panel.box].from >= OVERHEAD;
      const key = [panel.room, panel.kind, panel.opening ?? "", panel.when ?? "", high, separate ? panel.box : ""].join("|");
      groups.set(key, [...groups.get(key) ?? [], panel]);
    }
    for (const group of groups.values()) {
      const [{ room, kind, opening, when, box }] = group;
      const mesh = new THREE.Mesh(quad(group), material(room, kind));
      this.trash.push(mesh.geometry);
      this.scene.add(mesh);
      this.solids.push({ mesh, panels: group });
      if (box !== undefined && this.space.boxes[box].from >= OVERHEAD) this.overhead.push(mesh);
      if (opening !== undefined && when) this.leaves.push({ mesh, opening, when });
    }
    // 每张照片从它自己的位置看一遍，只看它拍的那间，门都当作关着，和拍照时一样。
    const flat = new THREE.MeshBasicMaterial(), both = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    this.trash.push(flat, both);
    const look = (shot: typeof shots[number], cover: THREE.Material, shown: (panel: Panel) => boolean) => {
      for (const { mesh, panels: [panel] } of this.solids) mesh.visible = panel.room === shot.photo.room && shown(panel);
      this.scene.overrideMaterial = cover;
      this.renderer.setRenderTarget(shot.target);
      this.renderer.render(this.scene, shot.camera);
    };
    for (const shot of shots) {
      look(shot, flat, panel => panel.when !== "open");
      if (!throughDoor(this.space, shot.photo)) continue;
      // 站在门外拍的：墙的背面叠在同一张深度图上，只剩门洞里看得到的部分。
      this.renderer.autoClear = false;
      look(shot, both, panel => panel.kind === "wall" && !panel.when);
      this.renderer.autoClear = true;
    }
    this.renderer.setRenderTarget(null);
    this.scene.overrideMaterial = null;
    for (const { mesh } of this.solids) mesh.visible = true;
  }

  private showDoors() {
    for (const { mesh, opening, when } of this.leaves) mesh.visible = this.doors[opening] === (when === "open");
  }
  private changeDoors(open: boolean[]) {
    this.stopJourney();
    this.doors = open;
    this.showDoors();
    this.placeFurniture();
    // 站在门口把门关上，人就到了墙里，挪到最近能站的地方。
    if (!canStand(this.space, open, this.x, this.y)) Object.assign(this, this.nearest(this.x, this.y));
    this.events.onDoors(open);
    this.draw();
    this.wake();
  }
  /** 只管能走人的门，柜门和窗不跟着一起开。 */
  setDoors(open: boolean) {
    this.changeDoors(this.space.openings.map((o, i) => o.open ? open : this.doors[i]));
    this.focus();
  }

  private listen() {
    const { signal } = this.stop, c = this.canvas;
    const moves: Record<string, string> = { KeyW: "go", ArrowUp: "go", KeyS: "back", ArrowDown: "back", KeyA: "left", KeyD: "right", ArrowLeft: "turnLeft", ArrowRight: "turnRight" };
    c.addEventListener("keydown", e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const edits: Record<string, () => void> = this.selected === null ? {} : { KeyR: () => this.rotate(), Delete: () => this.remove(), Backspace: () => this.remove() };
      if (!moves[e.code] && !edits[e.code]) return;
      // 整页也有单键快捷键，走动时不能顺带触发。
      e.preventDefault();
      e.stopPropagation();
      if (edits[e.code]) return edits[e.code]();
      this.stopJourney();
      this.keys.add(moves[e.code]);
      this.target = undefined;
      this.wake();
    }, { signal });
    window.addEventListener("keyup", e => { this.keys.delete(moves[e.code]); }, { signal });
    window.addEventListener("blur", () => this.keys.clear(), { signal });
    c.addEventListener("blur", () => this.keys.clear(), { signal });
    c.addEventListener("pointerdown", e => {
      this.stopJourney();
      if (e.button) return;
      this.focus();
      c.setPointerCapture(e.pointerId);
      const piece = this.pieceAt(e);
      this.drag = { x: e.clientX, y: e.clientY, moved: false, piece: piece !== null };
      if (!piece) return;
      this.select(piece.index);
      // 指针常落在柜子上半截，那条视线要到很远才碰到地面，甚至碰不到。所以跟着正下方的地面走。
      const box = c.getBoundingClientRect(), [x, y] = this.items[piece.index].at;
      const foot = new THREE.Vector3(piece.point.x, groundAt(this.space, piece.point.x * this.space.scale, piece.point.z * this.space.scale), piece.point.z);
      const ahead = foot.clone().applyMatrix4(this.camera.matrixWorldInverse).z < -NEAR;
      foot.project(this.camera);
      if (ahead) this.drag.grab = {
        left: box.left + (foot.x + 1) / 2 * box.width - e.clientX, top: box.top + (1 - foot.y) / 2 * box.height - e.clientY,
        dx: x - piece.point.x * this.space.scale, dy: y - piece.point.z * this.space.scale,
      };
    }, { signal });
    c.addEventListener("pointermove", e => {
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true; d.x = e.clientX; d.y = e.clientY;
      if (d.piece) {
        const spot = d.grab && this.floorAt({ clientX: e.clientX + d.grab.left, clientY: e.clientY + d.grab.top });
        if (spot && this.selected !== null) this.edit(this.selected, { at: [spot.x + d.grab!.dx, spot.y + d.grab!.dy] });
      } else if (this.above) {
        this.orbit.turn -= dx * 0.006;
        this.orbit.tilt = Math.min(1.55, Math.max(0.5, this.orbit.tilt + dy * 0.005));
        this.draw();
      } else {
        this.target = undefined;
        this.turn += dx * 0.0035;
        this.pitch = Math.min(1.35, Math.max(-1.35, this.pitch + dy * 0.0035));
        this.draw();
      }
    }, { signal });
    c.addEventListener("pointerup", e => {
      const d = this.drag;
      this.drag = undefined;
      if (!d || d.moved || d.piece) return;
      this.click(e);
    }, { signal });
    c.addEventListener("pointercancel", () => { this.drag = undefined; }, { signal });
    c.addEventListener("wheel", e => {
      if (!this.above) return;
      e.preventDefault();
      this.orbit.far = Math.min(16, Math.max(4, this.orbit.far * Math.exp(e.deltaY * 0.0012)));
      this.draw();
    }, { signal, passive: false });
  }

  private aim(e: { clientX: number; clientY: number }) {
    const box = this.canvas.getBoundingClientRect();
    this.ray.far = Infinity;
    this.ray.setFromCamera(new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, 1 - (e.clientY - box.top) / box.height * 2), this.camera);
  }
  private hitSolid(frames = true) {
    return this.ray.intersectObjects(this.solids.filter(s => s.mesh.visible && (frames || s.panels[0].kind !== "frame")).map(s => s.mesh), false)[0];
  }
  private pieceAt(e: PointerEvent) {
    this.aim(e);
    const hit = this.ray.intersectObjects(this.pieces, true)[0], wall = this.hitSolid();
    return hit && (!wall || hit.distance < wall.distance) ? { index: this.pieces.findIndex(group => group === hit.object.parent), point: hit.point } : null;
  }
  /** 指着的地面。隔着墙的不算，否则家具会被拖到隔壁或屋外，再也点不到。 */
  private floorAt(e: { clientX: number; clientY: number }) {
    this.aim(e);
    const wall = this.above ? undefined : this.hitSolid();
    // 地面有高低，从高的那层找起，先碰到哪层就是哪层。
    for (const high of groundLevels(this.space)) {
      const spot = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -high), new THREE.Vector3());
      if (!spot || wall && wall.distance <= spot.distanceTo(this.camera.position) - 0.02) continue;
      const x = spot.x * this.space.scale, y = spot.z * this.space.scale;
      if (roomAt(this.space, x, y) && groundAt(this.space, x, y) === high) return { x, y };
    }
  }
  private click(e: PointerEvent) {
    this.select(null);
    this.aim(e);
    const hit = this.hitSolid();
    if (!hit) return;
    const { panels } = this.solids.find(s => s.mesh === hit.object)!, [panel] = panels;
    const x = hit.point.x * this.space.scale, y = hit.point.z * this.space.scale;
    const step = panel.kind === "box" && hit.face!.normal.y > 0.5 && Math.abs(hit.point.y - groundAt(this.space, x, y)) < 0.01;
    // 点关着的门打开，点开着的门框关上。门洞的地面算地板。
    if (panel.opening !== undefined && !(panel.kind === "frame" && hit.face!.normal.y > 0.5)) {
      this.changeDoors(this.doors.map((open, i) => i === panel.opening ? !open : open));
    } else if (panel.kind === "floor" || panel.kind === "frame" || step) {
      if (this.above) return this.stand(x, y);
      this.target = { x, y };
      this.wake();
    }
  }

  /** 按 dt 秒推进一步。返回是否还要继续动。 */
  private advance(dt: number) {
    if (this.journey) {
      const {track}=this.journey;
      this.journey.elapsed+=dt;
      const eye=track.sample(this.journey.elapsed);
      this.x=eye.x*this.space.scale;
      this.y=eye.z*this.space.scale;
      this.turn=-eye.yaw;
      this.pitch=eye.pitch;
      this.stride=eye.height-EYE;
      this.ground+=(groundAt(this.space,this.x,this.y)-this.ground)*(1-Math.exp(-14*dt));
      if (this.journey.elapsed>=track.duration) this.stopJourney();
      return true;
    }
    const has = (key: string) => this.keys.has(key) ? 1 : 0;
    if (this.above) { this.keys.clear(); return false; }
    this.turn += (has("turnLeft") - has("turnRight")) * TURN * dt;
    let go = has("go") - has("back"), side = has("right") - has("left"), pace = WALK * this.space.scale * dt;
    if (this.target) {
      const dx = this.target.x - this.x, dy = this.target.y - this.y, far = Math.hypot(dx, dy);
      if (far < 2) this.target = undefined;
      else {
        pace = Math.min(pace, far);
        go = (-Math.sin(this.turn) * dx - Math.cos(this.turn) * dy) / far;
        side = (Math.cos(this.turn) * dx - Math.sin(this.turn) * dy) / far;
      }
    }
    const length = Math.hypot(go, side);
    if (length > 0) {
      const dx = (-Math.sin(this.turn) * go + Math.cos(this.turn) * side) / length * pace, dy = (-Math.cos(this.turn) * go - Math.sin(this.turn) * side) / length * pace;
      const before = [this.x, this.y];
      // 家具拖到人身上时放人出来，不然会卡在里面。
      const items = canStand(this.space, this.doors, this.x, this.y, this.items) ? this.items : [];
      // 分开试两个方向，贴着墙时会顺着滑，不会粘住。
      if (canStand(this.space, this.doors, this.x + dx, this.y, items)) this.x += dx;
      if (canStand(this.space, this.doors, this.x, this.y + dy, items)) this.y += dy;
      if (this.target && Math.hypot(this.x - before[0], this.y - before[1]) < pace * 0.2) this.target = undefined;
    }
    const under = groundAt(this.space, this.x, this.y);
    this.ground += (under - this.ground) * (1 - Math.exp(-10 * dt));
    if (Math.abs(under - this.ground) < 0.002) this.ground = under;
    return this.keys.size > 0 || this.target !== undefined || this.ground !== under;
  }
  private wake() {
    if (this.frame) return;
    this.last = performance.now();
    const tick = (now: number) => {
      // 画面卡顿时一步也不超过 18 厘米，小于身体的宽度，不会穿过墙。
      const more = this.advance(Math.min((now - this.last) / 1000, 0.12));
      this.last = now;
      this.frame = more ? requestAnimationFrame(tick) : 0;
      this.draw();
    };
    this.frame = requestAnimationFrame(tick);
  }

  private draw() {
    if (this.stop.signal.aborted) return;
    const { scale } = this.space;
    if (this.above) {
      const { turn, tilt, far } = this.orbit, xs = this.space.rooms.flatMap(r => r.outline.map(p => p[0])), ys = this.space.rooms.flatMap(r => r.outline.map(p => p[1]));
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2 / scale, cz = (Math.min(...ys) + Math.max(...ys)) / 2 / scale;
      this.camera.position.set(cx + far * Math.cos(tilt) * Math.sin(turn), far * Math.sin(tilt), cz + far * Math.cos(tilt) * Math.cos(turn));
      this.camera.lookAt(cx, 0, cz);
    } else {
      this.camera.position.set(this.x / scale, EYE + this.stride + this.ground, this.y / scale);
      this.camera.rotation.set(this.pitch, this.turn, 0, "YXZ");
    }
    this.camera.updateMatrixWorld();
    this.reconstruction?.update(this.above, !!this.uMarks.value);
    this.panorama?.update(this.camera.position,
      !!this.reconstruction?.active && this.panoramic && !this.above,
      0, 0);
    this.photoFurniture?.update(this.camera,
      defaultArrangement(this.space,this.items,this.doors) ? this.panorama?.current : undefined);
    this.renderer.render(this.scene, this.camera);
    this.events.onMove(this.x, this.y, this.turn, this.above);
    this.look();
  }

  /** 画面正中看到的面，用的是哪张照片。 */
  private look() {
    let sight: Sight = { source: "none" };
    if (!this.above) {
      this.ray.far = Infinity;
      this.ray.setFromCamera(new THREE.Vector2(0, 0), this.camera);
      // 门框没有照片。隔着门往里看时，要说的是里面那面墙。
      const hit = this.hitSolid(false);
      if (hit) {
        const [{ room, kind }] = this.solids.find(s => s.mesh === hit.object)!.panels;
        const seen = this.space.photos.filter(p => p.room === room && kind !== "frame" && (!p.only || p.only.includes(kind)))
          .map(p => ({ photo: p, how: this.shows(p, hit.point, hit.face!.normal) })).filter(s => s.how);
        const photo = (seen.find(s => s.how === "clean") ?? seen[0])?.photo;
        if (photo) sight = { source: photo.other ? "other" : "own", photo };
      }
    }
    const generated = this.reconstruction?.active;
    const panorama = this.panorama?.current;
    const key = (generated ? "ai:" + panorama : "") + sight.source + (sight.photo?.file ?? "") + this.above;
    if (key === this.sight) return;
    this.sight = key;
    this.events.onSight(generated ? { ...sight, generated, panorama } : sight);
  }
  private shows(photo: SpacePhoto, point: THREE.Vector3, normal: THREE.Vector3): "clean" | "stamped" | undefined {
    const { scale } = this.space, [w, h] = photo.size;
    const { u, v, depth } = project(photo.camera, photo.size, scale, point.x * scale, point.z * scale, point.y);
    if (depth < NEAR || u < w * 0.02 || v < h * 0.02 || u > w * 0.98 || v > h * 0.98 || skipped(photo, u, v)) return;
    const from = new THREE.Vector3(photo.camera.at[0] / scale, photo.camera.at[2], photo.camera.at[1] / scale), way = point.clone().sub(from), far = way.length();
    way.normalize();
    if (-way.dot(normal) < 0.08) return;
    const ray = new THREE.Raycaster(from, way, NEAR, far - 0.1);
    if (ray.intersectObjects(this.solids.filter(s => s.panels[0].room === photo.room && s.panels[0].when !== "open").map(s => s.mesh), false).length) return;
    return photo.stamp?.some(([x0, y0, x1, y1]) => u > x0 && u < x1 && v > y0 && v < y1) ? "stamped" : "clean";
  }

  private placeFurniture() {
    const { scale } = this.space;
    for (const group of this.pieces) {
      this.scene.remove(group);
      for (const mesh of group.children as THREE.Mesh[]) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
    }
    this.pieces = this.items.map(item => {
      const group = new THREE.Group(), [w, d, h] = item.size;
      for (const [x0, z0, x1, z1, h0, h1, color] of parts[item.kind]) {
        const mesh = new THREE.Mesh(quad(boxPanels([(x0 - 0.5) * w, (z0 - 0.5) * d, (x1 - 0.5) * w, (z1 - 0.5) * d], h0 * h, h1 * h).map(face => ({ ...face, color }))),
          new THREE.MeshLambertMaterial({ color }));
        group.add(mesh);
      }
      this.fabrics?.dress(group,item.kind);
      group.position.set(item.at[0] / scale, groundAt(this.space, ...item.at) + 0.004, item.at[1] / scale);
      group.rotation.y = -item.turn * Math.PI / 2;
      this.scene.add(group);
      group.updateMatrixWorld(true);
      return group;
    });
    this.mark();
  }
  private mark() {
    const item = this.selected === null ? undefined : this.items[this.selected];
    this.outline.visible = Boolean(item);
    if (!item) return;
    const { scale } = this.space, [x0, z0, x1, z1] = footprint(item, scale).map(n => n / scale) as PlanRect;
    const box = new THREE.BoxGeometry(x1 - x0, item.size[2], z1 - z0);
    this.outline.geometry.dispose();
    this.outline.geometry = new THREE.EdgesGeometry(box);
    box.dispose();
    this.outline.position.set((x0 + x1) / 2, groundAt(this.space, ...item.at) + item.size[2] / 2 + 0.004, (z0 + z1) / 2);
    (this.outline.material as THREE.LineBasicMaterial).color.set(conflicts(this.live(), this.items, this.selected!).length ? "#d5422f" : "#1d8f5c");
  }
  /** 门有没有开，以现在为准。 */
  private live(): RentalSpace { return { ...this.space, openings: this.space.openings.map((o, i) => ({ ...o, open: this.doors[i] })) }; }
  private change(items: Furniture[]) {
    this.items = items;
    this.placeFurniture();
    this.events.onFurniture(items);
    this.draw();
  }

  select(index: number | null) {
    if (this.selected === index) return;
    this.selected = index;
    this.mark();
    this.events.onSelect(index);
    this.draw();
  }
  edit(index: number, patch: Partial<Furniture>) {
    this.change(this.items.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
  rotate() {
    if (this.selected !== null) this.edit(this.selected, { turn: (this.items[this.selected].turn + 1) % 4 });
    this.focus();
  }
  remove() {
    const index = this.selected;
    if (index === null) return;
    this.select(null);
    this.change(this.items.filter((_, i) => i !== index));
    this.focus();
  }
  /** 放在眼前一米半的地方。那里不在屋里，就放在脚边。 */
  add(kind: FurnitureKind, size: Furniture["size"]) {
    const reach = 1.5 * this.space.scale, x = this.x - Math.sin(this.turn) * reach, y = this.y - Math.cos(this.turn) * reach;
    const at: [number, number] = roomAt(this.space, x, y) ? [x, y] : [this.x, this.y];
    this.change([...this.items, { kind, size: [...size], at, turn: 0 }]);
    this.select(this.items.length - 1);
    this.focus();
  }
  replace(items: Furniture[]) { this.select(null); this.change(items); this.focus(); }

  private nearest(x: number, y: number) {
    for (let r = 0; r < 80; r += 4) for (let k = 0; k < (r ? 16 : 1); k++) {
      const px = x + r * Math.cos(k * Math.PI / 8), py = y + r * Math.sin(k * Math.PI / 8);
      if (canStand(this.space, this.doors, px, py, this.items)) return { x: px, y: py };
    }
  }
  /** 站到户型图上的某一点。点在墙里时挪到最近能站的地方，附近都站不了就不动。 */
  stand(x: number, y: number, turn = this.turn, pitch = DOWN) {
    const spot = this.nearest(x, y);
    if (!spot) return this.focus();
    Object.assign(this, spot, { turn, pitch, ground: groundAt(this.space, spot.x, spot.y) });
    this.setAbove(false);
  }
  setAbove(above: boolean) {
    this.stopJourney();
    this.above = above;
    this.target = undefined;
    this.sight = "";
    for (const mesh of this.overhead) mesh.visible = !above;
    this.events.onAbove(above);
    this.focus();
    this.draw();
  }
  setPanorama(on: boolean, index?: number) {
    this.stopJourney();
    this.panoramic = on;
    const point = index === undefined ? undefined : panoramaPoints(this.space)[index];
    if (point) {
      const [x,,z,heading] = point.pose;
      const scale=this.space.scale;
      if (this.above) this.setAbove(false);
      this.target=undefined;
      this.keys.clear();
      const start={x:this.x/scale,z:this.y/scale,height:EYE,yaw:-this.turn,pitch:this.pitch};
      const end={x,z,height:EYE,yaw:point.heading ?? heading,pitch:point.pitch};
      const path=!lessPanoramaMotion() && walkRoute(this.space,this.doors,this.items,start,end);
      if (path) {
        this.journey={track:walkTrack(path,start,end),elapsed:0};
        this.wake();
      } else this.stand(x*scale,z*scale,-end.yaw,point.pitch);
    }
    this.focus();
    this.draw();
  }
  setMarks(on: boolean) { this.uMarks.value = on ? 1 : 0; this.focus(); this.draw(); }
  /** 按完旁边的按钮，键盘要回到画面上，否则 W A S D 没反应。 */
  private focus() { this.canvas.focus({ preventScroll: true }); }

  private fit() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  }
  dispose() {
    this.stop.abort();
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    for (const group of this.pieces) for (const mesh of group.children as THREE.Mesh[]) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
    this.outline.geometry.dispose();
    (this.outline.material as THREE.Material).dispose();
    for (const item of this.trash) item.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
