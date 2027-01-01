"""生成 OpenSong 应用图标（build/icon.ico 与 build/icon.png）。"""
import math
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'build')
os.makedirs(OUT, exist_ok=True)

S = 512
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# 深曜石圆角底板 + 琥珀细边框
d.rounded_rectangle((16, 16, S - 16, S - 16), radius=96, fill=(16, 18, 21, 255),
                    outline=(233, 161, 63, 255), width=10)
d.rounded_rectangle((40, 40, S - 40, S - 40), radius=76, outline=(54, 58, 66, 255), width=4)

AMBER = (233, 161, 63, 255)
SOFT = (246, 230, 204, 255)

# 纸面书写基线（三条横向单线笔画，末端上挑）
for i, y in enumerate((320, 366, 412)):
    pts = []
    for t in range(0, 101):
        x = 92 + t * 3.28
        yy = y - 12 * math.sin(t / 100 * math.pi * (1.2 + i * 0.25)) - (18 if t > 86 else 0) * ((t - 86) / 14)
        pts.append((x, yy))
    d.line(pts, fill=AMBER if i == 0 else (176, 146, 105, 255), width=14 if i == 0 else 9, joint='curve')

# 笔尖：斜向笔杆 + 菱形笔锋
d.line([(336, 92), (242, 252)], fill=SOFT, width=20)
d.line([(336, 92), (242, 252)], fill=AMBER, width=8)
nib = [(242, 252), (218, 300), (266, 276)]
d.polygon(nib, fill=AMBER)
d.ellipse((226, 284, 240, 298), fill=SOFT)

img.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon.png'))
sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
img.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, 'icon.ico'), sizes=sizes)
print('icon.png', os.path.getsize(os.path.join(OUT, 'icon.png')),
      'icon.ico', os.path.getsize(os.path.join(OUT, 'icon.ico')))
