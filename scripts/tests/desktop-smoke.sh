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
sleep 3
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
id=
for ((i=0; i<60; i++)); do
  id=$( (wmctrl -lxG 2>/dev/null || true) | awk '$5 >= 700 && $6 >= 450 && tolower($0) ~ /figma/ {print $1; exit}')
  [[ -n $id ]] && break
  kill -0 "$pid" 2>/dev/null || break
  sleep 1
done
if [[ -z $id ]]; then
  wmctrl -lxG || true
  xwininfo -root -tree | head -40 || true
  import -window root captures/no-main-window.png
  tail -65 "$RUNNER_TEMP/figma-console" "$HOME/.cache/figma-desktop-linux/launcher.log" || true
  exit 1
fi
sleep 8
capture() {
  sleep 2
  kill -0 "$pid"
  echo "$1"
  xdotool getwindowgeometry "$id"
  xprop -id "$id" _NET_WM_STATE
  import -window root "captures/$1.png"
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
state remove,fullscreen
place 200,120,1440,900
capture restored
grep -E 'compositor unavailable|titlebar styling applied|window main|FATAL' "$HOME/.cache/figma-desktop-linux/launcher.log" | tail -20 || true
