#!/usr/bin/env bash
# usage: chain-pete.sh <pid-to-wait-for>
# Waits (deadline 8 h) for the movie-picks rsync to exit, then copies Pete & Pete into staging.
PID="$1"
while kill -0 "$PID" 2>/dev/null && [ "$SECONDS" -lt 28800 ]; do sleep 30; done
rsync -rt --no-perms --no-owner --no-group --exclude='._*' --exclude='.DS_Store' \
  "/Volumes/Media/TV Shows/The Adventures of Pete & Pete/" \
  "/Volumes/Media/KidsMedia/Videos/TV Shows/The Adventures of Pete & Pete/" && echo PETE-DONE
