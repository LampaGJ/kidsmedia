#!/usr/bin/env bash
# Build a scratch tree of symlinks with library-style names for ipadify.
# One main film per title (no extras, samples, subs). Idempotent.
set -euo pipefail
L=/tmp/kidsmedia-ipadify/links2
M=/Volumes/Process/Movies
T=/Volumes/Process/TV
I="$M/IMDB Top 250 - 2024 Edition - 1080p BluRay eSubs jZQ"
mkdir -p "$L/Movies" "$L/TV Shows"

movie() { # movie "<Title (Year)>" "<source file>"
  local name="$1" src="$2" ext
  [ -f "$src" ] || { echo "MISSING: $src" >&2; exit 1; }
  ext="${src##*.}"
  mkdir -p "$L/Movies/$name"
  ln -s "$src" "$L/Movies/$name/$name.$ext"
}

movie "Zootopia 2 (2025)" "$M/Zootopia.2.2025.2160p.iT.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-BYNDR/Zootopia.2.2025.2160p.iT.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-BYNDR.mkv"
movie "Moana (2026)" "$M/Moana.2026.2160p.WEB.H265-NAISU.mkv"
movie "The Super Mario Galaxy Movie (2026)" "$M/The Super Mario Galaxy Movie 2026 1080p Multi Webrip HEVC x265-RMTeam.mkv"
movie "Minions and Monsters (2026)" "$M/Minions and Monsters (2026) (2160p UHD BluRay x265 10bit DV HDR TrueHD Atmos 7.1 r00t)/Minions and Monsters (2026) (2160p UHD BluRay x265 10bit DV HDR r00t).mkv"
movie "KPop Demon Hunters (2025)" "$M/KPop Demon Hunters 2025 2160p HDR10 WEBRip 6CH x265 HEVC-RW.mkv"
movie "Coyote vs. Acme (2026)" "$M/Coyote.vs.Acme.2026.1080p.HEVC.x265.RMTeam.mkv"
movie "Coco (2017)" "$I/072 Coco (2017)/Coco.[2017].1080p.10bit.[60FPS].Bluray.x265.Dual.Audio.[Hindi+English].DD.5.1.Esub.[-DUS-].mkv"
movie "Spirited Away (2001)" "$I/031 Spirited Away (2001)/Spirited Away (2001) 1080p BluRay x264 Multi Audio Hindi English Japanese AC3 5.1 - MeGUiL.mkv"
movie "Ratatouille (2007)" "$I/199 Ratatouille (2007)/Ratatouille.2007.1080p.BluRay.ENG.LATINO.DD5.1.H264-BEN.THE.MEN.mkv"
movie "The Incredibles (2004)" "$I/231 The Incredibles (2004)/The Incredibles (2004) (1080p BluRay x265 Silence).mkv"
movie "How to Train Your Dragon The Hidden World (2019)" "$I/201 How to Train Your Dragon; The Hidden World (2019)/How.to.Train.Your.Dragon.The.Hidden.World.2019.1080p.BluRay.x264-nikt0.mkv"
movie "The Wizard of Oz (1939)" "$I/232 The Wizard of Oz (1939)/The Wizard of Oz (1939) (1080p BluRay x265 HDR afm72).mkv"
movie "Back to the Future (1985)" "$I/030 Back to the Future (1985)/Back to the future 1985.1080p.BluRay.AV1.Opus.Multi4-dAV1nci.mkv"

# TV: Show/Season N/<original filename>
season_link() { # season_link "<Show>" "<N>" "<src file>"
  mkdir -p "$L/TV Shows/$1/Season $2"
  ln -s "$3" "$L/TV Shows/$1/Season $2/$(basename "$3")"
}

# Wile E. Coyote and Road Runner: flat pack of 50 avi -> one season
RR="$T/Wile E. Coyote And Road Runner Pack (1949-2010)"
while IFS= read -r f; do season_link "Wile E. Coyote and Road Runner" 1 "$f"; done \
  < <(find "$RR" -maxdepth 1 -type f -iname '*.avi' | sort)

# DOUG: "Season N (years)" -> "Season N"; the 1999 movie -> Season 8 slot "Movie"
DG="$T/DOUG (1991-1999) - Complete Animated TV Series, S01-S07 and Movie - 480p x264"
for n in 1 2 3 4 5 6 7; do
  d=$(find "$DG" -maxdepth 1 -type d -name "Season $n (*" | head -1)
  [ -n "$d" ] || { echo "MISSING DOUG season $n" >&2; exit 1; }
  while IFS= read -r f; do season_link "DOUG" "$n" "$f"; done < <(find "$d" -maxdepth 1 -type f -iname '*.mp4' | sort)
done
mkdir -p "$L/Movies/DOUG's 1st Movie (1999)"
ln -s "$DG/Movie (1999)/DOUG's 1st Movie (1999 - 480p Web-DL).mp4" "$L/Movies/DOUG's 1st Movie (1999)/DOUG's 1st Movie (1999).mp4"

# Dinosaurs: SEASON-N -> Season N; EXTRAS and SUBS left out
DN="$T/Dinosaurs-Not.the.Mama.Mega.Pack.1991.DVDRip.x264-tNe"
for sd in "$DN"/SEASON-*; do
  n=$(basename "$sd" | sed 's/SEASON-//')
  while IFS= read -r f; do season_link "Dinosaurs" "$n" "$f"; done < <(find "$sd" -maxdepth 1 -type f -iname '*.mp4' | sort)
done

echo "movies: $(find "$L/Movies" -type l | wc -l | tr -d ' ')  tv episodes: $(find "$L/TV Shows" -type l | wc -l | tr -d ' ')"
