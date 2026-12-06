#!/usr/bin/env python3
"""Generate public/ icons from branding/ (requires Pillow). Run from the project root."""
import shutil
from PIL import Image

LOGO = 'branding/taaheel-logo.png'
SHARE = 'branding/whatsapp-share.png'

im = Image.open(LOGO).convert('RGBA')
shutil.copyfile(LOGO, 'public/logo.png')
shutil.copyfile(SHARE, 'public/whatsapp-share.png')
for size, name in [(512, 'pwa-512x512.png'), (192, 'pwa-192x192.png'), (180, 'apple-touch-icon.png'),
                   (32, 'favicon-32x32.png'), (16, 'favicon-16x16.png')]:
    im.resize((size, size), Image.Resampling.LANCZOS).save(f'public/{name}', format='PNG')
im.resize((32, 32), Image.Resampling.LANCZOS).save('public/favicon.ico', format='ICO')
print('Icons generated from', LOGO)
