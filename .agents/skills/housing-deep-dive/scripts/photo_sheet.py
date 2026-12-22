#!/usr/bin/env python3
"""下载一套房在各网站上的照片，去掉重复的，拼成带编号的总览图供挑选。

用法：python3 -I photo_sheet.py 清单.txt 输出目录
清单每行：来源名<空格>图片网址。以 # 开头的行跳过。来源名里不要有空格。
想和卡片里已有的照片比对，把本机路径写在网址的位置，来源名写 have。

同一批照片会被十几家中介转载，尺寸和压缩率各不相同，按文件内容比不出来，
所以用缩小后的明暗差（dHash）判断是不是同一张。只认几乎一样的，
同一个房间换了角度的两张都会留下。
"""
import concurrent.futures as cf
import io
import json
import pathlib
import sys
import urllib.request

from PIL import Image, ImageDraw, ImageOps

# 256 位里差这么多以内算同一张。实测：加了水印或重新压缩的同一张差 6～36，
# 真正不同的照片差 90 以上；裁切过的同一张也会差到 100 左右，要靠看总览图去掉
SAME = 40
CELL_W, CELL_H, COLS, PER_SHEET = 380, 300, 5, 20


def fetch(item):
    label, src = item
    try:
        if src.startswith("http"):
            request = urllib.request.Request(src, headers={"User-Agent": "Mozilla/5.0"})
            data = urllib.request.urlopen(request, timeout=20).read()
        else:
            data = pathlib.Path(src).read_bytes()
        image = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
        return label, src, data, image, None
    except Exception as error:  # 一张坏图不该让整批停下
        return label, src, None, None, str(error)[:80]


def dhash(image):
    small = image.convert("L").resize((17, 16), Image.LANCZOS)
    px = small.tobytes()
    return sum((px[y * 17 + x] > px[y * 17 + x + 1]) << (y * 16 + x) for y in range(16) for x in range(16))


def main(listing, out):
    out = pathlib.Path(out)
    out.mkdir(parents=True, exist_ok=True)
    items = [line.split(None, 1) for line in pathlib.Path(listing).read_text().splitlines() if line.strip() and line[0] != "#"]
    items = [(a, b.strip()) for a, b in items]
    with cf.ThreadPoolExecutor(4) as pool:
        got = list(pool.map(fetch, items))
    kept, failed = [], []
    for label, src, data, image, error in got:
        if error:
            failed.append(f"{label} {src} {error}")
            continue
        mark = dhash(image)
        twin = next((k for k in kept if bin(k["mark"] ^ mark).count("1") <= SAME), None)
        if twin:
            twin["also"].append(label)
            # 留像素多的那张；卡片里已有的不替换
            if twin["label"] != "have" and image.width * image.height > twin["image"].width * twin["image"].height:
                twin.update(label=label, src=src, data=data, image=image)
            continue
        kept.append(dict(label=label, src=src, data=data, image=image, mark=mark, also=[]))
    manifest = []
    for n, k in enumerate(kept, 1):
        name = f"{n:02d}.jpg"
        (out / name).write_bytes(k["data"])
        manifest.append(dict(n=n, file=str(out / name), source=k["label"], url=k["src"], size=f"{k['image'].width}x{k['image'].height}", also=k["also"]))
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
    for page in range(0, len(kept), PER_SHEET):
        part = kept[page:page + PER_SHEET]
        rows = -(-len(part) // COLS)
        sheet = Image.new("RGB", (CELL_W * COLS, (CELL_H + 20) * rows), "white")
        draw = ImageDraw.Draw(sheet)
        for i, k in enumerate(part):
            x, y = i % COLS * CELL_W, i // COLS * (CELL_H + 20)
            thumb = ImageOps.contain(k["image"], (CELL_W - 8, CELL_H - 4))
            sheet.paste(thumb, (x + 4, y + 18))
            draw.text((x + 6, y + 3), f"{page + i + 1:02d} {k['label'].encode('ascii', 'replace').decode()} {k['image'].width}x{k['image'].height}", fill="red")
        sheet.save(out / f"sheet{page // PER_SHEET + 1}.png")
    print(f"共 {len(items)} 张，去重后 {len(kept)} 张，失败 {len(failed)} 张")
    for line in failed:
        print("失败：", line)


if __name__ == "__main__":
    main(*sys.argv[1:3])
