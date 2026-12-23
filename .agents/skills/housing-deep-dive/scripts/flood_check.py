#!/usr/bin/env python3
"""查地址在不在河川洪水和土砂灾害的预想范围里，数据来自国土地理院「重ねるハザードマップ」。

用法：python3 -I flood_check.py "東京都千代田区千代田1-1" ["第二个地址" …]
      python3 -I flood_check.py 35.68400,139.75280      知道准确位置时直接写纬度,经度

只能说明那一格地图上的颜色。地址常常只解析到街区，可能偏一百多米：把打印出来的坐标放到地图上看一眼，
偏了就改写坐标再查。
偏十来米结论就可能相反：只要旁边十几米内有色块，就用谷歌卫星图上这栋楼中心的坐标再查一次。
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


REACH = 60  # 米。楼本身不淹，出门那段路淹了一样回不了家，所以多看一圈
SIDES = ["东", "东南", "南", "西南", "西", "西北", "北", "东北"]


def tile_pixel(layer, lon, lat):
    landslide = layer.startswith("05_")
    n = 2 ** ZOOM * 256
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    metre = n / (40075017 * math.cos(math.radians(lat)))  # 一米是几个像素
    tiles = {}

    def pixel(px, py):
        """跨到隔壁那格也照样读。没有图层的格子返回 None。"""
        key = (int(px // 256), int(py // 256))
        if key not in tiles:
            try:
                tiles[key] = Image.open(io.BytesIO(get(f"https://disaportaldata.gsi.go.jp/raster/{layer}/{ZOOM}/{key[0]}/{key[1]}.png"))).convert("RGBA")
            except urllib.error.HTTPError as error:
                if error.code != 404:
                    raise
                tiles[key] = None
        return tiles[key] and tiles[key].getpixel((int(px % 256), int(py % 256)))

    def name(p):
        if p is None or p[3] == 0:
            return ""
        if landslide:  # 这类图层的颜色只分警戒区和特别警戒区，不表示深度
            return "在警戒区内"
        best = min(DEPTH, key=lambda c: sum((a - b) ** 2 for a, b in zip(c, p)))
        far = sum((a - b) ** 2 for a, b in zip(best, p))
        return DEPTH[best] if far < 900 else f"有色 {p[:3]}"

    here = pixel(x, y)
    nearest = {}  # 每种深度离得最近的那处
    for east in range(-REACH, REACH + 1, 2):
        for south in range(-REACH, REACH + 1, 2):
            away = math.hypot(east, south)
            label = away <= REACH and name(pixel(x + east * metre, y + south * metre))
            if label and away < nearest.get(label, (REACH + 1,))[0]:
                nearest[label] = (away, SIDES[round(math.atan2(south, east) / (math.pi / 4)) % 8])
    # 404 是这一格没有图层，可能是没有风险，也可能是当地没公布，两种要分开说
    text = name(here) or ("这一格没有数据" if here is None else "不在范围内")
    others = [f"{label}（{side}边约 {away:.0f} 米）" for label, (away, side) in sorted(nearest.items(), key=lambda i: i[1][0]) if label != name(here)]
    return f"{text}；{REACH} 米内{'最近的还有：' + '、'.join(others) if others else '没有别的色块'}"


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
