#!/usr/bin/env bash
# Nested Weston provides a native Wayland socket and an X11 output we can capture.
set -euo pipefail
umask 077
export HOME="$RUNNER_TEMP/wayland-home" XDG_RUNTIME_DIR="$RUNNER_TEMP/wayland-session"
export XDG_CACHE_HOME="$HOME/.cache" LIBGL_ALWAYS_SOFTWARE=1
mkdir -p "$HOME" "$XDG_RUNTIME_DIR"
weston --backend=x11-backend.so --socket=wayland-test --width=1800 --height=1100 --idle-time=0 &
compositor=$!
export WAYLAND_DISPLAY=wayland-test FIGMA_USE_WAYLAND=1 FIGMA_RENDERER=software
for ((i=0; i<20; i++)); do
  [[ -S $XDG_RUNTIME_DIR/$WAYLAND_DISPLAY ]] && break
  sleep 1
done
kill -0 "$compositor"
chmod +x dist/*.AppImage
images=(dist/*.AppImage)
FIGMA_GPU_FLAGS=--inspect=127.0.0.1:9231 "${images[0]}" &
pid=$!
trap 'kill "$pid" "$compositor" 2>/dev/null || true' EXIT
sleep 20
import -window root wayland/startup.png
node scripts/tests/show-test-window.js
sleep 5
import -window root wayland/after-show.png
log="$XDG_CACHE_HOME/figma-desktop-linux/launcher.log"
tail -n 40 "$log"
grep -F -- '--ozone-platform=wayland' "$log"
kill -0 "$pid" "$compositor"
