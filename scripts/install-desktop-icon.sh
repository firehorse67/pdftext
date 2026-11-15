#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="$HOME/.local/bin"
APPS_DIR="$HOME/.local/share/applications"
ICON_ROOT="$HOME/.local/share/icons/hicolor"
DESKTOP_DIR="$(command -v xdg-user-dir >/dev/null 2>&1 && xdg-user-dir DESKTOP || echo "$HOME/Desktop")"

CHROME_PWA_DESKTOP=""
CHROME_PWA_ID=""
for f in "$APPS_DIR"/chrome-*-Default.desktop; do
  [ -f "$f" ] || continue
  if grep -qiE '^Name=(PDFtext|PDF Tools)' "$f"; then
    CHROME_PWA_DESKTOP="$f"
    CHROME_PWA_ID="$(basename "$f" | sed -n 's/^chrome-\([^-]*\)-Default\.desktop$/\1/p')"
    break
  fi
done

mkdir -p \
  "$BIN_DIR" \
  "$APPS_DIR" \
  "$ICON_ROOT/scalable/apps" \
  "$ICON_ROOT/192x192/apps" \
  "$ICON_ROOT/512x512/apps" \
  "$DESKTOP_DIR"

cat > "$BIN_DIR/pdftext-launch" <<EOF
#!/usr/bin/env bash
set -e

APP_DIR="${APP_DIR}"
PORT=4173
URL="http://127.0.0.1:\${PORT}"
CHROME_PWA_ID="${CHROME_PWA_ID}"

# Start Vite preview server in background if port 4173 is not listening
if ! ss -tln | grep -q ":\${PORT} "; then
  cd "\$APP_DIR"
  nohup npx vite preview --host 127.0.0.1 --port "\$PORT" --strictPort >/tmp/pdftext.log 2>&1 &
  for _ in {1..20}; do
    ss -tln | grep -q ":\${PORT} " && break
    sleep 0.15
  done
fi

CHROME_BIN="\$(command -v google-chrome || command -v google-chrome-stable || true)"
if [ -n "\$CHROME_BIN" ] && [ -n "\$CHROME_PWA_ID" ]; then
  exec "\$CHROME_BIN" --profile-directory=Default --app-id="\$CHROME_PWA_ID" "\$@"
elif [ -n "\$CHROME_BIN" ]; then
  exec "\$CHROME_BIN" --app="\$URL" "\$@"
elif command -v chromium-browser >/dev/null 2>&1; then
  exec chromium-browser --app="\$URL" "\$@"
elif command -v chromium >/dev/null 2>&1; then
  exec chromium --app="\$URL" "\$@"
else
  exec xdg-open "\$URL"
fi
EOF
chmod +x "$BIN_DIR/pdftext-launch"

cp -f "$APP_DIR/public/favicon.svg" "$ICON_ROOT/scalable/apps/pdftext.svg"
cp -f "$APP_DIR/public/icon-192.png" "$ICON_ROOT/192x192/apps/pdftext.png"
cp -f "$APP_DIR/public/icon-512.png" "$ICON_ROOT/512x512/apps/pdftext.png"

WM_CLASS_LINE=""
if [ -n "$CHROME_PWA_ID" ]; then
  WM_CLASS_LINE="StartupWMClass=crx_${CHROME_PWA_ID}"
  if [ -f "$ICON_ROOT/512x512/apps/chrome-${CHROME_PWA_ID}-Default.png" ]; then
    cp -f "$APP_DIR/public/icon-512.png" "$ICON_ROOT/512x512/apps/chrome-${CHROME_PWA_ID}-Default.png"
  fi
  if [ -f "$ICON_ROOT/192x192/apps/chrome-${CHROME_PWA_ID}-Default.png" ]; then
    cp -f "$APP_DIR/public/icon-192.png" "$ICON_ROOT/192x192/apps/chrome-${CHROME_PWA_ID}-Default.png"
  fi
fi

DESKTOP_CONTENT="[Desktop Entry]
Version=1.0
Type=Application
Name=PDF Tools
GenericName=PDF Suite & Plain Text Converter
Comment=100% in-browser PDF to Plain Text/Markdown & 16-tool PDF suite
Exec=${BIN_DIR}/pdftext-launch
Path=${APP_DIR}
Icon=${APP_DIR}/public/icon-512.png
Terminal=false
Categories=Office;Utility;Viewer;
StartupNotify=true
${WM_CLASS_LINE}
"

printf '%s' "$DESKTOP_CONTENT" > "$APPS_DIR/pdftext.desktop"
printf '%s' "$DESKTOP_CONTENT" > "$DESKTOP_DIR/pdftext.desktop"
chmod +x "$APPS_DIR/pdftext.desktop" "$DESKTOP_DIR/pdftext.desktop"

if [ -n "$CHROME_PWA_DESKTOP" ] && [ -f "$CHROME_PWA_DESKTOP" ]; then
  sed -i \
    -e "s|^Exec=.*|Exec=${BIN_DIR}/pdftext-launch|" \
    -e "s|^Icon=.*|Icon=${APP_DIR}/public/icon-512.png|" \
    "$CHROME_PWA_DESKTOP"
fi

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" || true
fi

if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$ICON_ROOT" || true
fi

if command -v kbuildsycoca6 >/dev/null 2>&1; then
  kbuildsycoca6 >/dev/null 2>&1 || true
fi

echo "Installed PDF Tools desktop launcher and icons for $(basename "$APP_DIR")."
