#!/usr/bin/env python3 -I
"""Builds events.json from the pick table below.

Resolves each stem to one file in the library manifest, hashes the source, and sets the trim
start from the measured onset (first 10 ms frame within 30 dB of the peak, minus 15 ms).
Deterministic: same library and same table give the same events.json.
"""
import hashlib, json, os, re, subprocess, array, math, sys

LIB = "/Volumes/Process/Sound Effects/"
HERE = os.path.dirname(os.path.abspath(__file__))
SVC = "Sony/Vintage Cartoon/"
manifest = json.load(open(LIB + "hashtag_tags_manifest.json"))
paths = [f["new_rel"] for f in manifest["files"]]

def resolve(stem):
    """stem is 'Folder/Name' with Name up to (excluding) the first tag separator."""
    rx = re.compile("^" + re.escape(stem) + "#(?!#)")
    hits = [p for p in paths if rx.match(p)]
    if len(hits) != 1:
        sys.exit("stem %r matched %d files" % (stem, len(hits)))
    return hits[0]

def onset(path):
    b = subprocess.run(["ffmpeg", "-v", "error", "-i", LIB + path, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
                       capture_output=True).stdout
    a = array.array("h"); a.frombytes(b)
    w = 160; env = []
    for i in range(0, min(len(a), 3 * 16000) - w, w):
        s = a[i:i + w]
        env.append(20 * math.log10(math.sqrt(sum(x * x for x in s) / w) / 32768 + 1e-9))
    pk = max(env)
    on = next(i for i, e in enumerate(env) if e > pk - 30)
    return max(0.0, round(on * 0.01 - 0.015, 3))

def sha(path):
    h = hashlib.sha256()
    with open(LIB + path, "rb") as f:
        for c in iter(lambda: f.read(1 << 20), b""):
            h.update(c)
    return h.hexdigest()

def clip(stem, dur, reason, reverse=False):
    p = resolve(stem)
    return dict(src=p, sha256=sha(p), start=onset(p), dur=dur, reverse=reverse, reason=reason)

VC = SVC + "Musical Elements/"
HT = SVC + "Hits & Tones/"
DP = SVC + "Drums & Percussion/"
SE = "Sound Effects/"

EVENTS = [
 ("tap-poster", "Tap on a poster",
  clip(VC+"Xylophone Single Note E", .42, "Bright single xylophone note: a marimba-like blip that reads as a friendly tap."),
  [clip(DP+"Temple Block Hit 06", .30, "Soft wooden tok, quieter and less melodic."),
   clip(VC+"Xylophone Single Note D", .40, "Same xylophone voice one step lower, for a calmer tap.")]),
 ("long-press-start", "Long press begins (the hold)",
  clip(VC+"Slide Whistle Short 01", .45, "Short rising slide whistle: a wind-up that says something is about to happen."),
  [clip(VC+"Violin Pluck Pitch Rise 05", .38, "Plucked string with a rising bend."),
   clip(VC+"Guitar Plink Slide 05", .50, "Plinky rising slide, more toy-like.")]),
 ("long-press-menu-open", "Long-press menu opens",
  clip(HT+"Boing Box 05", .62, "Springy boing with a wobble: the menu pops out on a spring."),
  [clip(HT+"Boing Box Short Hit 07", .70, "Boing that starts high and settles low."),
   clip(HT+"Wet Squoosh Pop 09", .60, "Rubbery squish and pop.")]),
 ("menu-choose", "Menu choice made",
  clip(DP+"Cowbell High Damp 01", .30, "Damped high cowbell: a cheerful, short 'ding' that confirms a choice."),
  [clip(VC+"Pizzicato One Shot", .22, "Single plucked string, light and quick."),
   clip(VC+"Xylophone Chord C 01", .45, "Small xylophone chord, a little more celebratory.")]),
 ("favorite-on", "Favorite switched on",
  clip(VC+"Xylophone Flam C 01", .50, "Two-note xylophone flam that steps up: a happy 'ta-ding'."),
  [clip(VC+"Violin Pluck Pitch Rise 05", .38, "Rising plucked string."),
   clip(VC+"Xylophone Chord C 01", .45, "Xylophone chord, bright and brief.")]),
 ("favorite-off", "Favorite switched off",
  clip(VC+"Xylophone Flam F#", .50, "Xylophone flam that falls away: the mirror image of favorite-on, gentle not sad."),
  [clip(VC+"Slide Whistle Short 03", .42, "Slide whistle played backwards so it falls.", reverse=True),
   clip(DP+"Cowbell Mid 1 Damp 01", .30, "Lower damped cowbell, a soft 'tonk'.")]),
 ("sort-change", "Sort order changed",
  clip(VC+"Guitar Plink Slide 05", .50, "Rising plink-slide: items shuffle into a new order."),
  [clip(VC+"Violin Pluck Slide 01", .55, "Plucked string with a pitch slide."),
   clip(VC+"Wind Whistle Zip 02", .42, "Quick whistle zip.")]),
 ("search-open", "Search opens",
  clip(VC+"Slide Whistle Short 04", .50, "Rising slide whistle, a question-mark lift for a field that wants words."),
  [clip(VC+"Violin Short Pitch Slide 01", .30, "Tiny violin slide, very short."),
   clip(VC+"Wind Whistle Zip 02", .42, "Quick whistle zip.")]),
 ("search-close", "Search closes",
  clip(VC+"Slide Whistle Short 02", .43, "Slide whistle played backwards so it falls: the field tucks away.", reverse=True),
  [clip(VC+"Wind Whistle Swoosh 02", .70, "Falling whistle swoosh."),
   clip(HT+"Gloop Hit 03", .35, "Quick downward gloop.")]),
 ("search-key", "A key typed in search",
  clip(VC+"Pizzicato One Shot", .12, "A very short plucked tick that stays pleasant when typed fast."),
  [clip(SE+"button-3", .14, "Real tiny button click, the plainest option."),
   clip(DP+"Temple Block Hit 06", .15, "Short wooden tok.")]),
 ("footer-toggle", "Footer toggle (TV Shows or Movies)",
  clip(DP+"Temple Block Hit 04", .25, "Crisp wooden tok: a physical switch flipping."),
  [clip(HT+"Gloop Hit 06", .30, "Small gloop, more playful."),
   clip(DP+"Temple Block Hit 05", .30, "Wooden tok with a touch more ring.")]),
 ("page-forward", "Page transition forward",
  clip(VC+"Wind Whistle Zip 06", .45, "Whistle zip rising from low to high: moving ahead."),
  [clip(VC+"Wind Whistle Zip 03", .45, "Zip with a longer climb."),
   clip(VC+"Wind Whistle Zip 07", .42, "Zip with a quick peak.")]),
 ("page-back", "Page transition back",
  clip(VC+"Wind Whistle Swoosh 02", .70, "Whistle swoosh falling from high to low: moving back."),
  [clip(VC+"Wind Whistle Zip 06", .31, "Rising zip played backwards so it falls.", reverse=True),
   clip(HT+"Gloop Hit 07", .35, "Downward gloop.")]),
 ("item-opened", "Show or movie opened",
  clip(HT+"Boing Box 09", .55, "Boing that leaps up and lands: the poster hops open."),
  [clip(HT+"Boing Box 08", .85, "Longer rising boing."),
   clip(HT+"Saw Ploink", .50, "Plucky 'ploink'.")]),
 ("play-pressed", "Play pressed",
  clip(HT+"Zoink 02", .50, "Cartoon 'zoink': a quick lift-off for the start of playback."),
  [clip(HT+"Zoink 01", .75, "Longer zoink with more tail."),
   clip(HT+"Boing Box Short Hit 01", .55, "Bright boing hit.")]),
 ("fullscreen-enter", "Fullscreen enter",
  clip(VC+"Wind Whistle Zip 09", .60, "High rising zip: the picture grows to fill the screen."),
  [clip(VC+"Wind Whistle Zip 08", .62, "Rising zip with a longer swell."),
   clip(VC+"Slide Whistle Up Down 01", 1.0, "Slide whistle up then down, the playful longer option.")]),
 ("error", "Error or nothing found",
  clip(HT+"Boing Box Short Hit 03", .70, "Soft falling boing, an 'aw shucks' that is funny not scary."),
  [clip(HT+"Gloop Hit 07", .35, "Quick downward gloop."),
   clip(VC+"Guitar Slide Down 02", .90, "Sliding guitar glide down, slower and sadder-silly.")]),
 ("recents-tap", "Soft tap on a recents tile",
  clip(HT+"Soft Chime", .70, "Soft low chime: gentler than the poster tap so a row of small tiles is not shouty."),
  [clip(DP+"Temple Block Hit 01", .30, "Soft wooden tok."),
   clip(DP+"Cowbell Mid 1 Damp 01", .30, "Damped mid cowbell.")]),
]

out = []
for ev, label, ch, alts in EVENTS:
    out.append(dict(event=ev, label=label, file="%s.m4a" % ev, choice=ch,
                    alternates=[dict(file="alt/%s-%d.m4a" % (ev, i + 1), **a) for i, a in enumerate(alts)]))
json.dump(dict(spec="kidsmedia ui sfx v1", library=LIB, events=out), open(HERE + "/events.json", "w"), indent=1, ensure_ascii=False)
print("events:", len(out), "alternates:", sum(len(e["alternates"]) for e in out))
