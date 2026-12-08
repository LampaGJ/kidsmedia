# @pocTriage  deterministic: contact sheet (frame + title caption per episode) from a selection JSON.
# usage: 04_contact_sheet.py selection.json out.jpg   selection = {"title": str, "items": [{"label": str, "file": path}]}
import json, sys
from PIL import Image, ImageDraw, ImageFont
sel = json.load(open(sys.argv[1])); items = sel["items"]; COLS = 5; CW = 300
font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 14); big = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 18)
cells = []
for it in items:
    im = Image.open(it["file"]).convert("RGB"); h = round(im.height * CW / im.width); cells.append((im.resize((CW, h)), it["label"]))
CH = max(c[0].height for c in cells) + 22
rows = (len(cells) + COLS - 1) // COLS
sheet = Image.new("RGB", (COLS * (CW + 6) + 6, 30 + rows * (CH + 6) + 6), (24, 24, 24)); d = ImageDraw.Draw(sheet)
d.text((8, 5), sel["title"], fill=(255, 255, 255), font=big)
for i, (im, lab) in enumerate(cells):
    x = 6 + (i % COLS) * (CW + 6); y = 30 + (i // COLS) * (CH + 6)
    sheet.paste(im, (x, y)); d.text((x + 2, y + im.height + 2), lab[:44], fill=(255, 255, 255), font=font)
sheet.save(sys.argv[2], quality=85)
