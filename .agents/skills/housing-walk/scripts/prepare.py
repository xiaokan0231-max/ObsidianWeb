#!/usr/bin/env python3
"""开工前跑一次：把这套房已有的照片编号、拼成总览图，并在 Vault 里放一份待填的草稿。

用法：python3 -I prepare.py 编号 输出目录
输出目录里会有 01.jpg、02.jpg……（按卡片里的顺序，编号和草稿里的 P 一致）和总览图 sheet1.png……
草稿放在 80_AI分析/_找房3D/编号/draft.mjs。已经有草稿时不动它，只把新增的照片列出来。
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

HERE = Path(__file__).resolve().parent
CELL_W, CELL_H, COLS, PER_SHEET = 460, 350, 4, 16
READ = """
import { readFile } from "node:fs/promises";
import { join } from "node:path";
const root = process.argv[1], { VAULT } = await import(root + "/scripts/vault-lib.mjs"), { HOUSING_PATH, readRentals } = await import(root + "/lib/housing.ts");
const row = readRentals(await readFile(join(VAULT, HOUSING_PATH), "utf8")).listings.find((item) => item.rank === Number(process.argv[2]));
console.log(JSON.stringify({ vault: VAULT, row }));
"""


def main(rank, out):
    root = HERE.parents[3]
    data = json.loads(subprocess.run(["node", "--input-type=module", "-e", READ, "--", str(root), rank], check=True, stdout=subprocess.PIPE).stdout)
    row, analysis, out = data.get("row"), Path(data["vault"]) / "80_AI分析", Path(out)
    if not row:
        sys.exit(f"找房页上没有 #{rank}")
    out.mkdir(parents=True, exist_ok=True)
    print(f"#{rank} {row['name']}，{row.get('layout')}，{row['area']} 平米，{row.get('floor')} 楼，{row.get('year')} 年，{row.get('structure')}，朝{row.get('facing')}")
    for key in ("twoRooms", "roomNotes"):
        if row.get(key):
            print(" ", row[key])
    shots = []
    for n, photo in enumerate(row.get("photos", []), 1):
        source = analysis / "_找房图" / photo["file"]
        image = ImageOps.exif_transpose(Image.open(source)).convert("RGB")
        name = f"{n:02d}{source.suffix}"
        shutil.copyfile(source, out / name)
        shots.append((n, photo, image))
        print(f"{n:3d} {photo['kind']:9s}{image.width}x{image.height}  {photo.get('note', '')}")
    for page in range(0, len(shots), PER_SHEET):
        part = shots[page:page + PER_SHEET]
        sheet = Image.new("RGB", (CELL_W * COLS, (CELL_H + 18) * -(-len(part) // COLS)), "white")
        draw = ImageDraw.Draw(sheet)
        for i, (n, photo, image) in enumerate(part):
            x, y = i % COLS * CELL_W, i // COLS * (CELL_H + 18)
            sheet.paste(ImageOps.contain(image, (CELL_W - 6, CELL_H - 4)), (x + 3, y + 17))
            draw.text((x + 5, y + 3), f"{n:02d} {photo['kind']} {image.width}x{image.height}", fill="red")
        sheet.save(out / f"sheet{page // PER_SHEET + 1}.png")
    lines = "\n".join(f'  {n}: ["{p["file"]}", {image.width}, {image.height}], // {p["kind"]}{"：" + p["note"] if p.get("note") else ""}' for n, p, image in shots)
    folder = analysis / "_找房3D" / rank
    ready = next((folder / name for name in ("draft.mjs", "draft.json") if (folder / name).exists()), None)
    if ready:
        used = ready.read_text()
        new = [f"{n:02d}" for n, p, _ in shots if p["file"] not in used]
        print(f"已有草稿 {ready}" + (f"，里面没提到的照片：{'、'.join(new)}" if new else ""))
        return
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "draft.mjs").write_text((HERE.parent / "references" / "draft-template.txt").read_text().replace("//PHOTOS", lines))
    print(f"草稿在 {folder / 'draft.mjs'}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
