#!/usr/bin/env python3
"""웹용 사본 만들기. 사진을 새로 넣었으면: python3 tools/optimize.py"""
import json, os, re, subprocess
from PIL import Image, ImageOps

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
Image.MAX_IMAGE_PIXELS = None
manifest = {}

def save(im, base, size, quality):
    im = im.copy()
    im.thumbnail(size, Image.LANCZOS)
    alpha = im.mode in ('RGBA', 'LA', 'P') and im.convert('RGBA').getextrema()[3][0] < 255
    if alpha:
        path = base + '.png'
        im.convert('RGBA').save(path, optimize=True)
    else:
        path = base + '.jpg'
        im.convert('RGB').save(path, quality=quality, optimize=True, progressive=True,
                               icc_profile=im.info.get('icc_profile'))
    return path

for name in json.load(open('projects/index.json', encoding='utf-8')):
    folder = f'projects/{name}'
    txt = open(f'{folder}/text.txt', encoding='utf-8').read()
    get = lambda k: (re.search(rf'^{k}:[ \t]*(.*)$', txt, re.M) or [None, ''])[1].split()
    thumb = ' '.join(get('thumb'))
    for f in dict.fromkeys(get('images') + ([thumb] if thumb else [])):
        src = f'{folder}/{f}'
        ext = f.rsplit('.', 1)[-1].lower()
        if f.startswith('http') or ext not in ('jpg', 'jpeg', 'png', 'gif') or not os.path.exists(src):
            continue
        out = f'web/{name}'
        os.makedirs(out, exist_ok=True)
        base = f'{out}/{f}'
        im = Image.open(src)
        entry = {}
        if ext == 'gif':
            r = subprocess.run(['swift', 'tools/gif2mp4.swift', src, base + '.mp4', '1080'],
                               capture_output=True, text=True)
            if r.stdout.strip() != 'ok':
                raise SystemExit(f'{src}: {r.stdout}{r.stderr}')
            entry['web'] = base + '.mp4'
            still = im.convert('RGB')
        else:
            still = ImageOps.exif_transpose(im)
            web = save(still, base + '.web', (2400, 1600), 85)
            if os.path.getsize(web) < os.path.getsize(src):
                entry['web'] = web
            else:
                os.remove(web)
        entry['thumb'] = save(still, base + '.thumb', (400, 160), 80)
        manifest[src] = entry
        print(src)

json.dump(manifest, open('web/manifest.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
