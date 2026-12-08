#!/usr/bin/env bash
# Builds tiny real videos with ffmpeg and runs the real tools/build-site.py on them, so the Shortcut can be
# tested against a library.json of the real schema.
# usage: make-real-fixture.sh <work-dir>      (writes <work-dir>/library and <work-dir>/site/data/library.json)
set -euo pipefail
R="${1:?work dir}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILD="$HERE/../../tools/build-site.py"
LIB="$R/library"
mkdir -p "$R/site/data" "$R/work"

mk() { # relative path, seconds
  local f="$LIB/$1"
  mkdir -p "$(dirname "$f")"
  [ -f "$f" ] || ffmpeg -v error -y -f lavfi -i "color=c=black:s=64x64:r=1:d=$2" \
    -c:v libx264 -preset ultrafast -crf 45 -g 120 -pix_fmt yuv420p "$f"
}

mk "Movies/A Bug's Life, Remastered/A Bug's Life, Remastered.mp4" 2700
mk "Movies/The Lion King (2019)/The Lion King (2019).mp4" 7080
mk "Movies/Mr. Peabody & Sherman/Mr. Peabody & Sherman (1080p HD).mp4" 5520
mk "Movies/Mr. Peabody & Sherman/Mr. Peabody & Sherman (720p).mp4" 5520
mk "Movies/Ben & Holly's Little Kingdom (2009)/Ben & Holly's Little Kingdom (2009).mp4" 1500
mk "Movies/Where's Wally?/Where's Wally?.mp4" 1800
mk "TV Shows/Bluey/Season 1/Bluey - S01E01 - Magic Xylophone.mp4" 480
mk "TV Shows/Bluey/Season 1/Bluey - S01E02-E03 - Hospital and Friends.mp4" 840
mk "TV Shows/Bluey/Season 1/Bluey - S01E10 - Keepy Uppy.mp4" 420
mk "TV Shows/Bluey/Season 2/Bluey - S02E01 - Dance Mode.mp4" 420
mk "TV Shows/Bluey/Season 2/Bluey - S02E09-E10 - Nine and Ten.mp4" 900
mk "TV Shows/Bluey/Season 2/Bluey - S02E12 - Bob Bilby, the Sequel.mp4" 480
mk "TV Shows/Teen Titans/Season 1/Teen Titans - S01E01 - Sisters.mp4" 1320
mk "TV Shows/Teen Titans/Season 0/Teen Titans - S00E01 - Origins Special.mp4" 2640
mk "TV Shows/Teen Titans/Extras/Behind the Scenes.mp4" 720
mk "TV Shows/Teen Titans/Extras/05 Bonus Reel #5.mp4" 600

# run from the work dir so the build's progress files stay out of the repo
cd "$R/work"
python3 -I "$BUILD" "$LIB" --out "$R/site/data" --workers 4
echo "library.json: $R/site/data/library.json"
