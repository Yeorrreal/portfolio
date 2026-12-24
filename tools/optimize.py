#!/usr/bin/env python3
"""웹용 사본 만들기. 새로 넣은 사진만 처리한다 (GitHub에 올리면 자동 실행).
같은 이름으로 사진을 바꿨으면 전부 다시: python3 tools/optimize.py --all"""
import json, os, re, shutil, subprocess, sys
from PIL import Image, ImageOps

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
Image.MAX_IMAGE_PIXELS = None
manifest, old = {}, {}
if '--all' not in sys.argv and os.path.exists('web/manifest.json'):
    old = json.load(open('web/manifest.json', encoding='utf-8'))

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

def gif2mp4(src, out):
    if shutil.which('ffmpeg'):  # GitHub
        k = r'min(1\,1080/ih)'
        cmd = ['ffmpeg', '-y', '-v', 'error', '-i', src, '-an', '-c:v', 'libx264', '-crf', '20',
               '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
               '-vf', f'scale=trunc(iw*{k}/2)*2:trunc(ih*{k}/2)*2', out]
    else:  # 맥
        cmd = ['swift', 'tools/gif2mp4.swift', src, out, '1080']
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode or not os.path.exists(out):
        raise RuntimeError(r.stdout + r.stderr)

def convert(src, base, ext):
    im = Image.open(src)
    entry = {}
    if ext == 'gif':
        gif2mp4(src, base + '.mp4')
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
    return entry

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
        if src in old and all(os.path.exists(v) for v in old[src].values()):
            manifest[src] = old[src]
            continue
        os.makedirs(f'web/{name}', exist_ok=True)
        try:
            manifest[src] = convert(src, f'web/{name}/{f}', ext)
            print(src)
        except (OSError, RuntimeError) as e:
            print(f'::warning::{src}: {e}')  # 사이트는 원본을 그대로 쓴다

json.dump(manifest, open('web/manifest.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
