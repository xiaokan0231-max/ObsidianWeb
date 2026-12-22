#!/usr/bin/env python3
"""把模型画回照片上，看墙角、门窗和设备对得准不准。

用法：python3 -I overlay.py 编号 输出.png 照片[,照片…]            把棱线画在照片上：墙红、门窗绿、设备蓝
      python3 -I overlay.py 编号 输出.png 照片[,照片…] --marks    每个标的点放大一格：红十字是标的，蓝圈是模型算的
照片写文件名开头几位，或写它在草稿里排第几（从 0 起，每格左上角标着），写 all 是全部。一次四到六张看得最清楚。
"""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

TRACE = Path(__file__).resolve().parent / "trace.mjs"


def main(draft, target, which, mode=""):
    shots = json.loads(subprocess.run(["node", TRACE, draft, "lines"], check=True, stdout=subprocess.PIPE).stdout)
    for i, shot in enumerate(shots):
        shot["name"] = f'{i} {shot["file"][:6]} {shot["room"]}'
    if which != "all":
        shots = [shots[int(name)] if len(name) < 3 else next(s for s in shots if s["file"].startswith(name)) for name in which.split(",")]
    tiles = [tile for shot in shots for tile in (marks(shot) if mode == "--marks" else [lines(shot)])]
    # 一行放不下就换行，每格仍是原来的清晰度
    rows, row, width = [], [], 0
    for tile in tiles:
        if row and width + tile.width > 1900:
            rows.append(row)
            row, width = [], 0
        row.append(tile)
        width += tile.width + 5
    rows.append(row)
    sheet = Image.new("RGB", (max(sum(t.width + 5 for t in r) for r in rows), sum(max(t.height for t in r) + 5 for r in rows)), "white")
    top = 0
    for r in rows:
        left = 0
        for tile in r:
            sheet.paste(tile, (left, top))
            left += tile.width + 5
        top += max(t.height for t in r) + 5
    sheet.save(target)
    print(f"{len(shots)} 张照片，图 {sheet.width}x{sheet.height}")


def lines(shot):
    image = Image.open(shot["path"]).convert("RGB")
    k = 700 / image.height
    image = image.resize((round(image.width * k), 700), Image.LANCZOS)
    draw = ImageDraw.Draw(image)
    for x0, y0, x1, y1, color in shot["lines"]:
        draw.line([(x0 * k, y0 * k), (x1 * k, y1 * k)], fill=color, width=2)
    label(draw, shot["name"])
    return image


def marks(shot):
    image = Image.open(shot["path"]).convert("RGB")
    reach = image.width / 16
    tiles = []
    for mark in shot["marks"]:
        u, v = mark["u"], mark["v"]
        box = (round(u - reach), round(v - reach), round(u + reach), round(v + reach))
        k = 230 / (box[2] - box[0])
        tile = image.crop(box).resize((230, 230), Image.LANCZOS)
        draw = ImageDraw.Draw(tile)
        x, y = (u - box[0]) * k, (v - box[1]) * k
        for a, b in (((x - 16, y), (x - 4, y)), ((x + 4, y), (x + 16, y)), ((x, y - 16), (x, y - 4)), ((x, y + 4), (x, y + 16))):
            draw.line([a, b], fill="#ff2020", width=2)
        a, b = (mark["hit"][0] - box[0]) * k, (mark["hit"][1] - box[1]) * k
        draw.ellipse((a - 5, b - 5, a + 5, b + 5), outline="#2060ff", width=2)
        label(draw, f'{shot["name"].split()[0]}: {mark["name"]}')
        tiles.append(tile)
    return tiles


def label(draw, text):
    font = ImageFont.load_default(size=13)
    draw.rectangle((0, 0, draw.textlength(text, font=font) + 6, 17), fill="black")
    draw.text((3, 1), text, fill="white", font=font)


if __name__ == "__main__":
    main(*sys.argv[1:])
