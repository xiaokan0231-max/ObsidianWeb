/** 户型图四周常有一大圈白边，原样放进卡片就缩得看不清；有的中介站还把照片补白成正方形。这里只量有内容的范围，图本身不动。 */
export type PlanBox = { inset: string; ratio: number };

// 量过的记在浏览器里，下次打开直接用，不会先小后大跳一下。
const storageKey = "echo:housing-plan:v2";
let known: Record<string, PlanBox> | undefined;
function boxes() {
  if (!known) {
    try { known = { ...JSON.parse(localStorage.getItem(storageKey) ?? "{}") }; } catch { known = {}; }
  }
  return known!;
}
export function planBox(file: string): PlanBox | undefined {
  const box = boxes()[file];
  return typeof box?.inset === "string" && box.ratio > 0 ? box : undefined;
}

/** 每列、每行里不够白的有几格，平均多亮。缩到 480 以内再量，几百张也不卡。 */
function scan(img: HTMLImageElement, white: number) {
  const scale = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.round(img.naturalWidth * scale), height = Math.round(img.naturalHeight * scale);
  const pen = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: true });
  if (!pen || !width || !height) return;
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, width, height);
  pen.drawImage(img, 0, 0, width, height);
  const { data } = pen.getImageData(0, 0, width, height);
  const lines = (count: number, length: number) => ({ count, length, ink: new Uint16Array(count), light: new Float32Array(count) });
  const across = lines(width, height), down = lines(height, width);
  for (let i = 0, at = 0; i < data.length; i += 4, at++) {
    const value = Math.min(data[i], data[i + 1], data[i + 2]), x = at % width, y = Math.floor(at / width);
    across.light[x] += value / height;
    down.light[y] += value / width;
    if (value < white) { across.ink[x]++; down.ink[y]++; }
  }
  return { across, down };
}
type Lines = NonNullable<ReturnType<typeof scan>>["across"];

function keep(file: string, { across, down }: { across: Lines; down: Lines }, range: (lines: Lines) => [from: number, to: number], narrowPlan = false) {
  const [left, right] = range(across), [top, bottom] = range(down), width = across.count, height = down.count;
  // 竖长的户型图有时只占横版原稿的一成宽。保留足够的高度约束，避免把几个噪点当户型。
  const minWidth = narrowPlan && bottom - top > height * .6 ? .07 : .15;
  if (right - left < width * minWidth || bottom - top < height * .15) return;
  const percent = (part: number, whole: number) => (part / whole * 100).toFixed(1) + "%";
  const box = {
    inset: `inset(${percent(top, height)} ${percent(width - right, width)} ${percent(height - bottom, height)} ${percent(left, width)})`,
    ratio: Math.round((right - left) / (bottom - top) * 100) / 100,
  };
  boxes()[file] = box;
  try { localStorage.setItem(storageKey, JSON.stringify(known)); } catch { /* 存不下就下次再量。 */ }
  return box;
}

/** 户型图：压缩过的图白底上有浅灰的噪点，一行里至少两个深色点才算有内容。四周多留 4 格。 */
export function measurePlan(img: HTMLImageElement, file: string) {
  const found = scan(img, 228);
  return found && keep(file, found, ({ ink, count }) => [Math.max(0, ink.findIndex(n => n > 1) - 4), Math.min(count, ink.findLastIndex(n => n > 1) + 5)], true);
}

/** 照片：屋里也有白墙，最外一行几乎纯白才算补过白边。紧挨照片的几行压缩后发花，但平均还是白的，一起裁掉。 */
export function measurePhoto(img: HTMLImageElement, file: string) {
  const found = scan(img, 248);
  return found && keep(file, found, ({ ink, light, length, count }) => {
    const inner = (start: number, step: number) => {
      let at = start;
      while (ink[at] <= length * .03) at += step;
      if (at === start) return at;
      for (let i = 0; i < 10 && light[at] >= 244; i++) at += step;
      return at + step;
    };
    return [inner(0, 1), inner(count - 1, -1) + 1];
  });
}
