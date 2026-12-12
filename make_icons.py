#!/usr/bin/env python3
"""依存ライブラリなしで時計アイコンPNGを生成する。
標準ライブラリ(zlib, struct)のみでRGBA PNGを手書きする。"""
import struct, zlib, math, os

def write_png(path, size, draw_fn):
    # draw_fn(x, y) -> (r, g, b, a)
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # filter type 0
        for x in range(size):
            r, g, b, a = draw_fn(x, y, size)
            raw += bytes((r, g, b, a))
    def chunk(typ, data):
        c = struct.pack(">I", len(data)) + typ + data
        c += struct.pack(">I", zlib.crc32(typ + data) & 0xffffffff)
        return c
    sig = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8-bit RGBA
    idat = zlib.compress(bytes(raw), 9)
    png = sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

def draw(x, y, size):
    cx = cy = size / 2
    dx = x - cx
    dy = y - cy
    dist = math.hypot(dx, dy)
    R = size * 0.46          # 時計の外円半径
    ring = size * 0.055      # 縁の太さ

    # 背景（角丸の濃紺）— キャンバス全体はアプリ背景色
    top = (20, 27, 49)
    bot = (11, 16, 32)
    bg = lerp(top, bot, y / size) + (255,)

    # 文字盤
    face_bg = (238, 242, 255)
    accent = (110, 168, 254)

    if dist <= R - ring:
        # 文字盤内部
        col = face_bg
        # 中心ドット
        if dist <= size * 0.03:
            col = (31, 41, 64)
            return col + (255,)
        # 時計の針（12時方向と3時少し）：短針(上)・長針(右上)
        ang = math.atan2(-dy, dx)  # 画面座標→数学座標
        # 長針: 真上 (90度) 付近、太さと長さ
        def hand(angle_deg, length, width):
            a = math.radians(angle_deg)
            hx = math.cos(a)
            hy = math.sin(a)
            # 点を針ベクトルに射影
            proj = dx * hx + (-dy) * hy
            perp = abs(dx * (-hy) + (-dy) * hx)
            return 0 <= proj <= length and perp <= width
        if hand(90, R * 0.72, size * 0.022):      # 長針（上）
            return accent + (255,)
        if hand(0, R * 0.5, size * 0.028):         # 短針（右）
            return (31, 41, 64) + (255,)
        # 目盛り（12点）
        for h in range(12):
            a = math.radians(h * 30 - 90)
            tx = cx + math.cos(a) * (R - ring - size * 0.04)
            ty = cy + math.sin(a) * (R - ring - size * 0.04)
            if math.hypot(x - tx, y - ty) <= size * 0.016:
                return (138, 149, 184) + (255,)
        return col + (255,)
    elif dist <= R:
        # 縁
        return accent + (255,)
    else:
        return bg

for s in (192, 512):
    write_png(f"/projects/sandbox/icons/icon-{s}.png", s, draw)
    print("wrote", s)
print("done")
