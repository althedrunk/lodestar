#!/usr/bin/env bash
# Drives the debug app on an emulator through every screen and saves a screenshot of each
# into android/out/shots. Runs in GitHub Actions (android-shots.yml) against server.py, which
# the emulator reaches at 10.0.2.2.
set -u
cd "$(dirname "$0")/../.."
OUT=out/shots
mkdir -p "$OUT"
LOG="$OUT/steps.txt"
: > "$LOG"
PKG=com.aldarbs.lodestar

note() { echo "$*" | tee -a "$LOG"; }

# The slow CI emulator sometimes shows "System UI isn't responding": close it before each picture.
shot() {
  sleep "${2:-1.5}"
  adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1
  sleep 0.3
  adb exec-out screencap -p > "$OUT/$1.png"
  note "Saved $1"
}
held_shot() {
  sleep 0.3
  adb exec-out screencap -p > "$OUT/$1.png"
  note "Saved $1 with the finger still down"
}
swipe_up() { adb shell input swipe 540 1900 540 700 350; sleep 1; }
tab_right() { adb shell input swipe 240 1150 900 1150 500; sleep 1; }
tab_left() { adb shell input swipe 900 1150 180 1150 500; sleep 1; }
start_slow_swipe() {
  adb shell input swipe "$1" "$2" "$3" "$4" 1800 >/dev/null &
  TOUCH_PID=$!
  sleep 0.8
}
finish_slow_swipe() { wait "$TOUCH_PID"; sleep 1; }
record_tab_swipe() {
  adb shell input motionevent DOWN 900 1150
  for x in 820 740 660 580 500; do
    adb shell input motionevent MOVE "$x" 1150
    sleep 0.12
  done
  held_shot 03b-dragging-to-search
  for x in 420 340 260 180; do
    adb shell input motionevent MOVE "$x" 1150
    sleep 0.12
  done
  adb shell input motionevent UP 180 1150
  sleep 3
}
back() { adb shell input keyevent KEYCODE_BACK; sleep 1; }
type_text() { adb shell input text "$(echo "$1" | sed 's/ /%s/g')"; }

# Steers the debug app (MainActivity.steer, then Graph.shot): signin, tab:<route>, album:<id>,
# artist:<id>, search:<words>, play:<album id>, player:open|close, look:day|night,
# save:<album id>, hold:<album id> (a song's sheet), sheet:close, library:<tab>, mobile:on|off,
# vis:aurora|spectrum|halo|off, auto (browse like Android Auto; results in auto.txt).
cmd() { adb shell am start -n "$PKG/.MainActivity" --es shot "'$1'" >/dev/null; note "Sent $1"; }

adb install -r -g app/build/outputs/apk/debug/app-debug.apk >/dev/null
adb shell am start -n "$PKG/.MainActivity" >/dev/null
shot 01-sign-in 6

cmd signin
shot 02-home 7
swipe_up
shot 03-home-lower 2

# The page must move with a leftward finger drag, then settle on the next tab.
cmd tab:home
sleep 1
record_tab_swipe
shot 03c-swipe-search 2
cmd tab:search
sleep 1
tab_left
shot 03d-swipe-discover 2
cmd tab:discover
sleep 1
tab_right
shot 03e-swipe-back-search 2

cmd tab:search
sleep 1
cmd "search:daft punk"
shot 04-search 5

cmd tab:discover
shot 05-discover 7
swipe_up
shot 06-discover-lower 3

cmd tab:library
shot 07-library 4

cmd album:dz:6575789
shot 08-album 5
swipe_up
shot 09-album-lower 2

cmd artist:dz:27
shot 10-artist 5

cmd play:dz:6575789
shot 11-playing 4
cmd player:open
shot 12-now-playing 3
start_slow_swipe 920 760 160 760
held_shot 12b-player-dragging-left
finish_slow_swipe
shot 12c-player-next 2
start_slow_swipe 540 620 540 1450
held_shot 12d-player-dragging-down
finish_slow_swipe
shot 12e-player-closed 2

cmd tab:settings
shot 13-settings 3
swipe_up
shot 14-settings-lower 2
swipe_up
shot 14b-settings-update 2

# The day theme.
cmd look:day
cmd tab:home
shot 15-day-home 4
cmd album:dz:6237061
shot 16-day-album 5
cmd player:open
shot 17-day-now-playing 3
cmd player:close
cmd look:night

# Downloads: save an album and watch it arrive.
cmd tab:home
cmd save:dz:6575789
sleep 2
cmd album:dz:6575789
shot 18-album-download-started 3
shot 19-album-downloading 4
sleep 25
cmd album:dz:6575789
shot 20-album-downloaded 3
cmd hold:dz:6575789
sleep 2
held_shot 21-song-sheet
cmd sheet:close
cmd tab:library
sleep 1
cmd library:saved
shot 22-library-downloaded 3
cmd tab:settings
shot 23-settings-downloads 3

# No connection: the app opens on what's downloaded and plays it from the phone.
adb shell cmd connectivity airplane-mode enable
sleep 3
adb shell am force-stop "$PKG"
adb shell am start -n "$PKG/.MainActivity" >/dev/null
sleep 8
shot 24-offline-home 2
cmd tab:library
shot 24b-offline-library 4
cmd album:dz:6575789
shot 25-offline-album 4
cmd play:dz:6575789
sleep 4
cmd player:open
shot 26-offline-playing 4
cmd player:close
adb shell cmd connectivity airplane-mode disable
sleep 5

# Android Auto: browse the library as the car does, press a song, ask by voice.
adb logcat -c
cmd auto
sleep 16
adb logcat -d -s LodestarAuto:I > "$OUT/auto.txt"
note "Android Auto check wrote $(grep -c LodestarAuto "$OUT/auto.txt") lines"
shot 27-after-auto-check 1

# The other visualisers, then off.
cmd player:open
cmd vis:spectrum
shot 28-vis-spectrum 3
cmd vis:halo
shot 29-vis-halo 3
cmd vis:off
shot 30-vis-off 3
cmd vis:aurora
cmd player:close
cmd tab:settings
sleep 1
swipe_up
shot 31-settings-visualiser 2

# Page change timing: a short screen recording of switching tabs.
adb shell screenrecord --time-limit 4 /sdcard/tabs.mp4 &
REC=$!
sleep 0.5
cmd tab:home; sleep 0.8; cmd tab:library; sleep 0.8; cmd album:dz:6237061
wait $REC
adb pull /sdcard/tabs.mp4 "$OUT/tabs.mp4" >/dev/null 2>&1 || true
note "Done"
