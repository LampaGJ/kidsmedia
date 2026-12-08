#!/usr/bin/env bash
# Scratch symlink trees with library-style names for ipadify:
#   links3  -> normal staging: Singin' in the Rain, It's a Wonderful Life (B&W), Star Trek TAS, Star Trek Prodigy
#   links4  -> overflow staging on /Volumes/Process: Star Trek The Next Generation (82 GB)
# Foreign-language classics (Children of Heaven, Like Stars on Earth) are handled by foreign-classics.sh (subtitles).
# Run once on fresh trees (ln -s fails if a link exists).
set -euo pipefail
L3=/tmp/kidsmedia-ipadify/links3
L4=/tmp/kidsmedia-ipadify/links4
I="/Volumes/Process/Movies/IMDB Top 250 - 2024 Edition - 1080p BluRay eSubs jZQ"
ST="/Volumes/Hypnotoad/Media to Process/TV Shows/Star Trek - The Complete 15 TV Series Collection 720p (1966-Present).x264.djd"
mkdir -p "$L3/Movies" "$L3/TV Shows" "$L4/TV Shows"

movie() { # movie "<Title (Year)>" "<source file>"
  local name="$1" src="$2" ext
  [ -f "$src" ] || { echo "MISSING: $src" >&2; exit 1; }
  ext="${src##*.}"
  mkdir -p "$L3/Movies/$name"
  ln -s "$src" "$L3/Movies/$name/$name.$ext"
}
movie "Singin' in the Rain (1952)" "$I/088 Singin' in the Rain (1952)/Singin.in.the.Rain.1952.1080p.BluRay.x264-nikt0.mkv"
movie "It's a Wonderful Life (1946)" "$I/021 It's a Wonderful Life (1946)/Its.a.Wonderful.Life.1946 Black & White.1080p.BluRay.x265-RARBG.mp4"

show() { # show "<link root>" "<Show dir name>" "<display prefix in source file names>" "<source dir>" "<season dir glob pattern>"
  local root="$1" showdir="$2" prefix="$3" srcdir="$4" sd s num f base ep title
  [ -d "$srcdir" ] || { echo "MISSING: $srcdir" >&2; exit 1; }
  for sd in "$srcdir"/*/; do
    s=$(basename "$sd"); num=$(printf '%s' "$s" | sed -nE 's/.*Season ([0-9]+).*/\1/p')
    [ -n "$num" ] || continue
    mkdir -p "$root/TV Shows/$showdir/Season $num"
    for f in "$sd"*.mkv "$sd"*.mp4 "$sd"*.avi; do
      [ -f "$f" ] || continue
      base=$(basename "$f")
      case "$base" in ._*) continue;; esac
      # "<prefix> S01E01 - Title.ext" -> "<prefix> - S01E01 - Title.ext"
      newbase=$(printf '%s' "$base" | sed -E "s/^$prefix (S[0-9]{2}E[0-9]{2}(-E[0-9]{2})?)/$prefix - \1/")
      ln -s "$f" "$root/TV Shows/$showdir/Season $num/$newbase"
    done
  done
}
show "$L3" "Star Trek_ The Animated Series" "Star Trek The Animated Series" "$ST/1973-1974. The Animated Series"
show "$L3" "Star Trek_ Prodigy" "Star Trek Prodigy" "$ST/2021-Present. Star Trek Prodigy"
show "$L4" "Star Trek_ The Next Generation" "Star Trek The Next Generation" "$ST/1987-1994. Star Trek The Next Generation"

for r in "$L3" "$L4"; do echo "$r: $(find "$r" -type l | wc -l | tr -d ' ') links"; done
find "$L3/TV Shows" -type l | sort | head -3 | sed 's|.*/TV Shows/||'
find "$L4/TV Shows" -type l | sort | sed -n 1p | sed 's|.*/TV Shows/||'
