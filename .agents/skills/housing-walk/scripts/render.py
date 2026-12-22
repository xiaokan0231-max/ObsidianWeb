#!/usr/bin/env python3
"""不开页面，先看看搭出来是什么样。每间房站在 view 那里看一眼，外加一张俯视。

用法：python3 -I render.py 编号 输出.png                       每间房一格
      python3 -I render.py 编号 输出.png 横,纵,朝向[,低头]…     站在户型图的这一点看，朝向和 view 一样写

贴照片的规则和页面一致：排在前面的照片优先，被挡住的不贴，斜线是没拍到，偏黄是同楼别的房间的照片。
家具只在俯视和「一进来」里画成蓝灰色方块，别的格子不画，免得挡住墙和地板。
"""
import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

TRACE = Path(__file__).resolve().parent / "trace.mjs"
WIDE, TALL, FIELD = 620, 430, np.radians(68)
NEAR = 0.05


def turned(yaw, pitch, roll):
    """镜头的右、上、后三个方向，和页面的 YXZ 顺序一致。"""
    cy, sy, cp, sp, cr, sr = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch), np.cos(roll), np.sin(roll)
    y = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    x = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
    z = np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
    return y @ x @ z


def rays(turn, focal, width, height):
    u, v = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    way = np.stack([(u - width / 2) / (focal * width), -(v - height / 2) / (focal * width), -np.ones_like(u)], -1).reshape(-1, 3)
    return way @ turned(*turn).T


def cast(panels, eye, way, outside=False):
    """每条视线最先碰到哪个面。way 沿镜头方向的长度是 1，所以得到的远近就是深度。站在门外拍的，墙的背面也挡。"""
    depth, which = np.full(len(way), np.inf), np.full(len(way), -1)
    for i, p in enumerate(panels):
        slope = way @ p["n"]
        with np.errstate(divide="ignore", invalid="ignore"):
            t = ((p["origin"] - eye) @ p["n"]) / slope
        solid = outside and p["kind"] == "wall" and not p.get("when")
        hit = np.flatnonzero(((slope < 0) | solid) & (t > NEAR) & (t < depth))
        at = eye + way[hit] * t[hit, None] - p["origin"]
        a, b = at @ p["across"] / (p["across"] @ p["across"]), at @ p["up"] / (p["up"] @ p["up"])
        hit = hit[(a >= 0) & (a <= 1) & (b >= 0) & (b <= 1)]
        depth[hit], which[hit] = t[hit], i
    return depth, which


def smooth(low, high, x):
    t = np.clip((x - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def linear(c):
    return np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)


def ready(scene):
    for p in scene["panels"]:
        for key in ("origin", "across", "up"):
            p[key] = np.array(p[key], float)
        n = np.cross(p["across"], p["up"])
        p["n"] = n / np.linalg.norm(n)
        p["rgb"] = linear(np.array([int(p["color"][i:i + 2], 16) / 255 for i in (1, 3, 5)]))
    return scene


def shoot(job):
    """照片当时能看到多远。只看它拍的那间，拍照时门都关着。"""
    panels, photo, scale = job
    width, height = photo["size"]
    k = 512 / max(width, height)
    w, h = round(width * k), round(height * k)
    x, y, up = photo["camera"]["at"]
    eye = np.array([x / scale, up, y / scale])
    depth, _ = cast([p for p in panels if p["room"] == photo["room"]], eye, rays(photo["camera"]["turn"], photo["camera"]["focal"], w, h), photo["outside"])
    return dict(photo, eye=eye, depth=depth.reshape(h, w), pixels=linear(np.asarray(Image.open(photo["path"]).convert("RGB"), float) / 255))


def area(boxes, u, v, width):
    found = np.zeros(len(u))
    for x0, y0, x1, y1 in boxes or []:
        soft = 0.02 * width
        found = np.maximum(found, smooth(x0 - soft, x0, u) * smooth(y0 - soft, y0, v) * (1 - smooth(x1, x1 + soft, u)) * (1 - smooth(y1, y1 + soft, v)))
    return found


def paste(photo, at, normal):
    """这几点在这张照片里是什么颜色，信几分，其中几分是水印。"""
    width, height = photo["size"]
    way = (at - photo["eye"]) @ turned(*photo["camera"]["turn"])
    deep = -way[:, 2]
    f = photo["camera"]["focal"] * width
    with np.errstate(divide="ignore", invalid="ignore"):
        u, v = width / 2 + f * way[:, 0] / deep, height / 2 - f * way[:, 1] / deep
    inside = (deep > NEAR) & (u > 0) & (v > 0) & (u < width) & (v < height)
    trust = np.zeros(len(at))
    color = np.zeros((len(at), 3))
    k = np.flatnonzero(inside)
    if not len(k):
        return color, trust, trust
    u, v, deep = u[k], v[k], deep[k]
    toward = photo["eye"] - at[k]
    facing = np.einsum("ij,ij->i", normal[k], toward) / np.linalg.norm(toward, axis=1)
    h, w = photo["depth"].shape
    nearest = photo["depth"][np.minimum((v / height * h).astype(int), h - 1), np.minimum((u / width * w).astype(int), w - 1)]
    edge = np.minimum(np.minimum(u, width - u) / width, np.minimum(v, height - v) / height)
    slack = 0.03 + 0.09 * (1 - facing)
    a = smooth(0, 0.05, edge) * smooth(0.03, 0.12, facing) * (1 - smooth(slack, slack + 0.05, deep - nearest))
    a *= 1 - area(photo.get("hide"), u, v, width)
    if photo.get("cut"):
        x0, y0, x1, y1 = photo["cut"]
        beyond = ((x1 - x0) * (v - y0) - (y1 - y0) * (u - x0)) / np.hypot(x1 - x0, y1 - y0) / width
        a *= 1 - smooth(-0.015, 0, beyond)
    trust[k] = a
    color[k] = photo["pixels"][np.minimum(v.astype(int), height - 1), np.minimum(u.astype(int), width - 1)]
    mark = np.zeros(len(at))
    mark[k] = area(photo.get("stamp"), u, v, width)
    return color, trust, mark


def look(job):
    scene, shots, view = job
    panels = [p for p in scene["panels"] if not p.get("hidden") and not (view.get("above") and (p["kind"] == "ceiling" or p.get("high"))) and (view.get("full") or p["kind"] != "piece")]
    x, y, up = view["at"]
    eye = np.array([x / scene["scale"], up, y / scene["scale"]])
    way = rays(view["turn"], TALL / WIDE / (2 * np.tan(view.get("field", FIELD) / 2)), WIDE, TALL)
    depth, which = cast(panels, eye, way)
    picture = np.tile(linear(np.array([0.79, 0.83, 0.855])), (len(way), 1))
    light = np.array([0.35, 0.9, 0.5]) / np.linalg.norm([0.35, 0.9, 0.5])
    groups = {}
    for i, p in enumerate(panels):
        groups.setdefault((p["room"], p["kind"]), []).append(i)
    for (room, kind), members in groups.items():
        k = np.flatnonzero(np.isin(which, members))
        if not len(k):
            continue
        at = eye + way[k] * depth[k, None]
        normal = np.array([p["n"] for p in panels])[which[k]]
        plain = np.array([p["rgb"] for p in panels])[which[k]] * (0.86 + 0.14 * normal @ light)[:, None]
        color, left, borrowed = np.zeros_like(plain), np.ones(len(k)), np.zeros(len(k))
        spare, bare, lent = np.zeros_like(plain), np.ones(len(k)), np.zeros(len(k))
        for shot in shots:
            if shot["room"] != room or kind not in shot.get("only", ("wall", "floor", "ceiling", "box")):
                continue
            seen, trust, stamp = paste(shot, at, normal)
            seen = np.minimum(seen * np.array(shot.get("gains", {}).get(kind, shot["gain"])), 1)
            a, other = trust * (1 - stamp), float(bool(shot.get("other")))
            color += (left * a)[:, None] * seen
            borrowed += left * a * other
            left = left * (1 - a)
            spare += (bare * trust)[:, None] * seen
            lent += bare * trust * other
            bare = bare * (1 - trust)
        line = (at.sum(1) * 7 % 1 < 0.12) & (kind not in ("frame", "piece"))
        color += left[:, None] * (spare + bare[:, None] * plain * (1 - 0.3 * line)[:, None])
        borrowed += left * lent
        picture[k] = color * (1 - (0.55 * borrowed)[:, None] * (1 - np.array([1, 0.86, 0.6])))
    c = np.clip(picture, 0, 1)
    c = np.where(c > 0.0031308, 1.055 * c ** (1 / 2.4) - 0.055, c * 12.92)
    return Image.fromarray((c.reshape(TALL, WIDE, 3) * 255).astype("uint8"))


def main(draft, target, *points):
    scene = ready(json.loads(subprocess.run(["node", TRACE, draft, "scene"], check=True, stdout=subprocess.PIPE).stdout))
    views = scene["views"]
    if points:
        numbers = [[float(v) for v in point.split(",")] for point in points]
        views = [dict(name=point, at=[p[0], p[1], 1.55], turn=[p[2], p[3] if len(p) > 3 else -0.2, 0]) for point, p in zip(points, numbers)]
    else:
        x0, x1, y0, y1 = scene["box"]
        far = max((x1 - x0) / 1.35, y1 - y0) / scene["scale"]
        # 从图的下方斜着往下看，和页面的俯视差不多
        views[0]["full"] = True
        views = [dict(name="俯视", above=True, full=True, field=np.radians(40), at=[(x0 + x1) / 2, (y0 + y1) / 2 + 0.55 * far * scene["scale"], far * 1.6 + 1], turn=[0, -1.23, 0])] + views
    closed = [p for p in scene["panels"] if p.get("when") != "open" and p["kind"] not in ("frame", "piece")]
    with ProcessPoolExecutor(8) as pool:
        shots = list(pool.map(shoot, [(closed, photo, scene["scale"]) for photo in scene["photos"]]))
        tiles = list(pool.map(look, [(scene, shots, view) for view in views]))
    columns = 1 if len(tiles) == 1 else 2 if len(tiles) in (2, 4) else 3
    sheet = Image.new("RGB", ((WIDE + 4) * columns, (TALL + 24) * -(-len(tiles) // columns)), "white")
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 14)
    except OSError:
        font = ImageFont.load_default(size=14)
    for i, (tile, view) in enumerate(zip(tiles, views)):
        x, y = i % columns * (WIDE + 4), i // columns * (TALL + 24)
        sheet.paste(tile, (x, y + 20))
        draw.text((x + 4, y + 2), f'{view["name"]}  {view["at"][0]:.0f},{view["at"][1]:.0f},{view["turn"][0]:.2f},{view["turn"][1]:.2f}', fill="black", font=font)
    sheet.save(target)
    print(f"{len(tiles)} 格，图 {sheet.width}x{sheet.height}")


if __name__ == "__main__":
    main(*sys.argv[1:])
