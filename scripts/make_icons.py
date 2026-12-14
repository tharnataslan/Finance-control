"""Gera os ícones PNG do app (executar uma vez: python3 scripts/make_icons.py)."""
from PIL import Image, ImageDraw
import os

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'icons')
BG = (17, 24, 39)
ACCENT = (37, 125, 224)
GREEN = (0, 184, 148)

def draw(size, pad_ratio):
    s = size * 4
    img = Image.new('RGB', (s, s), BG)
    d = ImageDraw.Draw(img)
    pad = int(s * pad_ratio)
    inner = s - 2 * pad
    bw = inner // 5
    gap = (inner - 3 * bw) // 2
    heights = [0.45, 0.7, 1.0]
    colors = [ACCENT, ACCENT, GREEN]
    base = pad + inner
    for i, (h, c) in enumerate(zip(heights, colors)):
        x0 = pad + i * (bw + gap)
        y0 = base - int(inner * h)
        d.rounded_rectangle([x0, y0, x0 + bw, base], radius=bw // 3, fill=c)
    return img.resize((size, size), Image.LANCZOS)

os.makedirs(OUT, exist_ok=True)
draw(192, 0.24).save(os.path.join(OUT, 'icon-192.png'))
draw(512, 0.24).save(os.path.join(OUT, 'icon-512.png'))
draw(512, 0.32).save(os.path.join(OUT, 'icon-maskable-512.png'))
draw(180, 0.22).save(os.path.join(OUT, 'apple-touch-icon.png'))
