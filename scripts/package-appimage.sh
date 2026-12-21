#!/usr/bin/env bash
# Reuse Tauri's type-2 runtime, replacing only its SquashFS payload.
set -euo pipefail
image=$(realpath "$1")
screenshot="$PWD/han-first-launch.png"
tmp=$(mktemp -d /tmp/han.XXXXXXXX)
cleanup() {
  # The sandboxed WebView creates private directories under its own account.
  if [[ -d "$tmp/profile" ]]; then
    sudo runuser -u nobody -- find "$tmp/profile" -mindepth 1 -delete
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
cd "$tmp"
offset=$("$image" --appimage-offset)
unsquashfs -no-progress -o "$offset" -d AppDir "$image"
chmod -R a+rX AppDir
chmod 755 AppDir/AppRun AppDir/AppRun.wrapped AppDir/usr/bin/HAN
# Keep the desktop entry and icon names consistent with the graphical launcher.
desktop=(AppDir/usr/share/applications/*.desktop)
[[ ${#desktop[@]} == 1 ]]
grep -qx 'Terminal=false' "${desktop[0]}"
grep -Eq '^Exec=HAN( |$)' "${desktop[0]}"
if [[ ${desktop[0]} != AppDir/usr/share/applications/HAN.desktop ]]; then
  rm AppDir/*.desktop
  mv "${desktop[0]}" AppDir/usr/share/applications/HAN.desktop
  ln -s usr/share/applications/HAN.desktop AppDir/HAN.desktop
fi
head -c "$offset" "$image" > HAN.AppImage
mksquashfs AppDir payload -all-root -noappend -no-progress -comp zstd
cat payload >> HAN.AppImage
chmod 755 HAN.AppImage
# The runtime's extraction helper creates private directories. Read the
# filesystem modes directly, as a read-only mount would expose them.
unsquashfs -no-progress -o "$(./HAN.AppImage --appimage-offset)" HAN.AppImage
test -z "$(find squashfs-root -type d ! -perm -005 -print -quit)"
test -z "$(find squashfs-root -type f ! -perm -004 -print -quit)"
for f in AppRun AppRun.wrapped usr/bin/HAN; do
  test "$(stat -Lc %a squashfs-root/$f)" = 755
done
# The test account must not own the extracted files. Use an isolated, offline X server.
chmod 755 "$tmp"
mkdir profile
sudo chown nobody profile
sudo runuser -u nobody -- test -r squashfs-root/apprun-hooks/linuxdeploy-plugin-gtk.sh
sudo unshare --net -- runuser -u nobody -- env HOME="$tmp/profile" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 bash -ec '
  chmod 700 "$HOME"
  export USER=nobody LOGNAME=nobody LANGUAGE=en LC_ALL=C.UTF-8
  export XDG_RUNTIME_DIR=$HOME
  cd "$1"
  xvfb-run -a dbus-run-session -- bash -ec '\''
    ./AppRun &
    pid=$!
    trap "kill $pid 2>/dev/null || true" EXIT
    timeout 30 xdotool search --sync --onlyvisible --name "H[.]A[.]N"
    sleep 12
    kill -0 "$pid"
    import -window root "$HOME/first-launch.png"
    xdotool search --onlyvisible --name "H[.]A[.]N"
  '\''
' bash "$tmp/squashfs-root"
sudo runuser -u nobody -- cat "$tmp/profile/first-launch.png" > "$screenshot"
cp HAN.AppImage "$image"
