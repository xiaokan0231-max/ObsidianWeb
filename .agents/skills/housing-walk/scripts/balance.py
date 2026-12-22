#!/usr/bin/env python3
"""把几家中介的曝光和色温拉到一起，免得同一面墙一块黄一块蓝。

用法：python3 -I balance.py 编号
两张照片都拍到的地方，调完颜色该一样。每间房以草稿里写了 base: true 的照片为准，没写就取第一张。
基准照片自己也偏色时，在草稿里给它写 gain，别的照片跟着它走。
只拍了灶台、挡板这类有颜色的东西的照片，拿来比会把白墙带偏：写 solo: true，它就只用自己的 gain，不参与比较。
墙、地板、天花板、设备分开调：过道里常是暖灯照着墙，地板却反着窗外的光，一个倍数拉不平。
结果存成草稿旁边的 gains.json，housing-space.mjs 会自己去读。
"""
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

TRACE = Path(__file__).resolve().parent / "trace.mjs"
NAMES = {"wall": "墙", "box": "设备", "ceiling": "天花板", "floor": "地板"}


def linear(c):
    # 倍数是乘在光强上的，照片存的是压过的亮度，先还原
    return np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)


def plain(rows):
    """一面墙里多半有柜子、挡板和影子，最亮的那一片才是墙本来的颜色。最亮的头几点常是反光，也不要。"""
    rows = np.array(sorted(rows, key=lambda c: c.sum()))
    return np.median(rows[int(len(rows) * 0.65):int(len(rows) * 0.95) + 1], axis=0)


def fit(shots, bases, notes, start):
    """notes 每条是（甲, 乙, 乙比甲亮多少, 信几分）。求每张照片的倍数（取对数），差得太多的那几条自动少信。"""
    at = {n: i for i, n in enumerate(shots)}
    first, second = (np.array([at[note[k]] for note in notes], int) for k in (0, 1))
    apart, trust = np.array([note[2] for note in notes]).reshape(-1, 3), np.array([note[3] for note in notes])
    result, total = np.zeros((len(shots), 3)), trust.sum() + 1
    for channel in range(3):
        weight = trust.copy()
        for _ in range(30):
            matrix, vector = np.zeros((len(shots),) * 2), np.zeros(len(shots))
            np.add.at(matrix, (first, first), weight)
            np.add.at(matrix, (second, second), weight)
            np.add.at(matrix, (first, second), -weight)
            np.add.at(matrix, (second, first), -weight)
            np.add.at(vector, first, weight * apart[:, channel])
            np.add.at(vector, second, -weight * apart[:, channel])
            for n in shots:
                # 基准照片几乎不动，其余的只在比得太少时才靠向起点
                known = trust[(first == at[n]) | (second == at[n])].sum()
                hold = total if n in bases else 3 if known < 3 else 0.3
                matrix[at[n], at[n]] += hold
                vector[at[n]] += hold * start[n][channel]
            x = np.linalg.solve(matrix, vector)
            miss = x[first] - x[second] - apart[:, channel]
            weight = trust / (1 + (miss / 0.25) ** 2)
        result[:, channel] = x
    return {n: result[at[n]] for n in shots}


def main(draft):
    data = json.loads(subprocess.run(["node", TRACE, draft, "samples"], check=True, stdout=subprocess.PIPE).stdout)
    photos = data["photos"]
    # 先糊一点，免得对着木纹和噪点比颜色
    pixels = [np.asarray(Image.open(p["path"]).convert("RGB").filter(ImageFilter.GaussianBlur(3)), float) / 255 for p in photos]
    gains = {}
    for room, points in data["rooms"].items():
        shots = [n for n, p in enumerate(photos) if p["room"] == room]
        if not shots:
            continue
        for n in [n for n in shots if photos[n]["solo"]]:
            shots.remove(n)
            gains[f'{photos[n]["file"]} {room}'] = {"gain": photos[n]["gain"]}
        if not shots:
            continue
        bases = [n for n in shots if photos[n]["base"]] or shots[:1]
        looks, pairs = {kind: {} for kind in NAMES}, {kind: [] for kind in NAMES}
        for point in points:
            seen = []
            for hit in point["seen"]:
                image = pixels[hit["photo"]]
                c = image[min(int(hit["v"]), image.shape[0] - 1), min(int(hit["u"]), image.shape[1] - 1)]
                # 水印、过曝和死黑的地方看不出原来的颜色
                if hit["photo"] in shots and not hit["stamp"] and c.max() < 0.97 and c.min() > 0.06:
                    seen.append((hit["photo"], np.log(linear(c))))
                    looks[point["kind"]].setdefault(hit["photo"], []).append(seen[-1][1])
            pairs[point["kind"]] += [(a, b, cb - ca, 1 / len(seen)) for i, (a, ca) in enumerate(seen) for b, cb in seen[i + 1:]]
        middle = {kind: {n: plain(rows) for n, rows in seen.items() if len(rows) > 7} for kind, seen in looks.items()}
        found = {}
        for kind in NAMES:
            # 墙和天花板多半是同一种白：没拍到同一处时，就让整面的颜色靠向基准。设备各有各的颜色，不能这样比
            same = middle["wall"] if kind == "ceiling" and not any(n in middle[kind] for n in bases) else middle[kind]
            target = next((same[n] for n in bases if n in same), None)
            trust = {"wall": 0.5, "ceiling": 0.5, "floor": 0.1, "box": 0}[kind]
            busy = sum(pair[3] for pair in pairs[kind]) / len(shots)
            notes = pairs[kind] + [(bases[0], n, look - target, trust * busy + trust) for n, look in middle[kind].items() if n not in bases and target is not None and trust]
            start = found.get("wall") or {n: np.log(photos[n]["gain"]) if n in bases else np.zeros(3) for n in shots}
            found[kind] = fit(shots, bases, notes, start) if notes else start
            for n in [n for n in found[kind] if n not in bases and kind in ("floor", "box") and n in looks[kind]]:
                # 反着窗光的台面、木柜门，两张照片里本来就不是同一个颜色，硬拉会调出蓝色的柜子。比直接用墙的倍数更合，才用它
                def miss(gain):
                    mine = {**found[kind], n: gain}
                    return np.median([abs(pair[2] + mine[pair[1]] - mine[pair[0]]).mean() for pair in pairs[kind] if n in pair[:2]] or [0])
                if np.ptp(found[kind][n] - found["wall"][n]) > 0.6 or miss(found[kind][n]) > 0.3 and miss(found[kind][n]) > 0.85 * miss(found["wall"][n]):
                    print(f'  {photos[n]["file"][:6]} 的{NAMES[kind]}拉不平，改用墙的倍数。还是偏色就在草稿里手写 gains')
                    found[kind] = {**found[kind], n: found["wall"][n]}
            if pairs[kind]:
                apart = np.array([pair[2] for pair in pairs[kind]])
                after = np.array([pair[2] + found[kind][pair[1]] - found[kind][pair[0]] for pair in pairs[kind]])
                print(f"{room} {NAMES[kind]}：对了 {len(apart)} 处，差 {math.expm1(np.median(np.abs(apart))):.0%} → {math.expm1(np.median(np.abs(after))):.0%}")
        for n in shots:
            value = {kind: [round(min(3, max(0.35, math.exp(v))), 3) for v in found[kind][n]] for kind in NAMES}
            gains[f'{photos[n]["file"]} {room}'] = {"gain": value["wall"], "gains": {kind: gain for kind, gain in value.items() if gain != value["wall"]}} if n not in bases else {"gain": photos[n]["gain"]}
            print(f'  {photos[n]["file"][:6]} ' + ("基准" if n in bases else "  ".join(f"{NAMES[kind]} {gain}" for kind, gain in value.items() if n in looks[kind])))
    target = Path(data["folder"]) / "gains.json"
    target.write_text(json.dumps(gains, indent=1) + "\n")
    print(f"已写入 {target}")


if __name__ == "__main__":
    main(*sys.argv[1:])
