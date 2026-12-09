#!/bin/bash
# @pocTriage spike: drives the iOS Simulator around the probe scripts for #45; local only
# usage: shots45.sh <tag>
S="/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-09-balance-and-pull/shot.mjs"
T=$1
node "$S" "iPad Pro 11-inch (M5)" "http://localhost:8099/?v=$RANDOM" p45.js /tmp/km-work/f45-$T-ipp.png >/dev/null 2>&1
node "$S" "iPad Pro 11-inch (M5)" "http://localhost:8099/frame.html?w=1180&h=820&src=/%3Fv%3D$RANDOM" p45.js /tmp/km-work/f45-$T-ipl.png >/dev/null 2>&1
node "$S" "iPhone 17 Pro" "http://localhost:8099/?v=$RANDOM" p45.js /tmp/km-work/f45-$T-php.png >/dev/null 2>&1
node "$S" "iPhone 17 Pro" "http://localhost:8099/frame.html?w=844&h=390&src=/%3Fv%3D$RANDOM" p45.js /tmp/km-work/f45-$T-phl.png >/dev/null 2>&1
