/**
 * 房间漫游用的数据和几何。不依赖 three，页面、脚本和测试共用。
 *
 * 位置一律用户型图上的像素，拿着原图就能核对。只有高度用米，因为户型图上量不出来。
 */

/** 户型图上的矩形：左、上、右、下。 */
export type PlanRect = [number, number, number, number];
export type SpaceRoom = {
  id: string; name: string;
  /** 内墙面围成的多边形，只有横竖边。 */
  outline: [number, number][];
  /** 天花板高度，不写用整套的。阳台这类没有顶的写 0。 */
  ceiling?: number;
  /** 只到栏杆高的边，写 outline 里起点的序号。 */
  low?: number[];
  /** 站在哪、朝哪看这间最清楚。壁橱这类站不进去的不写，也就不列在「去哪间」里。浴室的照片多半是俯拍，第四个数可以写低头多少弧度。 */
  view?: [x: number, y: number, turn: number, pitch?: number];
  wall: string; floor: string;
};
/** 穿过墙的洞。rect 要盖住整个墙厚。关上时墙面照常贴照片，照片里拍的就是关着的门。 */
export type SpaceOpening = { rect: PlanRect; from: number; to: number; open: boolean };
/** 固定在屋里的东西：灶台、浴缸、梁。底边够高的可以从下面走过，见 OVERHEAD。 */
export type SpaceBox = { room: string; name: string; rect: PlanRect; from: number; to: number; color: string };
export type SpaceCamera = {
  /** 户型图像素、户型图像素、离地米数。 */
  at: [number, number, number];
  /** 左右、上下、歪斜，弧度。0 度朝户型图上方，往左转为正，与 three 的 YXZ 顺序一致。 */
  turn: [number, number, number];
  /** 焦距除以画面宽。 */
  focal: number;
};
/** 能贴照片的四种面。 */
export type Surface = "wall" | "floor" | "ceiling" | "box";
export type SpacePhoto = {
  file: string; room: string; size: [number, number]; camera: SpaceCamera;
  /** 把几家中介的曝光和色温拉到一起，红绿蓝各乘多少。 */
  gain: [number, number, number];
  /** 灯照着墙、窗外的光照着地板时，一个倍数拉不平，就按面分开写。没写的用 gain。 */
  gains?: Partial<Record<Surface, [number, number, number]>>;
  /** 拍的是同楼另一间。页面会标出来，免得当成这一间。 */
  other?: boolean;
  /** 只贴这几种面。别的房间地板不一样，就只借它的墙。 */
  only?: Surface[];
  /** 不要贴的部分，照片像素。比如挡在前面的门扇，或者拍到了隔壁那间。 */
  hide?: PlanRect[];
  /** 门扇和窗框在照片里多是斜的。沿边上两点画一条线，从第一点走向第二点，右手边都不贴：从下往上写遮右边，从上往下写遮左边。 */
  cut?: PlanRect;
  /** 中介水印盖住的部分，照片像素。别的照片也拍到这里就用别的，都没有才用它。 */
  stamp?: PlanRect[];
};
export type RentalSpace = {
  /** 描图用的那张户型图，要在这套房的 photos 里。 */
  plan: string;
  planSize: [number, number];
  /** 户型图上每米多少像素。由帖数和总面积推出，误差写在 margin。 */
  scale: number; margin: string;
  ceiling: number;
  /** 一开始站在哪、朝哪看。 */
  start: [number, number, number];
  rooms: SpaceRoom[]; openings: SpaceOpening[]; boxes: SpaceBox[]; photos: SpacePhoto[];
  /** 第一次打开时先摆着的家具，用来感受大小。之后各人的摆法存在浏览器里。 */
  furniture?: Furniture[];
};

const surfaces: Surface[] = ["wall", "floor", "ceiling", "box"];
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const numbers = (value: unknown, length: number) => Array.isArray(value) && value.length === length && value.every(number);
const text = (value: unknown) => typeof value === "string" && value !== "";
const color = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const rect = (value: PlanRect) => numbers(value, 4) && value[0] < value[2] && value[1] < value[3];
const span = (value: { from: number; to: number }) => number(value.from) && number(value.to) && value.from >= 0 && value.from < value.to && value.to < 5;
const list = (value: unknown) => Array.isArray(value);

/** files 是这套房已有的照片。漫游里不许出现卡片上查不到来源的图。 */
export function validSpace(space: RentalSpace, files: string[]) {
  if (!space || !text(space.margin) || !files.includes(space.plan) || !numbers(space.planSize, 2) || !numbers(space.start, 3)
    || !number(space.scale) || space.scale <= 0 || !number(space.ceiling) || space.ceiling < 1.8 || space.ceiling > 4
    || ![space.rooms, space.openings, space.boxes, space.photos].every(list) || !space.rooms.length) return false;
  const rooms = new Set(space.rooms.map(room => room.id));
  return rooms.size === space.rooms.length && space.rooms.every(room => text(room.id) && text(room.name) && color(room.wall) && color(room.floor)
    && list(room.outline) && room.outline.length >= 4 && room.outline.every((point, i, all) => {
      const next = all[(i + 1) % all.length];
      return numbers(point, 2) && numbers(next, 2) && (point[0] === next[0]) !== (point[1] === next[1]);
    }) && turning(room.outline) > 0
    && (room.ceiling === undefined || number(room.ceiling) && (room.ceiling === 0 || room.ceiling >= 1 && room.ceiling < 4))
    && (room.view === undefined || numbers(room.view, 3) || numbers(room.view, 4))
    && (room.low === undefined || list(room.low) && room.low.every(i => Number.isInteger(i) && i >= 0 && i < room.outline.length)))
    && space.openings.every(item => rect(item.rect) && span(item) && typeof item.open === "boolean")
    && space.boxes.every(item => rooms.has(item.room) && text(item.name) && rect(item.rect) && span(item) && color(item.color))
    && space.photos.every(item => files.includes(item.file) && rooms.has(item.room) && numbers(item.size, 2) && item.size.every(n => n > 0)
      && numbers(item.gain, 3) && Object.entries(item.gains ?? {}).every(([kind, gain]) => surfaces.includes(kind as Surface) && numbers(gain, 3)) && item.camera && numbers(item.camera.at, 3) && numbers(item.camera.turn, 3) && number(item.camera.focal) && item.camera.focal > 0
      && (item.other === undefined || typeof item.other === "boolean") && [item.hide, item.stamp].every(areas => areas === undefined || list(areas) && areas.length <= 2 && areas.every(rect))
      && (item.cut === undefined || numbers(item.cut, 4) && Math.hypot(item.cut[2] - item.cut[0], item.cut[3] - item.cut[1]) > 1)
      && (item.only === undefined || list(item.only) && item.only.every(kind => surfaces.includes(kind))))
    // 显卡一次最多绑 16 张贴图，每张照片要用两张。墙、地板这些是分开画的，所以分开数。
    && space.rooms.every(room => surfaces.every(kind =>
      space.photos.filter(photo => photo.room === room.id && (!photo.only || photo.only.includes(kind))).length <= 8))
    && (space.furniture === undefined || list(space.furniture) && space.furniture.every(validFurniture));
}

/** 顺时针为正（户型图的 y 向下）。墙面朝哪边由它决定，写反了整间房会从外面才看得见。 */
function turning(outline: [number, number][]) {
  return outline.reduce((sum, [x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length];
    return sum + x * ny - nx * y;
  }, 0);
}

export type Vec = [number, number, number];
/** 一块矩形面，从 origin 沿 across、up 铺开。owner 是它属于哪个洞：关着才显示，或开着才显示。 */
export type Panel = {
  room: string; kind: Surface | "frame";
  origin: Vec; across: Vec; up: Vec; color: string;
  opening?: number; when?: "open" | "closed"; box?: number;
};

export const RAIL = 1.1;
/** 底边高过这里的设备在头顶上，人能从下面走过，俯视时也不画。 */
export const OVERHEAD = 1.5;
/** 贴地又低过这里的设备能踩上去，比如厨房那一级台阶、洗衣机盘。人和家具都站在它上面。 */
const STEP = 0.2;
const isStep = (box: SpaceBox) => box.from === 0 && box.to <= STEP;
/** 低过膝盖的设备只挡脚，身子能从上面探过去。整体卫浴里马桶前面常只剩三四十厘米，不这样就进不去。 */
const KNEE = 0.6;
const FRAME = "#a59c90";

/** 洞在这条墙边上占的一段，没碰到就是 undefined。 */
function cut(edge: { axis: 0 | 1; at: number; low: number; high: number }, hole: PlanRect) {
  const [near, far] = [hole[edge.axis], hole[edge.axis + 2]];
  if (edge.at < near - 0.5 || edge.at > far + 0.5) return;
  const from = Math.max(edge.low, hole[1 - edge.axis]), to = Math.min(edge.high, hole[3 - edge.axis]);
  return to - from > 1 ? [from, to] as const : undefined;
}

/** 把多边形切成矩形，地板和天花板用。横竖边的多边形按 y 分条就够。 */
export function slabs(outline: [number, number][]): PlanRect[] {
  const levels = [...new Set(outline.map(p => p[1]))].sort((a, b) => a - b);
  return levels.slice(0, -1).flatMap((top, i) => {
    const bottom = levels[i + 1], middle = (top + bottom) / 2;
    const xs = outline.flatMap(([x, y], k) => {
      const [nx, ny] = outline[(k + 1) % outline.length];
      return x === nx && Math.min(y, ny) < middle && Math.max(y, ny) > middle ? [x] : [];
    }).sort((a, b) => a - b);
    return Array.from({ length: xs.length / 2 }, (_, k): PlanRect => [xs[k * 2], top, xs[k * 2 + 1], bottom]);
  });
}

export function spacePanels(space: RentalSpace): Panel[] {
  const s = space.scale, panels: Panel[] = [];
  const point = (x: number, y: number, h: number): Vec => [x / s, h, y / s];
  for (const room of space.rooms) {
    const top = room.ceiling || space.ceiling;
    room.outline.forEach((a, i) => {
      const b = room.outline[(i + 1) % room.outline.length];
      const axis = a[0] === b[0] ? 0 : 1, at = a[axis], along = 1 - axis;
      const low = Math.min(a[along], b[along]), high = Math.max(a[along], b[along]);
      const height = room.low?.includes(i) ? RAIL : top;
      // 从屋里看，墙总是沿顺时针方向从左到右。
      const forward = b[along] > a[along];
      const wall = (from: number, to: number, h0: number, h1: number, extra: Partial<Panel> = {}) => {
        if (to - from < 0.01 || h1 - h0 < 0.001) return;
        const start = forward ? from : to, end = forward ? to : from;
        const p = axis === 0 ? point(at, start, h0) : point(start, at, h0);
        const step = (end - start) / s;
        panels.push({ room: room.id, kind: "wall", origin: p, across: axis === 0 ? [0, 0, step] : [step, 0, 0], up: [0, h1 - h0, 0], color: room.wall, ...extra });
      };
      const holes = space.openings.flatMap((opening, index) => {
        const part = cut({ axis, at, low, high }, opening.rect);
        return part ? [{ from: part[0], to: part[1], opening, index }] : [];
      }).sort((x, y) => x.from - y.from);
      let cursor = low;
      for (const hole of holes) {
        wall(cursor, hole.from, 0, height);
        wall(hole.from, hole.to, 0, hole.opening.from);
        wall(hole.from, hole.to, Math.min(hole.opening.to, height), height);
        wall(hole.from, hole.to, hole.opening.from, Math.min(hole.opening.to, height), { opening: hole.index, when: "closed" });
        cursor = hole.to;
      }
      wall(cursor, high, 0, height);
    });
    for (const [x0, y0, x1, y1] of slabs(room.outline)) {
      panels.push({ room: room.id, kind: "floor", origin: point(x0, y1, 0), across: [(x1 - x0) / s, 0, 0], up: [0, 0, (y0 - y1) / s], color: room.floor });
      if (room.ceiling !== 0) panels.push({ room: room.id, kind: "ceiling", origin: point(x0, y0, top), across: [(x1 - x0) / s, 0, 0], up: [0, 0, (y1 - y0) / s], color: room.wall });
    }
  }
  space.openings.forEach(({ rect: [x0, y0, x1, y1], from, to }, opening) => {
    const w = (x1 - x0) / s, d = (y1 - y0) / s, h = to - from;
    const frame = (origin: Vec, across: Vec, up: Vec) => panels.push({ room: "", kind: "frame", origin, across, up, color: FRAME, opening, when: "open" });
    frame(point(x0, y1, from), [w, 0, 0], [0, 0, -d]);
    frame(point(x0, y0, to), [w, 0, 0], [0, 0, d]);
    // 门洞两侧。洞顺着哪个方向穿墙，由短边决定。
    if (w < d) { frame(point(x0, y0, from), [w, 0, 0], [0, h, 0]); frame(point(x1, y1, from), [-w, 0, 0], [0, h, 0]); }
    else { frame(point(x0, y1, from), [0, 0, -d], [0, h, 0]); frame(point(x1, y0, from), [0, 0, d], [0, h, 0]); }
  });
  space.boxes.forEach((box, index) => panels.push(...boxPanels(box.rect.map(n => n / s) as PlanRect, box.from, box.to)
    .map(face => ({ ...face, room: box.room, kind: "box" as const, color: box.color, box: index }))));
  return panels;
}

/** 长方体朝外的六个面，单位米。 */
export function boxPanels([x0, z0, x1, z1]: PlanRect, from: number, to: number): Pick<Panel, "origin" | "across" | "up">[] {
  const w = x1 - x0, d = z1 - z0, h = to - from;
  return [
    { origin: [x0, from, z1], across: [w, 0, 0], up: [0, h, 0] },
    { origin: [x1, from, z0], across: [-w, 0, 0], up: [0, h, 0] },
    { origin: [x1, from, z1], across: [0, 0, -d], up: [0, h, 0] },
    { origin: [x0, from, z0], across: [0, 0, d], up: [0, h, 0] },
    { origin: [x0, to, z1], across: [w, 0, 0], up: [0, 0, -d] },
    { origin: [x0, from, z0], across: [w, 0, 0], up: [0, 0, d] },
  ];
}

/** 屋里一点落在照片的哪个像素，以及离镜头多远。在镜头后面时 depth 不为正。 */
export function project(camera: SpaceCamera, [width, height]: [number, number], scale: number, x: number, y: number, h: number) {
  const dx = (x - camera.at[0]) / scale, dy = h - camera.at[2], dz = (y - camera.at[1]) / scale;
  const [yaw, pitch, roll] = camera.turn;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const ax = cy * dx - sy * dz, az = sy * dx + cy * dz;
  const by = cp * dy + sp * az, bz = -sp * dy + cp * az;
  const depth = -bz, f = camera.focal * width;
  return { u: width / 2 + f * (cr * ax + sr * by) / depth, v: height / 2 - f * (cr * by - sr * ax) / depth, depth };
}

/** 离 cut 那条线多远，照片像素。大于 0 就是该遮的那一边。 */
export const beyond = ([x0, y0, x1, y1]: PlanRect, u: number, v: number) => ((x1 - x0) * (v - y0) - (y1 - y0) * (u - x0)) / Math.hypot(x1 - x0, y1 - y0);
/** 照片的这个像素不该贴出来。 */
export const skipped = ({ hide = [], cut }: SpacePhoto, u: number, v: number) => hide.some(area => within(area, u, v)) || cut !== undefined && beyond(cut, u, v) > 0;

const inside = (outline: [number, number][], x: number, y: number) => slabs(outline).some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);

export const roomAt = (space: RentalSpace, x: number, y: number) => space.rooms.find(room => inside(room.outline, x, y));

const within = (rect: PlanRect, x: number, y: number) => x >= rect[0] && x <= rect[2] && y >= rect[1] && y <= rect[3];
const apart = ([x0, y0, x1, y1]: PlanRect, x: number, y: number) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));

/**
 * 这张照片是站在门外、隔着门洞往里拍的。门洞以外拍到的是外面那间，不能贴进来，所以这时墙的背面也要挡住照片。
 * 算出来的位置会有误差：背靠着墙拍的，常会落到墙外一点。不在门洞前、又离得不到三十厘米的，当作还在屋里，不然整张都会被挡掉。
 */
export function throughDoor(space: RentalSpace, photo: SpacePhoto) {
  const [x, y] = photo.camera.at, m = space.scale, room = space.rooms.find(({ id }) => id === photo.room)!;
  const far = Math.min(...slabs(room.outline).map(slab => apart(slab, x, y)));
  if (far === 0) return false;
  return far > 0.3 * m && roomAt(space, x, y) !== undefined || space.openings.some(({ rect: [x0, y0, x1, y1] }) => {
    const wide = x1 - x0 > y1 - y0, step = 0.4 * m, touch = slabs(room.outline).some(([a, b, c, d]) => a < x1 + 1 && c > x0 - 1 && b < y1 + 1 && d > y0 - 1);
    return touch && within(wide ? [x0, y0 - step, x1, y1 + step] : [x0 - step, y0, x1 + step, y1], x, y);
  });
}
/** 脚下的地面有多高。门洞里踩的是门槛。 */
export const groundAt = (space: RentalSpace, x: number, y: number) =>
  Math.max(0, ...space.boxes.filter(box => isStep(box) && within(box.rect, x, y)).map(box => box.to),
    ...space.openings.filter(o => o.from < 0.35 && within(o.rect, x, y)).map(o => o.from));
/** 屋里有哪几种地面高度，从高到低。 */
export const groundLevels = (space: RentalSpace) => [...new Set([0, ...space.boxes.filter(isStep).map(box => box.to)])].sort((a, b) => b - a);

/**
 * 人只占一个点加半径。能站的地方是各房间和开着的门洞，剩下全是墙，这样不用另外描墙。
 * 家具也会挡路，过道够不够走一试就知道；被褥这样矮的可以踩过去。
 */
export function canStand(space: RentalSpace, open: boolean[], x: number, y: number, items: Furniture[] = [], radius = 0.18) {
  const r = radius * space.scale;
  const near = (rect: PlanRect, gap = r) => x > rect[0] - gap && x < rect[2] + gap && y > rect[1] - gap && y < rect[3] + gap;
  const free = (px: number, py: number) => Boolean(roomAt(space, px, py))
    || space.openings.some((o, i) => open[i] && o.from < 0.35 && within(o.rect, px, py));
  // 一圈一圈往里查。隔墙只有五六厘米厚，只查最外一圈会让人骑在墙上，动不了。
  for (let ring = r; ring > 0; ring -= 0.03 * space.scale) for (let k = 0; k < 8; k++) {
    if (!free(x + ring * Math.cos(k * Math.PI / 4), y + ring * Math.sin(k * Math.PI / 4))) return false;
  }
  return free(x, y) && !space.boxes.some(box => box.from < OVERHEAD && !isStep(box) && near(box.rect, box.to <= KNEE ? 0 : r))
    && !items.some(item => item.size[2] > 0.2 && near(footprint(item, space.scale)));
}

/** 常见家具的宽、深、高，单位米。摆进去后可以改成自己那件的尺寸。 */
export const furnitureSizes = {
  bed: [0.97, 1.95, 0.45], double: [1.4, 1.95, 0.45], futon: [1, 2.1, 0.12], desk: [1.2, 0.6, 0.72], chair: [0.45, 0.45, 0.8],
  table: [0.75, 0.75, 0.72], sofa: [1.4, 0.8, 0.75], wardrobe: [0.8, 0.5, 1.8], shelf: [0.6, 0.3, 1.8], fridge: [0.55, 0.6, 1.5], washer: [0.6, 0.6, 1],
} satisfies Record<string, [number, number, number]>;
export type FurnitureKind = keyof typeof furnitureSizes;
/** 位置是中心，户型图像素。turn 是顺时针转了几个直角，0 时背靠户型图上方。 */
export type Furniture = { kind: FurnitureKind; size: [number, number, number]; at: [number, number]; turn: number };
export function validFurniture(value: Furniture) {
  return Boolean(value) && Object.hasOwn(furnitureSizes, value.kind) && numbers(value.size, 3) && value.size.every(n => n >= 0.05 && n <= 3)
    && numbers(value.at, 2) && Number.isInteger(value.turn) && value.turn >= 0 && value.turn < 4;
}
export function footprint(item: Furniture, scale: number): PlanRect {
  const [w, d] = item.turn % 2 ? [item.size[1], item.size[0]] : item.size;
  return [item.at[0] - w * scale / 2, item.at[1] - d * scale / 2, item.at[0] + w * scale / 2, item.at[1] + d * scale / 2];
}

export type Conflict = "wall" | "ceiling" | "fixture" | "step" | "furniture" | "door";

/**
 * 这件家具放在这里碰到什么。空数组就是放得下。
 * 门开着才走得通，所以挡住门洞也要提醒。
 */
export function conflicts(space: RentalSpace, items: Furniture[], index: number): Conflict[] {
  const item = items[index], area = footprint(item, space.scale), [x0, y0, x1, y1] = area;
  const hit = (other: PlanRect, slack = 0.5) => x0 < other[2] - slack && x1 > other[0] + slack && y0 < other[3] - slack && y1 > other[1] + slack;
  const found = new Set<Conflict>(), ground = groundAt(space, ...item.at), top = ground + item.size[2];
  // 贴墙放时每边允许半个像素的出入，否则永远差一线。缩进去之后必须整件都在屋里。
  const within = (room: SpaceRoom) => slabs(room.outline).reduce((sum, [a, b, c, d]) =>
    sum + Math.max(0, Math.min(x1 - 0.5, c) - Math.max(x0 + 0.5, a)) * Math.max(0, Math.min(y1 - 0.5, d) - Math.max(y0 + 0.5, b)), 0);
  const under = space.rooms.filter(room => within(room) > 0);
  if (under.reduce((sum, room) => sum + within(room), 0) < (x1 - x0 - 1) * (y1 - y0 - 1) - 0.01) found.add("wall");
  if (under.some(room => room.ceiling !== 0 && top > (room.ceiling ?? space.ceiling))) found.add("ceiling");
  if (space.boxes.some(box => !isStep(box) && box.from < top && hit(box.rect))) found.add("fixture");
  // 底下高低差超过五厘米就放不稳。洗衣机盘的边比地面高一点，不算。
  const corners = [[x0 + 1, y0 + 1], [x1 - 1, y0 + 1], [x0 + 1, y1 - 1], [x1 - 1, y1 - 1]].filter(([x, y]) => roomAt(space, x, y));
  // 四个角都在平地上、中间却跨着一级台阶，也放不下。
  if (corners.some(([x, y]) => Math.abs(groundAt(space, x, y) - ground) > 0.05)
    || space.boxes.some(box => isStep(box) && box.to > ground + 0.05 && hit(box.rect, 1))) found.add("step");
  if (items.some((other, i) => i !== index && hit(footprint(other, space.scale)))) found.add("furniture");
  // 门前 40 厘米留给人走。
  const step = 0.4 * space.scale;
  if (space.openings.some(o => o.open && o.from < 0.35 && hit(o.rect[2] - o.rect[0] < o.rect[3] - o.rect[1]
    ? [o.rect[0] - step, o.rect[1], o.rect[2] + step, o.rect[3]] : [o.rect[0], o.rect[1] - step, o.rect[2], o.rect[3] + step]))) found.add("door");
  return [...found];
}
