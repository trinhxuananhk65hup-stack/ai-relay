#!/bin/bash
# Đóng gói NuaXospt thành app hoàn chỉnh và cài vào thư mục Applications.
#   Bấm đúp file này, hoặc chạy:  ./donggoi.command       (chỉ tạo app và cài)
#                                 ./donggoi.command dmg   (tạo thêm file .dmg để gửi máy khác)
cd "$(dirname "$0")" || exit 1
source "$(dirname "$0")/scripts/node-env.sh" || exit 1
set -e
pause() { read -r -p "Nhấn Enter để đóng."; }
trap 'echo; echo "❌ Có lỗi ở bước trên. Chụp màn hình gửi Claude để sửa."; pause' ERR

ARCH=$(uname -m)
if [ "$ARCH" = "arm64" ]; then A="--arm64"; else A="--x64"; fi

echo "1/4  Cài thư viện…"
npm install --no-audit --no-fund

echo "2/4  Kiểm thử…"
npm test >/tmp/nuaxospt-test.log 2>&1 || { tail -40 /tmp/nuaxospt-test.log; false; }
grep -E "^# (pass|fail)" /tmp/nuaxospt-test.log

echo "3/4  Đóng gói app ($ARCH)…"
TARGETS="dir"
[ "$1" = "dmg" ] && TARGETS="dir dmg"
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac $TARGETS $A --publish never

APP=$(ls -d dist/mac*/NuaXospt.app 2>/dev/null | head -1)
[ -n "$APP" ] || { echo "Không thấy NuaXospt.app trong dist/"; false; }

echo "4/4  Cài vào Applications…"
osascript -e 'tell application "NuaXospt" to quit' >/dev/null 2>&1 || true
sleep 1
rm -rf "/Applications/NuaXospt.app"
ditto "$APP" "/Applications/NuaXospt.app"
xattr -cr "/Applications/NuaXospt.app" || true
open "/Applications/NuaXospt.app"

echo
echo "✅ Xong. NuaXospt đã được cài vào Applications và đang mở."
echo "   Nếu trước đó đã cài cầu nối: vào Cài đặt trong app, bấm 'Cài lại' cho từng mục."
[ "$1" = "dmg" ] && echo "   File .dmg nằm trong thư mục dist/."
pause
