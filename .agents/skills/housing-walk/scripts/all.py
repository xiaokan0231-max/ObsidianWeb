#!/usr/bin/env python3
"""改一次草稿跑一次：求解、调色、检查、核对图、预览，一条命令做完。

用法：python3 -I all.py 编号 输出目录
输出目录里：overlay-1.png……（每张六张照片，棱线压在墙角上才算对）、marks.png（差得多的照片，每个标的点放大一格）、render.png（每间房看一眼）。
只算不存。看着没问题了，再运行 node scripts/housing-space.mjs 编号 --write。
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]


def run(*command, quiet=False):
    done = subprocess.run([str(part) for part in command], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if not quiet or done.returncode:
        print(done.stdout.strip())
    return done


def main(draft, out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for old in [*out.glob("overlay-*.png"), out / "marks.png"]:
        old.unlink(missing_ok=True)
    print("== 求解")
    if run("node", "scripts/housing-space.mjs", draft).returncode:
        sys.exit(1)
    print("== 调色")
    toned = run("python3", "-I", HERE / "balance.py", draft, quiet=True)
    print("\n".join(line for line in toned.stdout.splitlines() if "拉不平" in line or "对了" in line) if not toned.returncode else "调色出错，先看上面")
    print("== 检查")
    run("node", HERE / "check.mjs", draft)
    shots = json.loads(subprocess.run(["node", HERE / "trace.mjs", draft, "lines"], cwd=ROOT, check=True, stdout=subprocess.PIPE).stdout)
    # 同一张照片贴在两间房时要看两次，所以按次序号取，不按文件名
    for i in range(0, len(shots), 6):
        run("python3", "-I", HERE / "overlay.py", draft, out / f"overlay-{i // 6 + 1}.png", ",".join(str(k) for k in range(i, min(i + 6, len(shots)))), quiet=True)
    off = [str(i) for i, shot in enumerate(shots) if max(((m["u"] - m["hit"][0]) ** 2 + (m["v"] - m["hit"][1]) ** 2) ** 0.5 for m in shot["marks"]) > shot["size"][0] * 0.012]
    if off:
        run("python3", "-I", HERE / "overlay.py", draft, out / "marks.png", ",".join(off), "--marks", quiet=True)
    run("python3", "-I", HERE / "render.py", draft, out / "render.png", quiet=True)
    print(f"== 看图：{out} 里的 overlay-1 到 {-(-len(shots) // 6)}" + ("、marks（有点差得多）" if off else "") + "、render")


if __name__ == "__main__":
    main(*sys.argv[1:3])
