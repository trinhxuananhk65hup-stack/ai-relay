xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist#!/bin/bash
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist# Đóng gói NuaXospt thành app hoàn chỉnh và cài vào thư mục Applications.
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist#   Bấm đúp file này, hoặc chạy:  ./donggoi.command       (chỉ tạo app và cài)
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist#                                 ./donggoi.command dmg   (tạo thêm file .dmg để gửi máy khác)
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distcd "$(dirname "$0")" || exit 1
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distsource "$(dirname "$0")/scripts/node-env.sh" || exit 1
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distset -e
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distpause() { read -r -p "Nhấn Enter để đóng."; }
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf disttrap 'echo; echo "❌ Có lỗi ở bước trên. Chụp màn hình gửi Claude để sửa."; pause' ERR
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distARCH=$(uname -m)
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distif [ "$ARCH" = "arm64" ]; then A="--arm64"; else A="--x64"; fi
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distecho "1/4  Cài thư viện…"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distnpm install --no-audit --no-fund
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distecho "2/4  Kiểm thử…"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distnpm test >/tmp/nuaxospt-test.log 2>&1 || { tail -40 /tmp/nuaxospt-test.log; false; }
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distgrep -E "(#|ℹ) *(pass|fail)" /tmp/nuaxospt-test.log || true
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distecho "3/4  Đóng gói app ($ARCH)…"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distTARGETS="dir"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist[ "$1" = "dmg" ] && TARGETS="dir dmg"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distCSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac $TARGETS $A --publish never
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distAPP=$(ls -d dist/mac*/NuaXospt.app 2>/dev/null | head -1)
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist[ -n "$APP" ] || { echo "Không thấy NuaXospt.app trong dist/"; false; }
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distecho "4/4  Cài vào Applications…"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distosascript -e 'tell application "NuaXospt" to quit' >/dev/null 2>&1 || true
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distsleep 1
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distrm -rf "/Applications/NuaXospt.app"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distditto "$APP" "/Applications/NuaXospt.app"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist|| true
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distopen "/Applications/NuaXospt.app"
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distecho
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distecho "✅ Xong. NuaXospt đã được cài vào Applications và đang mở."
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distecho "   Nếu trước đó đã cài cầu nối: vào Cài đặt trong app, bấm 'Cài lại' cho từng mục."
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf dist[ "$1" = "dmg" ] && echo "   File .dmg nằm trong thư mục dist/."
xattr -cr "/Applications/NuaXospt.app" || true
rm -rf distpause
