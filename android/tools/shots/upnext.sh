#!/usr/bin/env bash
# A quick check of Up next on the full-screen player (about 10 minutes with the build): plays
# every star (more than the 50 songs the player lists ahead), scrolls to Up next, taps a song
# lower down, then another, and records where each tapped song sits on screen before and
# after. The list must not move: results and pictures go to out/shots (upnext.txt).
set -u
cd "$(dirname "$0")/../.."
OUT=out/shots
mkdir -p "$OUT"
R="$OUT/upnext.txt"
: > "$R"
PKG=com.aldarbs.lodestar
cmd() { adb shell am start -n "$PKG/.MainActivity" --es shot "'$1'" >/dev/null; sleep "${2:-2}"; }
shot() { adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1; adb exec-out screencap -p > "$OUT/$1.png"; }
# The newest line the app logged about Up next's rows: "now=<id> next<id>|<offset>|<height> ..."
rows() { adb logcat -d -s LodestarUpNext:D | grep "now=" | tail -1 | sed 's/.*LodestarUpNext: //'; }

adb install -r -g app/build/outputs/apk/debug/app-debug.apk >/dev/null
adb shell am start -n "$PKG/.MainActivity" >/dev/null
sleep 6
cmd signin 7
cmd vis:off 1
cmd play:stars 4
cmd player:open 3
# Scroll down to Up next: start on its first row, below the artwork's own swipe gestures.
adb shell input swipe 540 2250 540 900 900
sleep 2
adb shell input swipe 540 2000 540 1200 900
sleep 3
shot up-next-1-before
echo "rows logged: $(adb logcat -d -s LodestarUpNext:D | grep -c 'now=')" >> "$R"

for round in 1 2; do
  before="$(rows)"
  echo "round $round before: $before" >> "$R"
  # Round 1: a row near the bottom of the screen. Round 2: back up to a dimmed one near the top.
  if [ "$round" = 1 ]; then pick="$(echo "$before" | tr ' ' '\n' | grep '^next' | tail -3 | head -1)"
  else pick="$(echo "$before" | tr ' ' '\n' | grep '^next' | head -5 | tail -1)"; fi
  key="${pick%%|*}"; rest="${pick#*|}"; offset="${rest%%|*}"; height="${rest#*|}"
  # Row offsets start below the list's top padding (the status bar).
  pad="$(echo "$before" | sed 's/.* pad=\([0-9]*\).*/\1/')"
  y=$(( offset + height / 2 + pad ))
  echo "round $round tap: $key at offset $offset (y $y)" >> "$R"
  adb shell input tap 540 "$y"
  sleep 4
  after="$(rows)"
  echo "round $round after: $after" >> "$R"
  moved="$(echo "$after" | tr ' ' '\n' | grep "^$key|" | head -1)"
  now="$(echo "$after" | sed 's/^now=\([^ ]*\).*/\1/')"
  echo "round $round all offsets same: $([ "$(echo "$before" | cut -d' ' -f3-)" = "$(echo "$after" | cut -d' ' -f3-)" ] && echo yes || echo NO)" >> "$R"
  echo "round $round result: tapped ${key#next} now playing $now; offset before $offset, after ${moved:+$(echo "$moved" | cut -d'|' -f2)}" >> "$R"
  shot "up-next-$((round + 1))-after-tap-$round"
done
cat "$R"
