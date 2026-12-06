"""Generate PWA icons for the Miaoli Lantern site ops app.

Usage: python tools/make_pwa_icons.py
Requires Pillow (pip install Pillow). The generated PNGs are committed so the
website itself has no build step.
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"

BG_TOP = (16, 24, 39, 255)      # #101827
BG_BOTTOM = (9, 14, 23, 255)    # #090e17
ACCENT = (56, 189, 248, 255)    # #38bdf8
GLOW = (56, 189, 248, 110)
SS = 4  # supersampling factor


def gradient(size):
    img = Image.new("RGBA", (size, size), BG_BOTTOM)
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        color = tuple(int(BG_TOP[i] * (1 - t) + BG_BOTTOM[i] * t) for i in range(3)) + (255,)
        draw.line([(0, y), (size, y)], fill=color)
    return img


def draw_symbol(draw, size, color, width, scale=1.0):
    cx = size / 2
    cy = size / 2
    s = size * scale

    def p(x, y):
        return (cx + (x - 0.5) * s, cy + (y - 0.5) * s)

    # Head / antenna tip
    r = 0.072 * s
    head = p(0.5, 0.305)
    draw.ellipse(
        [head[0] - r, head[1] - r, head[0] + r, head[1] + r],
        outline=color,
        width=width,
    )

    # Mast
    top = p(0.5, 0.385)
    bottom = p(0.5, 0.575)
    draw.line([top, bottom], fill=color, width=width)

    # Signal arcs (upper half-circles)
    for radius, y in ((0.105, 0.585), (0.170, 0.605)):
        rr = radius * s
        center = p(0.5, y)
        draw.arc(
            [center[0] - rr, center[1] - rr, center[0] + rr, center[1] + rr],
            start=202,
            end=338,
            fill=color,
            width=width,
        )


def make_icon(size, maskable=False):
    big = size * SS
    img = gradient(big)

    # Maskable icons must stay inside the central 80% safe circle; the normal
    # icon can fill more of the tile. Small favicon sizes get bolder strokes.
    if maskable:
        scale = 1.5
    elif size <= 48:
        scale = 2.0
    else:
        scale = 1.8

    width_factor = 0.065 if size <= 48 else 0.030
    width = max(2, int(big * width_factor))

    # Soft glow behind the symbol
    glow = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    draw_symbol(gd, big, GLOW, int(width * 0.85), scale=scale * 0.94)
    glow = glow.filter(ImageFilter.GaussianBlur(big * 0.030))
    img.alpha_composite(glow)

    # Main symbol
    draw_symbol(ImageDraw.Draw(img), big, ACCENT, width, scale=scale)

    return img.resize((size, size), Image.LANCZOS)


def main():
    OUT.mkdir(exist_ok=True)
    targets = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("maskable-192.png", 192, True),
        ("maskable-512.png", 512, True),
        ("apple-touch-icon.png", 180, False),
        ("favicon-32.png", 32, False),
    ]
    for name, size, maskable in targets:
        icon = make_icon(size, maskable)
        path = OUT / name
        icon.save(path, "PNG", optimize=True)
        print("wrote", path.relative_to(ROOT), icon.size)


if __name__ == "__main__":
    main()
