# @pocTriage: deterministic contact sheets (look-and-check images) for the full run. No model runs here.
import os, sys
from PIL import Image, ImageDraw, ImageFont
FONT = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 14)

def grid(files, labels, out, cols=4, cw=320, quality=82):
    ch = round(cw * 9 / 16); rows = (len(files) + cols - 1) // cols
    im = Image.new("RGB", (cols * cw, rows * ch), (20, 20, 20)); d = ImageDraw.Draw(im)
    for i, (f, lab) in enumerate(zip(files, labels)):
        x, y = (i % cols) * cw, (i // cols) * ch
        im.paste(Image.open(f).convert("RGB").resize((cw - 2, ch - 2), Image.LANCZOS), (x + 1, y + 1))
        d.rectangle([x + 1, y + 1, x + 8 + 8 * len(lab), y + 18], fill=(0, 0, 0)); d.text((x + 4, y + 2), lab, fill=(255, 255, 0), font=FONT)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True); im.save(out, quality=quality); return out

if __name__ == "__main__":      # sheets.py out.jpg cols file...
    fs = sys.argv[3:]; grid(fs, [os.path.basename(f)[:12] for f in fs], sys.argv[1], int(sys.argv[2]))
