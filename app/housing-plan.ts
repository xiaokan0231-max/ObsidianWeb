/** 户型图四周常有一大圈白边，原样放进卡片就缩得看不清。这里只量有内容的范围，图本身不动。 */
export type PlanBox = { inset: string; ratio: number };

// 量过的记在浏览器里，下次打开直接用，不会先小后大跳一下。
const storageKey = "echo:housing-plan:v1";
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

export function measurePlan(img: HTMLImageElement, file: string) {
  const scale = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.round(img.naturalWidth * scale), height = Math.round(img.naturalHeight * scale);
  const pen = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: true });
  if (!pen || !width || !height) return;
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, width, height);
  pen.drawImage(img, 0, 0, width, height);
  const { data } = pen.getImageData(0, 0, width, height);
  // 压缩过的图白底上有浅灰的噪点，一行里至少两个深色点才算有内容。
  const across = new Uint16Array(width), down = new Uint16Array(height);
  for (let i = 0, at = 0; i < data.length; i += 4, at++) {
    if (Math.min(data[i], data[i + 1], data[i + 2]) < 228) { across[at % width]++; down[Math.floor(at / width)]++; }
  }
  const range = (counts: Uint16Array, pad: number) => {
    const from = counts.findIndex(n => n > 1), to = counts.findLastIndex(n => n > 1);
    return [Math.max(0, from - pad), Math.min(counts.length, to + 1 + pad)];
  };
  const [left, right] = range(across, 4), [top, bottom] = range(down, 4);
  if (right - left < width * .15 || bottom - top < height * .15) return;
  const percent = (part: number, whole: number) => (part / whole * 100).toFixed(1) + "%";
  const box = {
    inset: `inset(${percent(top, height)} ${percent(width - right, width)} ${percent(height - bottom, height)} ${percent(left, width)})`,
    ratio: Math.round((right - left) / (bottom - top) * 100) / 100,
  };
  boxes()[file] = box;
  try { localStorage.setItem(storageKey, JSON.stringify(known)); } catch { /* 存不下就下次再量。 */ }
  return box;
}
