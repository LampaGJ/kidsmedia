#!/bin/bash
# @pocTriage spike: drives the iOS Simulator around the probe scripts for #45; local only
# usage: run45m.sh <tag> <outdir>
T=$1; O=$2
bash sd.sh pad "http://localhost:8099/?v=$RANDOM" 2500 m45f.js > "$O/footer-$T-ipad-portrait.json"
bash sd.sh pad "http://localhost:8099/frame.html?w=1180&h=820&src=/%3Fv%3D$RANDOM" 2500 m45f.js > "$O/footer-$T-ipad-landscape.json"
bash sd.sh phone "http://localhost:8099/?v=$RANDOM" 2500 m45f.js > "$O/footer-$T-iphone-portrait.json"
bash sd.sh phone "http://localhost:8099/frame.html?w=844&h=390&src=/%3Fv%3D$RANDOM" 2500 m45f.js > "$O/footer-$T-iphone-landscape.json"
