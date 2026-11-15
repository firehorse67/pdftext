#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="$HOME/.local/bin"
APPS_DIR="$HOME/.local/share/applications"
ICON_ROOT="$HOME/.local/share/icons/hicolor"
DESKTOP_DIR="$(command -v xdg-user-dir >/dev/null 2>&1 && xdg-user-dir DESKTOP || echo "$HOME/Desktop")"

CHROME_PWA_DESKTOP=""
CHROME_PWA_ID=""
VIEWER_PWA_DESKTOP=""
VIEWER_PWA_ID=""

for f in "$APPS_DIR"/chrome-*-Default.desktop; do
  [ -f "$f" ] || continue
  if [ -z "$CHROME_PWA_ID" ] && grep -qiE '^Name=(PDFtext|PDF Tools)' "$f"; then
    CHROME_PWA_DESKTOP="$f"
    CHROME_PWA_ID="$(basename "$f" | sed -n 's/^chrome-\([^-]*\)-Default\.desktop$/\1/p')"
  elif [ -z "$VIEWER_PWA_ID" ] && grep -qiE '^Name=PDF Viewer' "$f"; then
    VIEWER_PWA_DESKTOP="$f"
    VIEWER_PWA_ID="$(basename "$f" | sed -n 's/^chrome-\([^-]*\)-Default\.desktop$/\1/p')"
  fi
done

mkdir -p \
  "$BIN_DIR" \
  "$APPS_DIR" \
  "$ICON_ROOT/scalable/apps" \
  "$ICON_ROOT/192x192/apps" \
  "$ICON_ROOT/512x512/apps" \
  "$DESKTOP_DIR"

# 1. Main PDFTEXT.app launcher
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
  nohup npx vite preview --host 127.0.0.1 --port "\$PORT" --strictPort >/tmp/pdftext.log 2>&1 </dev/null &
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

# 2. Standalone PDF Viewer & Notes launcher (supports local file path or file:// URI)
cat > "$BIN_DIR/pdf-viewer-launch" <<EOF
#!/usr/bin/env bash
set -e

APP_DIR="${APP_DIR}"
PORT=4173
VIEWER_URL="http://127.0.0.1:\${PORT}/pdf-notes"
VIEWER_PWA_ID="${VIEWER_PWA_ID}"

# Start Vite preview server in background if port 4173 is not listening
if ! ss -tln | grep -q ":\${PORT} "; then
  cd "\$APP_DIR"
  nohup npx vite preview --host 127.0.0.1 --port "\$PORT" --strictPort >/tmp/pdftext.log 2>&1 </dev/null &
  for _ in {1..20}; do
    ss -tln | grep -q ":\${PORT} " && break
    sleep 0.15
  done
fi

INPUT_ARG="\${1:-}"
TARGET_URL="\$VIEWER_URL"
HAS_FILE=0

if [ -n "\$INPUT_ARG" ]; then
  RESOLVED_PATH="\$INPUT_ARG"
  case "\$RESOLVED_PATH" in
    file://*)
      if command -v python3 >/dev/null 2>&1; then
        RESOLVED_PATH="\$(python3 -c 'import sys, urllib.parse; u = urllib.parse.urlparse(sys.argv[1]); print(urllib.parse.unquote(u.path))' "\$RESOLVED_PATH")"
      else
        RESOLVED_PATH="\${RESOLVED_PATH#file://}"
      fi
      ;;
  esac

  if [ -f "\$RESOLVED_PATH" ]; then
    HAS_FILE=1
  fi
fi

CHROME_BIN="\$(command -v google-chrome || command -v google-chrome-stable || true)"

# Installed PDF Viewer app: hand the file straight to Chrome, which delivers it to the app
# through its file handler (launchQueue). No copy of the PDF is made.
if [ "\$HAS_FILE" -eq 1 ] && [ -n "\$CHROME_BIN" ] && [ -n "\$VIEWER_PWA_ID" ]; then
  exec "\$CHROME_BIN" --profile-directory=Default --app-id="\$VIEWER_PWA_ID" "\$RESOLVED_PATH"
fi

# Otherwise stage a uniquely named copy for the local server to hand to the page once, and
# delete it shortly afterwards (plus any leftovers from earlier launches).
if [ "\$HAS_FILE" -eq 1 ]; then
  OPEN_DIR="\$APP_DIR/dist/__open__"
  STAGED_TTL_SECONDS=60
  mkdir -p "\$OPEN_DIR"
  find "\$OPEN_DIR" -type f -name '*.pdf' -mmin +2 -delete 2>/dev/null || true
  TOKEN="\$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \\n')"
  STAGED="\$OPEN_DIR/\$TOKEN.pdf"
  cp -f "\$RESOLVED_PATH" "\$STAGED"
  chmod 600 "\$STAGED"
  nohup sh -c 'sleep "\$1"; rm -f "\$2"' _ "\$STAGED_TTL_SECONDS" "\$STAGED" >/dev/null 2>&1 &
  BASE_NAME="\$(basename "\$RESOLVED_PATH")"
  if command -v python3 >/dev/null 2>&1; then
    ENC_NAME="\$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "\$BASE_NAME")"
  else
    ENC_NAME="\$BASE_NAME"
  fi
  TARGET_URL="\${VIEWER_URL}?open=/__open__/\${TOKEN}.pdf&name=\${ENC_NAME}"
fi

if [ "\$HAS_FILE" -eq 0 ] && [ -n "\$CHROME_BIN" ] && [ -n "\$VIEWER_PWA_ID" ]; then
  exec "\$CHROME_BIN" --profile-directory=Default --app-id="\$VIEWER_PWA_ID"
elif [ -n "\$CHROME_BIN" ]; then
  exec "\$CHROME_BIN" --app="\$TARGET_URL"
elif command -v chromium-browser >/dev/null 2>&1; then
  exec chromium-browser --app="\$TARGET_URL"
elif command -v chromium >/dev/null 2>&1; then
  exec chromium --app="\$TARGET_URL"
else
  exec xdg-open "\$TARGET_URL"
fi
EOF
chmod +x "$BIN_DIR/pdf-viewer-launch"

# 3. Install icons for PDF Tools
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
Comment=100% in-browser PDF to Plain Text/Markdown & 18-tool PDF suite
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

# 4. Install icons, desktop entries, and default MIME handler for PDF Viewer
cp -f "$APP_DIR/public/icon-viewer.svg" "$ICON_ROOT/scalable/apps/pdf-viewer.svg"
cp -f "$APP_DIR/public/icon-viewer-192.png" "$ICON_ROOT/192x192/apps/pdf-viewer.png"
cp -f "$APP_DIR/public/icon-viewer-512.png" "$ICON_ROOT/512x512/apps/pdf-viewer.png"

VIEWER_WM_CLASS_LINE=""
if [ -n "$VIEWER_PWA_ID" ]; then
  VIEWER_WM_CLASS_LINE="StartupWMClass=crx_${VIEWER_PWA_ID}"
  if [ -f "$ICON_ROOT/512x512/apps/chrome-${VIEWER_PWA_ID}-Default.png" ]; then
    cp -f "$APP_DIR/public/icon-viewer-512.png" "$ICON_ROOT/512x512/apps/chrome-${VIEWER_PWA_ID}-Default.png"
  fi
  if [ -f "$ICON_ROOT/192x192/apps/chrome-${VIEWER_PWA_ID}-Default.png" ]; then
    cp -f "$APP_DIR/public/icon-viewer-192.png" "$ICON_ROOT/192x192/apps/chrome-${VIEWER_PWA_ID}-Default.png"
  fi
fi

VIEWER_DESKTOP_CONTENT="[Desktop Entry]
Version=1.0
Type=Application
Name=PDF Viewer
GenericName=PDF Viewer & Notes
Comment=100% in-browser PDF Viewer with portable sticky notes
Exec=${BIN_DIR}/pdf-viewer-launch %f
Path=${APP_DIR}
Icon=${APP_DIR}/public/icon-viewer-512.png
Terminal=false
Categories=Office;Viewer;Utility;
MimeType=application/pdf;
StartupNotify=true
${VIEWER_WM_CLASS_LINE}
"

printf '%s' "$VIEWER_DESKTOP_CONTENT" > "$APPS_DIR/pdf-viewer.desktop"
printf '%s' "$VIEWER_DESKTOP_CONTENT" > "$DESKTOP_DIR/pdf-viewer.desktop"
chmod +x "$APPS_DIR/pdf-viewer.desktop" "$DESKTOP_DIR/pdf-viewer.desktop"

if [ -n "$VIEWER_PWA_DESKTOP" ] && [ -f "$VIEWER_PWA_DESKTOP" ]; then
  sed -i \
    -e "s|^Exec=.*|Exec=${BIN_DIR}/pdf-viewer-launch %f|" \
    -e "s|^Icon=.*|Icon=${APP_DIR}/public/icon-viewer-512.png|" \
    "$VIEWER_PWA_DESKTOP"
fi

if command -v xdg-mime >/dev/null 2>&1; then
  xdg-mime default pdf-viewer.desktop application/pdf || true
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

echo "Installed PDF Tools and PDF Viewer desktop launchers, icons, and application/pdf default handler for $(basename "$APP_DIR")."
