#!/usr/bin/env bash
# Run inside a disposable Xvfb display with an empty user profile.
set -euo pipefail
export HOME="$RUNNER_TEMP/figma-home" XDG_RUNTIME_DIR="$RUNNER_TEMP/figma-session"
umask 077
mkdir -p "$HOME" "$XDG_RUNTIME_DIR"
export XDG_CACHE_HOME="$HOME/.cache" ELECTRON_ENABLE_LOGGING=1
export FIGMA_USE_X11=1 FIGMA_RENDERER=software LIBGL_ALWAYS_SOFTWARE=1
case "$1" in
  xfwm4) xfwm4 --compositor=on & ;;
  kwin-x11) kwin_x11 & ;;
  openbox) openbox & ;;
esac
for ((i=0; i<30; i++)); do
  if wmctrl -m >/dev/null 2>&1; then break; fi
  sleep 1
done
wmctrl -m
xsetroot -solid '#5684a6'
app=/usr/bin/figma-desktop
if [[ $1 == xfwm4 ]]; then
  images=(dist/*.AppImage)
  app=${images[0]}
fi
"$app" >"$RUNNER_TEMP/figma-console" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
# Skip splash and tray windows. The runner has no authenticated Figma session.
find_window() {
  (wmctrl -lG 2>/dev/null || true) | awk '$5 >= 700 && $6 >= 450 && tolower($0) ~ /figma/ {if (!seen++) print $1}'
}
id=
for ((i=0; i<16; i++)); do
  id=$(find_window)
  [[ -n $id ]] && break
  kill -0 "$pid" 2>/dev/null || break
  sleep 1
done
log="$XDG_CACHE_HOME/figma-desktop-linux/launcher.log"
tail -n 45 "$log" || true
if [[ -z $id ]]; then
  wmctrl -lG || true
  xwininfo -root -tree | head -40 || true
  import -window root captures/no-main-window.png
  tail -n 65 "$RUNNER_TEMP/figma-console" "$HOME/.cache/figma-desktop-linux/launcher.log" || true
  exit 1
fi
# Mapping can precede the compositor's first paint. Check the window before
# any state or geometry requests, without launching a second instance.
for ((i=0; i<12; i++)); do
  sleep 1
  import -window root captures/startup.png
  [[ $(identify -format '%k' captures/startup.png) -gt 100 ]] && break
done
[[ $(identify -format '%k' captures/startup.png) -gt 100 ]]
capture() {
  sleep 2
  kill -0 "$pid"
  echo "$1"
  xwininfo -id "$id" | grep "Map State: IsViewable"
  xdotool getwindowgeometry "$id"
  xprop -id "$id" _NET_WM_STATE
  import -window root "captures/$1.png"
  identify -format '%k colors\n' "captures/$1.png"
}
state() { wmctrl -ir "$id" -b "$1"; sleep 1; }
place() { wmctrl -ir "$id" -e "0,$1"; sleep 1; }
state remove,maximized_vert,maximized_horz
place 200,120,1440,900
capture normal
# Best effort on the signed-out shell. Inspect the capture for a popover.
xdotool mousemove --window "$id" 1420 19 click 1
capture tab-menu-attempt
xdotool key Escape
state add,maximized_vert,maximized_horz
capture maximized
state remove,maximized_vert,maximized_horz
place 0,0,960,1200
capture half
place 960,0,960,600
capture quarter
state add,fullscreen
capture fullscreen
xprop -id "$id" _NET_WM_STATE | grep -F _NET_WM_STATE_FULLSCREEN
state remove,fullscreen
place 200,120,1440,900
capture restored
grep -E 'compositor unavailable|titlebar styling applied|window main|FATAL' "$HOME/.cache/figma-desktop-linux/launcher.log" | tail -20 || true
# A mapped but blank surface is not a successful launch.
[[ $(identify -format '%k' captures/normal.png) -gt 16 ]]
# Verify the same traffic-light colors are present before and after fullscreen
# but absent in the WM-requested fullscreen frame.
lights() {
  convert "captures/$1.png" -crop "76x38+$2+$3" -format %c histogram:info:- |
    awk '/#(FF5F57|FEBC2E|28C840)/ {n++} END {print n+0}'
}
[[ $(lights normal 200 120) == 3 ]]
[[ $(lights fullscreen 0 0) == 0 ]]
[[ $(lights restored 200 120) == 3 ]]
