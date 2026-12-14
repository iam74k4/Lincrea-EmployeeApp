# 撮った画像（capture.js の置き場）を 256 色にして、docs/screens/images/ に置く（1 枚 200KB ほどが 60KB ほどになる。字は読める）。
# 使い方: python3 scripts/screenshots/shrink.py <撮った画像のフォルダ>
# Pillow が要る（pip install pillow）。
import os
import sys

from PIL import Image

src = sys.argv[1]
dst = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'docs', 'screens', 'images')
os.makedirs(dst, exist_ok=True)
for name in sorted(os.listdir(src)):
    if not name.endswith('.png'):
        continue
    image = Image.open(os.path.join(src, name)).convert('RGB')
    image.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(os.path.join(dst, name), optimize=True)
    print('置いた', name)
