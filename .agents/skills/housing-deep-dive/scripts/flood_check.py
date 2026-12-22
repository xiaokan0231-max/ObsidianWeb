#!/usr/bin/env python3
"""查地址在不在河川洪水和土砂灾害的预想范围里，数据来自国土地理院「重ねるハザードマップ」。

用法：python3 -I flood_check.py "東京都千代田区千代田1-1" ["第二个地址" …]
      python3 -I flood_check.py 35.68400,139.75280      知道准确位置时直接写纬度,经度

只能说明那一格地图上的颜色。地址常常只解析到街区，可能偏一百多米：把打印出来的坐标放到地图上看一眼，
偏了就改写坐标再查。紧挨色块边缘时以官网地图为准。
下水道排不及的内水没有全国统一的图层，这里查不到，要看区役所自己的浸水图。
"""
import io
import json
import math
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

from PIL import Image

ZOOM = 17
LAYERS = {
    "河川洪水（想定最大规模）": "01_flood_l2_shinsuishin_data",
    "土砂灾害（泥石流）": "05_dosekiryukeikaikuiki",
    "土砂灾害（陡坡）": "05_kyukeishakeikaikuiki",
}
DEPTH = {
    (247, 245, 169): "0.5 米以下", (255, 216, 192): "0.5～3 米", (255, 183, 183): "3～5 米",
    (255, 145, 145): "5～10 米", (242, 133, 201): "10～20 米", (220, 122, 220): "20 米以上",
}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=20).read()


def tile_pixel(layer, lon, lat):
    landslide = layer.startswith("05_")
    n = 2 ** ZOOM
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    url = f"https://disaportaldata.gsi.go.jp/raster/{layer}/{ZOOM}/{int(x)}/{int(y)}.png"
    try:
        image = Image.open(io.BytesIO(get(url))).convert("RGBA")
    except urllib.error.HTTPError as error:
        # 404 是这一格没有图层，可能是没有风险，也可能是当地没公布，两种要分开说
        return f"没有数据（HTTP {error.code}）"
    px, py = int(x % 1 * 256), int(y % 1 * 256)
    around = [image.getpixel((min(255, max(0, px + dx)), min(255, max(0, py + dy)))) for dx in range(-8, 9, 4) for dy in range(-8, 9, 4)]
    here = image.getpixel((px, py))
    def name(p):
        if p[3] == 0:
            return "不在范围内"
        if landslide:  # 这类图层的颜色只分警戒区和特别警戒区，不表示深度
            return "在警戒区内"
        best = min(DEPTH, key=lambda c: sum((a - b) ** 2 for a, b in zip(c, p)))
        far = sum((a - b) ** 2 for a, b in zip(best, p))
        return DEPTH[best] if far < 900 else f"有色 {p[:3]}"
    near = sorted({name(p) for p in around})
    return f"{name(here)}；周围约 10 米：{'、'.join(near)}"


for address in sys.argv[1:]:
    if re.fullmatch(r"\d+\.\d+,\s*\d+\.\d+", address):
        lat, lon = map(float, address.split(","))
        print(address)
    else:
        found = json.loads(get("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + urllib.parse.quote(address)))
        if not found:
            print(address, "→ 地址没解析出来")
            continue
        lon, lat = found[0]["geometry"]["coordinates"]
        print(f"{address} → {found[0]['properties']['title']}（{lat:.5f}, {lon:.5f}）")
    for label, layer in LAYERS.items():
        print("  ", label, "：", tile_pixel(layer, lon, lat))
