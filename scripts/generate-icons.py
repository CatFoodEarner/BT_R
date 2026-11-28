"""Generate crisp pixel-art PWA icons for 아기시간 from App icon candidate.jpg."""
import os
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC_ICON = os.path.join(ROOT, "App icon candidate.jpg")
OUT_DIR = os.path.join(ROOT, "app", "public", "icons")
os.makedirs(OUT_DIR, exist_ok=True)


def make_transparent_pacifier(img: Image.Image) -> Image.Image:
    rgba = img.convert("RGBA")
    pixels = rgba.load()
    w, h = rgba.size
    # Flood-fill from corners so interior whites (holes in shield) stay opaque white
    visited = [[False] * w for _ in range(h)]
    stack = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
    while stack:
        x, y = stack.pop()
        if x < 0 or x >= w or y < 0 or y >= h or visited[y][x]:
            continue
        r, g, b, a = pixels[x, y]
        if r > 238 and g > 238 and b > 238:
            visited[y][x] = True
            pixels[x, y] = (255, 255, 255, 0)
            stack.extend([(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)])
    bbox = rgba.getbbox()
    if bbox:
        rgba = rgba.crop(bbox)
    return rgba


def render_icon(pacifier: Image.Image, size: int, padding_ratio: float, bg_color=(245, 242, 252, 255)) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), bg_color)
    target = int(size * (1.0 - 2 * padding_ratio))
    pw, ph = pacifier.size
    scale = min(target / pw, target / ph)
    nw = max(1, int(round(pw * scale)))
    nh = max(1, int(round(ph * scale)))
    # Preserve crisp pixel-art look
    resized = pacifier.resize((nw, nh), Image.Resampling.NEAREST)
    ox = (size - nw) // 2
    oy = (size - nh) // 2
    canvas.paste(resized, (ox, oy), resized)
    return canvas


def main():
    raw = Image.open(SRC_ICON)
    pacifier = make_transparent_pacifier(raw)
    specs = [
        ("favicon.png", 64, 0.08),
        ("apple-touch-icon.png", 180, 0.12),
        ("icon-192.png", 192, 0.12),
        ("icon-512.png", 512, 0.12),
        ("icon-maskable-512.png", 512, 0.22),
    ]
    for name, sz, pad in specs:
        out = render_icon(pacifier, sz, pad)
        out_path = os.path.join(OUT_DIR, name)
        out.save(out_path, format="PNG")
        print(f"Saved {out_path} ({sz}x{sz})")


if __name__ == "__main__":
    main()
