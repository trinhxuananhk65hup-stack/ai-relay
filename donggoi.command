#!/bin/bash
# Đóng gói NuaXospt™ thành bản cài đặt chính thức (.dmg + cài thẳng vào /Applications).
#   Bấm đúp file này trong Finder, hoặc chạy trong Terminal: ./donggoi.command
cd "$(dirname "$0")" || exit 1
source "$(dirname "$0")/scripts/node-env.sh" || exit 1
set -e

pause() {
  if [ -t 0 ]; then
    read -r -p "Nhấn Enter để đóng cửa sổ..."
  fi
}
trap 'echo; echo "❌ Có lỗi ở bước trên."; pause' ERR

SRC_DIR="$(pwd)"
ARCH=$(uname -m)
if [ "$ARCH" = "arm64" ]; then A="--arm64"; else A="--x64"; fi

echo "1/4  Chuẩn bị thư viện & biểu tượng…"
npm install --no-audit --no-fund
if [ -f "$SRC_DIR/build/icon.png" ]; then
  cp "$SRC_DIR/build/icon.png" "$SRC_DIR/app/renderer/icon.png"
fi

echo "2/4  Chạy kiểm thử tự động…"
npm test >/tmp/nuaxospt-test.log 2>&1 || { tail -40 /tmp/nuaxospt-test.log; false; }
grep -E "(#|ℹ) *(pass|fail)" /tmp/nuaxospt-test.log || true

echo "3/4  Đóng gói NuaXospt.app và bộ cài .dmg ($ARCH)…"
rm -rf "$SRC_DIR/dist"
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir dmg $A --publish never

APP=$(ls -d "$SRC_DIR"/dist/mac*/NuaXospt.app 2>/dev/null | head -1)
DMG=$(ls "$SRC_DIR"/dist/NuaXospt-*.dmg 2>/dev/null | head -1)
[ -n "$APP" ] || { echo "Không tìm thấy NuaXospt.app trong dist/"; false; }

echo "4/4  Cài đặt vào /Applications/NuaXospt.app…"
osascript -e 'tell application "NuaXospt" to quit' >/dev/null 2>&1 || true
pkill -f "/tmp/nuaxospt-dev-run/NuaXospt.app" >/dev/null 2>&1 || true
sleep 1
rm -rf "/Applications/NuaXospt.app"
ditto "$APP" "/Applications/NuaXospt.app"
xattr -cr "/Applications/NuaXospt.app" || true
open "/Applications/NuaXospt.app"

if [ -n "$DMG" ]; then
  xattr -cr "$DMG" || true
  open -R "$DMG" || true
fi

echo
echo "=================================================================="
echo "✅ ĐÓNG GÓI HOÀN TẤT!"
echo "• Đã cài đặt ứng dụng vào: /Applications/NuaXospt.app (đã tự mở)"
if [ -n "$DMG" ]; then
  echo "• File bộ cài .dmg nằm tại: $DMG (đã mở sẵn Finder)"
fi
echo "• Lưu ý: Mở Cài đặt trong NuaXospt và bấm 'Cài lại' cầu nối MCP"
echo "  để cầu nối trỏ sang bản chính thức trong /Applications."
echo "=================================================================="
pause
