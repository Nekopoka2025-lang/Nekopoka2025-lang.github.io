#!/usr/bin/env python3
"""Crop hand-drawn pieces from the full mockup, punch out the white
background, and write transparent PNG/WebP assets for the landing page.

The separate cut-out files were not available on the box, so every asset
(including 'Coming soon') is taken from the 2160×1920 composite mockup.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "_src_assets" / "f082a29ca9e9b7e8cd9f92ea47292877dc005531381be0164ed3b8978daa43cd.png"
OUT = ROOT / "landing" / "assets"

# Tight ink bounding boxes measured from the mockup, (x0, y0, x1, y1) inclusive.
# A pad is added when cropping so anti-aliased edge pixels are not clipped.
CROPS = {
    "hello": (634, 223, 1417, 390),
    "testing": (575, 532, 1415, 613),
    "coming-soon": (744, 695, 1226, 820),
    "stay-tuned": (292, 841, 1664, 1279),
    "icon-twitter": (782, 1753, 879, 1866),
    "icon-instagram": (954, 1753, 1037, 1866),
    "icon-facebook": (1131, 1753, 1195, 1866),
    "icon-telegram": (1249, 1753, 1330, 1866),
    "letter-g": (1057, 223, 1112, 390),
}

TEXT_MAX_W = 1400
ICON_MAX_W = 240
PAD = 16


def ink_to_transparent(im: Image.Image) -> Image.Image:
    """White → transparent, ink stays black, luminance becomes alpha."""
    rgba = im.convert("RGBA")
    arr = np.array(rgba)
    rgb = arr[:, :, :3].astype(np.float32)
    src_a = arr[:, :, 3].astype(np.float32) / 255.0
    lum = 0.2126 * rgb[:, :, 0] + 0.7152 * rgb[:, :, 1] + 0.0722 * rgb[:, :, 2]
    alpha = np.clip(255.0 - lum, 0, 255) * src_a
    out = np.zeros_like(arr)
    out[:, :, 0] = 0
    out[:, :, 1] = 0
    out[:, :, 2] = 0
    out[:, :, 3] = np.round(alpha).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def tight_trim(im: Image.Image) -> Image.Image:
    alpha = im.getchannel("A")
    bbox = alpha.getbbox()
    if not bbox:
        return im
    return im.crop(bbox)


def maybe_downscale(im: Image.Image, max_w: int) -> Image.Image:
    if im.width <= max_w:
        return im
    h = round(im.height * (max_w / im.width))
    return im.resize((max_w, h), Image.Resampling.LANCZOS)


def save_pair(im: Image.Image, name: str) -> Image.Image:
    png_path = OUT / f"{name}.png"
    webp_path = OUT / f"{name}.webp"
    im.save(png_path, "PNG", optimize=True)
    im.save(webp_path, "WEBP", quality=95, method=6)
    print(f"  {name}: {im.size[0]}x{im.size[1]}  {png_path.stat().st_size}B png")
    return im


def crop_region(src: Image.Image, box, pad: int = PAD) -> Image.Image:
    x0, y0, x1, y1 = box
    x0 = max(0, x0 - pad)
    y0 = max(0, y0 - pad)
    x1 = min(src.width, x1 + 1 + pad)
    y1 = min(src.height, y1 + 1 + pad)
    return src.crop((x0, y0, x1, y1))


def square_with_padding(im: Image.Image, size: int, scale: float = 0.72, bg=(0, 0, 0, 0)) -> Image.Image:
    """Fit the drawing into a square canvas, leaving comfortable padding."""
    canvas = Image.new("RGBA", (size, size), bg)
    # Scale glyph to `scale` of the canvas, preserving aspect ratio.
    target = int(size * scale)
    fitted = ImageOps.contain(im, (target, target), Image.Resampling.LANCZOS)
    x = (size - fitted.width) // 2
    y = (size - fitted.height) // 2
    canvas.alpha_composite(fitted, (x, y))
    return canvas


def make_og(images: dict[str, Image.Image]) -> Image.Image:
    W, H = 1200, 630
    canvas = Image.new("RGB", (W, H), (255, 255, 255))
    # Stack hello / testing / coming-soon / stay-tuned, centered.
    # Target widths chosen to echo the mockup proportions.
    specs = [
        ("hello", 420),
        ("testing", 440),
        ("coming-soon", 280),
        ("stay-tuned", 820),
    ]
    gaps = [0, 36, 28, 10]
    pieces = []
    total_h = 0
    for (name, width), gap in zip(specs, gaps):
        im = images[name]
        h = max(1, round(im.height * (width / im.width)))
        scaled = im.resize((width, h), Image.Resampling.LANCZOS)
        pieces.append((scaled, gap))
        total_h += gap + h
    y = (H - total_h) // 2
    for scaled, gap in pieces:
        y += gap
        x = (W - scaled.width) // 2
        canvas.paste(scaled, (x, y), scaled)
        y += scaled.height
    return canvas


def make_favicon_ico(g: Image.Image, path: Path) -> None:
    sizes = [16, 32, 48]
    frames = [square_with_padding(g, s, scale=0.82, bg=(255, 255, 255, 255)).convert("RGBA") for s in sizes]
    frames[0].save(path, format="ICO", sizes=[(s, s) for s in sizes], append_images=frames[1:])


def main() -> None:
    if not SRC.exists():
        raise SystemExit(f"missing mockup: {SRC}")
    OUT.mkdir(parents=True, exist_ok=True)

    src = Image.open(SRC)
    print(f"source {src.size} {src.mode}")

    images: dict[str, Image.Image] = {}
    for name, box in CROPS.items():
        im = tight_trim(ink_to_transparent(crop_region(src, box)))
        max_w = ICON_MAX_W if name.startswith("icon-") or name == "letter-g" else TEXT_MAX_W
        im = maybe_downscale(im, max_w)
        images[name] = im
        if name != "letter-g":
            save_pair(im, name)

    g = images["letter-g"]
    # Favicons
    fav32 = square_with_padding(g, 32, scale=0.82, bg=(255, 255, 255, 255))
    fav32.save(OUT / "favicon-32.png", "PNG", optimize=True)
    fav180 = square_with_padding(g, 180, scale=0.78, bg=(255, 255, 255, 255))
    fav180.save(OUT / "apple-touch-icon.png", "PNG", optimize=True)
    fav192 = square_with_padding(g, 192, scale=0.78, bg=(255, 255, 255, 255))
    fav192.save(OUT / "icon-192.png", "PNG", optimize=True)
    # Transparent 32px favicon too (browser tab)
    square_with_padding(g, 32, scale=0.82, bg=(0, 0, 0, 0)).save(OUT / "favicon.png", "PNG", optimize=True)
    make_favicon_ico(g, ROOT / "landing" / "favicon.ico")
    # Also put a copy of apple-touch at landing root (convention)
    fav180.save(ROOT / "landing" / "apple-touch-icon.png", "PNG", optimize=True)
    print("  favicon.ico, favicon.png, apple-touch-icon.png written")

    og = make_og(images)
    og.save(OUT / "og-image.png", "PNG", optimize=True)
    print(f"  og-image: {og.size}")

    # Preview sheet of all crops on a light gray ground so transparency is visible
    preview_dir = Path("/tmp/landing-preview")
    preview_dir.mkdir(parents=True, exist_ok=True)
    for name, im in images.items():
        bg = Image.new("RGBA", im.size, (230, 230, 230, 255))
        bg.alpha_composite(im)
        bg.save(preview_dir / f"{name}.png")
    print("preview crops in /tmp/landing-preview")


if __name__ == "__main__":
    main()
