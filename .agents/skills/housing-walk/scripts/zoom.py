#!/usr/bin/env python3
"""把图放大，四周和内部画上刻度，用来读墙角、门窗在图上的像素位置。

用法：python3 -I zoom.py 图片 输出.png [左 上 右 下] [放大倍数]
刻度写的是原图像素，读到多少就往草稿里写多少，不用换算。
"""
import sys

from PIL import Image, ImageDraw, ImageFont

LONG = 1500  # 长边放到这么大。再大时看图工具会自己缩小，反而读不准


def main(source, target, *rest):
    image = Image.open(source).convert("RGB")
    numbers = [float(v) for v in rest]
    left, top, right, bottom = [round(v) for v in numbers[:4]] if len(numbers) >= 4 else (0, 0, image.width, image.height)
    part = image.crop((left, top, right, bottom))
    scale = numbers[-1] if len(numbers) in (1, 5) else LONG / max(part.size)
    big = part.resize((round(part.width * scale), round(part.height * scale)), Image.LANCZOS)
    draw = ImageDraw.Draw(big, "RGBA")
    font = ImageFont.load_default(size=13)
    # 刻度之间留 60 到 150 个屏幕像素，太密会盖住要看的角
    step = next(s for s in (1, 2, 5, 10, 20, 50, 100, 200, 500) if s * scale >= 60)
    for axis, (start, stop) in enumerate(((left, right), (top, bottom))):
        for value in range(-(-start // step) * step, stop, step):
            at = (value - start) * scale
            line = [(at, 0), (at, big.height)] if axis == 0 else [(0, at), (big.width, at)]
            draw.line(line, fill=(255, 0, 0, 90), width=1)
            for spot in ((at + 2, 1), (at + 2, big.height - 16)) if axis == 0 else ((1, at + 1), (big.width - 34, at + 1)):
                draw.rectangle((spot[0] - 1, spot[1], spot[0] + 8 * len(str(value)) + 1, spot[1] + 14), fill=(255, 255, 255, 190))
                draw.text(spot, str(value), fill=(200, 0, 0, 255), font=font)
    big.save(target)
    print(f"原图 {image.width}x{image.height}，这一块 {left},{top} 到 {right},{bottom}，放大 {scale:.2f} 倍，刻度间隔 {step}")


if __name__ == "__main__":
    main(*sys.argv[1:])
