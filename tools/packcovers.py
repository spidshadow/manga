#!/usr/bin/env python3
"""Gom bìa thành vài file JSON (cho bản app trong Claude, nơi chỉ cho tối đa 512 file).
Dùng: python3 tools/packcovers.py <thư_mục_ra>  -> <ra>/covers/packs/index.json + p0.json, p1.json...
Trang tự dùng gói khi covers/<tên>.jpg không có."""
import sys, os, io, json, base64
from PIL import Image
SRC = 'covers'; PER = 25; W = 300
out = os.path.join(sys.argv[1], 'covers', 'packs'); os.makedirs(out, exist_ok=True)
names = sorted(f[:-4] for f in os.listdir(SRC) if f.endswith('.jpg'))
idx = {}; packs = {}
for i, n in enumerate(names):
    try:
        im = Image.open(os.path.join(SRC, n + '.jpg')); im = im.convert('RGB')
        if im.width > W: im = im.resize((W, round(im.height * W / im.width)), Image.LANCZOS)
        b = io.BytesIO(); im.save(b, 'JPEG', quality=72, optimize=True, progressive=True)
    except Exception as e:
        print('skip', n, e); continue
    p = len(idx) // PER; idx[n] = p
    packs.setdefault(p, {})[n] = base64.b64encode(b.getvalue()).decode()
for p, d in packs.items():
    json.dump(d, open(os.path.join(out, f'p{p}.json'), 'w'), separators=(',', ':'))
json.dump(idx, open(os.path.join(out, 'index.json'), 'w'), separators=(',', ':'))
print(len(idx), 'bìa,', len(packs), 'gói')
