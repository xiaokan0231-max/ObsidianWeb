#!/usr/bin/env python3
"""下载一套房在各网站上的照片，去掉重复的，拼成带编号的总览图供挑选。

用法：python3 -I photo_sheet.py 清单.txt 输出目录
清单每行：来源名<空格>图片网址。以 # 开头的行跳过。来源名里不要有空格。
想和卡片里已有的照片比对，把本机路径写在网址的位置，来源名写 have。

同一批照片会被十几家中介转载，尺寸和压缩率各不相同，按文件内容比不出来，
所以用缩小后的明暗差（dHash）判断是不是同一张。只认几乎一样的，
同一个房间换了角度的两张都会留下。

转载时常被盖上水印、补上白边、裁掉一圈，有时还左右翻转。同一张有几个版本时都存下来（07.jpg、07b.jpg、
07c.jpg），看得出差别的拼成 versions.png，由看图的人挑没有水印的那张。左右相反的标着 FLIP：只有一版是对的，
要对着户型图看窗和门在哪边。
"""
import concurrent.futures as cf
import hashlib
import io
import json
import pathlib
import sys
import urllib.request

from PIL import Image, ImageDraw, ImageOps

# 256 位里差这么多以内算同一张。实测：加了水印或重新压缩的同一张差 6～36，
# 真正不同的照片差 90 以上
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


def trim(image):
    """裁掉补上去的白边。"""
    w, h = image.size
    dark = image.convert("L").point(lambda v: 255 * (v < 246)).resize((64, 64), Image.BOX).load()
    rows = [y for y in range(64) if sum(dark[x, y] for x in range(64)) > 64 * 6]
    columns = [x for x in range(64) if sum(dark[x, y] for y in range(64)) > 64 * 6]
    if not rows or not columns:
        return image
    return image.crop((columns[0] * w // 64, rows[0] * h // 64, (columns[-1] + 1) * w // 64, (rows[-1] + 1) * h // 64))


def looks(image):
    """同一张可能出现的几种样子：原样、去掉白边、四周少一圈。"""
    bare = trim(image)
    w, h = bare.size
    cut = [bare.crop((int(w * k), int(h * k), int(w * (1 - k)), int(h * (1 - k)))) for k in (0.03, 0.06)]
    return [dhash(view) for view in (image, bare, *cut)]


def apart(a, b):
    return min(bin(x ^ y).count("1") for x in a for y in b)


def cell(sheet, column, row, image, text):
    x, y = column * CELL_W, row * (CELL_H + 20)
    sheet.paste(ImageOps.contain(image, (CELL_W - 8, CELL_H - 4)), (x + 4, y + 18))
    ImageDraw.Draw(sheet).text((x + 6, y + 3), text.encode("ascii", "replace").decode(), fill="red")


def differ(a, b):
    """两个版本哪里差得最多。水印只盖住一块，所以看最差的那一块，不看平均。"""
    a, b = (list(ImageOps.fit(image.convert("L"), (320, 240), Image.LANCZOS).resize((40, 30), Image.BOX).tobytes()) for image in (a, b))
    return max(abs(x - y) for x, y in zip(a, b))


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
        mark, mirrored = looks(image), looks(ImageOps.mirror(image))
        shot = dict(label=label, src=src, data=data, image=image, hash=hashlib.md5(data).digest(), flip=False)
        twin = next((k for k in kept if apart(k["mark"], mark) <= SAME), None)
        if not twin:
            twin = next((k for k in kept if apart(k["mark"], mirrored) <= SAME), None)
            shot["flip"] = twin is not None
        if not twin:
            kept.append(dict(mark=mark, all=[shot]))
        elif all(v["hash"] != shot["hash"] for v in twin["all"]):
            twin["all"].append(shot)
    manifest, versions = [], []
    for n, k in enumerate(kept, 1):
        # 卡片里已有的排最前，其余像素多的在前
        k["all"].sort(key=lambda v: (v["label"] != "have", -v["image"].width * v["image"].height))
        k.update(k["all"][0])
        shown = []
        for i, v in enumerate(k["all"]):
            v["name"] = f"{n:02d}{chr(97 + i) if i else ''}.jpg"
            (out / v["name"]).write_bytes(v["data"])
            if all(v["flip"] != w["flip"] or differ(trim(v["image"]), trim(w["image"])) > 12 for w in shown):
                shown.append(v)
        if len(shown) > 1:
            # 左右相反的排到前面，免得版本太多时被挤掉
            versions.append([shown[0], *sorted(shown[1:], key=lambda v: v["flip"] == shown[0]["flip"])][:COLS])
        manifest.append(dict(n=n, versions=[dict(file=str(out / v["name"]), source=v["label"], url=v["src"], flip=v["flip"], size=f"{v['image'].width}x{v['image'].height}") for v in k["all"]]))
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
    if versions:
        sheet = Image.new("RGB", (CELL_W * max(map(len, versions)), (CELL_H + 20) * len(versions)), "white")
        for row, shown in enumerate(versions):
            for column, v in enumerate(shown):
                cell(sheet, column, row, v["image"], f"{v['name'][:-4]} {v['label']} {v['image'].width}x{v['image'].height}" + (" FLIP" if v["flip"] else ""))
        sheet.save(out / "versions.png")
    for page in range(0, len(kept), PER_SHEET):
        part = kept[page:page + PER_SHEET]
        rows = -(-len(part) // COLS)
        sheet = Image.new("RGB", (CELL_W * COLS, (CELL_H + 20) * rows), "white")
        for i, k in enumerate(part):
            cell(sheet, i % COLS, i // COLS, k["image"], f"{page + i + 1:02d} {k['label']} {k['image'].width}x{k['image'].height}")
        sheet.save(out / f"sheet{page // PER_SHEET + 1}.png")
    mirrored = sum(len({v["flip"] for v in k["all"]}) > 1 for k in kept)
    print(f"共 {len(items)} 张，去重后 {len(kept)} 张，失败 {len(failed)} 张" + (f"；{len(versions)} 张有看得出差别的版本，见 versions.png" if versions else "")
          + (f"；{mirrored} 张有左右相反的版本，对着户型图挑" if mirrored else ""))
    for line in failed:
        print("失败：", line)


if __name__ == "__main__":
    main(*sys.argv[1:3])
