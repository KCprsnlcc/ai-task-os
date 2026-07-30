"""Generate favicon.ico and og-image.png for the Tusk web app.

Replicates the favicon.svg geometry (teal rounded square + white tusk-check
quadratic bezier) directly with Pillow, so no SVG-rendering dependency is
needed. Supersamples for antialiasing, then downscales.

Outputs (in this directory):
  - favicon.ico   (multi-size: 16, 32, 48, 64, 128, 256)
  - og-image.png  (1200x630 social card)
  - apple-touch-icon.png (180x180)

Run:  python gen-icons.py
"""
from __future__ import annotations

import math
from PIL import Image, ImageDraw

# Brand teal = HSL(171, 77%, 42%) -> #19bea5
TEAL = (0x19, 0xBE, 0xA5)
WHITE = (0xFF, 0xFF, 0xFF)
DEEP_TEAL = (0x0F, 0x3D, 0x36)  # dark tusk variant

VIEWBOX = 32.0
SS = 64  # supersample factor -> 2048px master


def _bezier_points(p0, p1, p2, n=256):
    """Quadratic bezier samples from p0 to p2 via control p1."""
    pts = []
    for i in range(n + 1):
        t = i / n
        x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0]
        y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]
        pts.append((x, y))
    return pts


# Filled elephant-tusk silhouette (Flask-icon-inspired): thick rounded base
# on the left, tapering to a sharp point curving up-right. A closed crescent
# built from three quadratic beziers. Coordinates in viewBox units.
#   M base-bottom -> outer convex curve to tip -> inner concave curve to
#   base-top -> small curve rounding the base -> close.
TUSK_PATH = [
    ("M", (6.0, 24.0)),
    ("Q", (13.0, 19.0), (27.0, 5.0)),   # outer edge (convex down-left)
    ("Q", (16.0, 9.0), (6.0, 20.0)),    # inner edge (concave)
    ("Q", (6.0, 22.0), (6.0, 24.0)),    # round the base
    ("Z",),
]


def _tusk_polygon(scale: float):
    """Flatten TUSK_PATH to a list of (x, y) pixel points for PIL polygon."""
    pts: list[tuple[float, float]] = []
    cur = (0.0, 0.0)
    start = (0.0, 0.0)
    for seg in TUSK_PATH:
        cmd = seg[0]
        if cmd == "M":
            cur = seg[1]
            start = cur
            pts.append((cur[0] * scale, cur[1] * scale))
        elif cmd == "Q":
            p1, p2 = seg[1], seg[2]
            pts.extend(
                (x * scale, y * scale)
                for x, y in _bezier_points(cur, p1, p2, n=384)[1:]
            )
            cur = p2
        elif cmd == "Z":
            pts.append((start[0] * scale, start[1] * scale))
    return pts


def render_master(size_px: int, bg=TEAL, fill=WHITE, with_bg: bool = True) -> Image.Image:
    """Render the filled tusk mark at `size_px` (square)."""
    master = int(size_px * SS)
    img = Image.new("RGBA", (master, master), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    scale = master / VIEWBOX

    if with_bg:
        rx = 7 * scale
        d.rounded_rectangle([0, 0, master - 1, master - 1], radius=rx, fill=bg + (255,))

    d.polygon(_tusk_polygon(scale), fill=fill + (255,))

    return img.resize((size_px, size_px), Image.LANCZOS)


def make_ico(path: str) -> None:
    sizes = [16, 32, 48, 64, 128, 256]
    # No background chip — standalone white tusk mark (visible on dark tabs).
    images = [render_master(s, with_bg=False, fill=WHITE) for s in sizes]
    images[0].save(path, format="ICO", sizes=[(s, s) for s in sizes], append_images=images[1:])


def make_apple_touch(path: str) -> None:
    # apple-touch-icon: standalone white tusk, no chip (iOS adds its own mask).
    render_master(180, with_bg=False, fill=WHITE).save(path, format="PNG")


def make_og_image(path: str) -> None:
    W, H = 1200, 630
    img = Image.new("RGBA", (W, H), TEAL + (255,))
    d = ImageDraw.Draw(img)

    # Place a large standalone tusk mark (white, no chip) on the left.
    mark_px = 360
    mark = render_master(mark_px, with_bg=False, fill=WHITE)
    x = 120
    y = (H - mark_px) // 2
    img.paste(mark, (x, y), mark)

    # Wordmark "Tusk" + tagline, drawn with PIL default bitmap font scaled up.
    # Use a large monospace-ish look via repeated drawing is messy; instead we
    # rely on the SVG/HTML for typography and keep the OG card mark + name only.
    # Draw "Tusk" using a simple bitmap font scaled by nearest-neighbor.
    try:
        from PIL import ImageFont

        font = ImageFont.truetype("arial.ttf", 128)  # widely available on Windows
        sub_font = ImageFont.truetype("arial.ttf", 40)
    except Exception:
        font = ImageFont.load_default()
        sub_font = font

    text_x = x + mark_px + 60
    d.text((text_x, y + 40), "Tusk", fill=WHITE + (255,), font=font)
    d.text((text_x, y + 200), "AI task manager", fill=(220, 245, 240, 255), font=sub_font)

    img.convert("RGB").save(path, format="PNG")


def main() -> None:
    # Script lives in apps/web/scripts/; write assets into apps/web/public/.
    import os
    out = os.path.join(os.path.dirname(__file__), "..", "public")
    out = os.path.abspath(out)
    make_ico(os.path.join(out, "favicon.ico"))
    make_apple_touch(os.path.join(out, "apple-touch-icon.png"))
    make_og_image(os.path.join(out, "og-image.png"))
    print("Generated favicon.ico, apple-touch-icon.png, og-image.png in", out)


if __name__ == "__main__":
    main()
