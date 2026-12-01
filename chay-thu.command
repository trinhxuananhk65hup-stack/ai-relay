#!/bin/bash
# Chạy NuaXospt trực tiếp từ mã nguồn nhưng dưới dạng một macOS App hoàn chỉnh.
# Không cài vào /Applications và không làm trùng icon trong Spotlight/Launchpad.
cd "$(dirname "$0")" || exit 1
source "$(dirname "$0")/scripts/node-env.sh" || exit 1
set -e

SRC_DIR="$(pwd)"
DEV_ROOT="/tmp/nuaxospt-dev-run"
DEV_APP="$DEV_ROOT/NuaXospt.app"
ELEC_APP="$SRC_DIR/node_modules/electron/dist/Electron.app"

if [ ! -d "$ELEC_APP" ]; then
  echo "Đang cài thư viện lần đầu…"
  npm install --no-audit --no-fund
fi

# 1. Tự động cập nhật icon (.png & .icns) nếu có build/icon.png
if [ -f "$SRC_DIR/build/icon.png" ]; then
  cp "$SRC_DIR/build/icon.png" "$SRC_DIR/app/renderer/icon.png"
  if [ ! -f "$SRC_DIR/build/icon.icns" ] || [ "$SRC_DIR/build/icon.png" -nt "$SRC_DIR/build/icon.icns" ]; then
    ICONSET="/tmp/nuaxospt-icon.iconset"
    rm -rf "$ICONSET" && mkdir -p "$ICONSET"
    for sz in 16 32 128 256 512; do
      sips -z $sz $sz "$SRC_DIR/build/icon.png" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null 2>&1
      sz2=$((sz * 2))
      sips -z $sz2 $sz2 "$SRC_DIR/build/icon.png" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null 2>&1
    done
    iconutil -c icns "$ICONSET" -o "$SRC_DIR/build/icon.icns"
    rm -rf "$ICONSET"
  fi
fi

# 2. Tắt phiên NuaXospt đang mở (nếu có) để nạp code và icon mới nhất
osascript -e 'tell application "NuaXospt" to quit' >/dev/null 2>&1 || true
pkill -f "$DEV_APP" >/dev/null 2>&1 || true
sleep 0.4

# 3. Dựng gói NuaXospt.app chuẩn trong /tmp (mất ~0.3 giây)
rm -rf "$DEV_APP" && mkdir -p "$DEV_ROOT"
ditto "$ELEC_APP" "$DEV_APP"

# Đổi thực thi chính và cấu hình Info.plist riêng (.dev) để không đè quyền TCC của bản /Applications/NuaXospt.app
mv "$DEV_APP/Contents/MacOS/Electron" "$DEV_APP/Contents/MacOS/NuaXospt"
PLIST="$DEV_APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable NuaXospt" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleName NuaXospt Dev" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName NuaXospt (Chạy thử)" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier io.github.nuaxospt.dev" "$PLIST"
/usr/libexec/PlistBuddy -c "Add :NSAppleEventsUsageDescription string 'NuaXospt cần điều khiển Claude/ChatGPT để tự dán và gửi lời nhắn bàn giao.'" "$PLIST" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Set :NSAppleEventsUsageDescription 'NuaXospt cần điều khiển Claude/ChatGPT để tự dán và gửi lời nhắn bàn giao.'" "$PLIST"

# Gắn icon chuẩn vào gói .app
if [ -f "$SRC_DIR/build/icon.icns" ]; then
  cp "$SRC_DIR/build/icon.icns" "$DEV_APP/Contents/Resources/electron.icns"
fi

# Liên kết trực tiếp mã nguồn vào Resources/app để sửa code là ăn ngay, cầu nối MCP cũng chạy đúng
rm -rf "$DEV_APP/Contents/Resources/default_app.asar" "$DEV_APP/Contents/Resources/app"
ln -s "$SRC_DIR" "$DEV_APP/Contents/Resources/app"

# Ký ad-hoc để macOS cấp quyền Trợ năng & AppleEvents ổn định như app thật
xattr -cr "$DEV_APP" >/dev/null 2>&1 || true
codesign --force --deep --sign - "$DEV_APP" >/dev/null 2>&1 || true
touch "$DEV_APP"

# 4. Mở app hoàn chỉnh (không giữ cửa sổ Terminal)
open -n "$DEV_APP"
echo "✅ Đã mở NuaXospt (chạy trực tiếp từ mã nguồn, đầy đủ như app thật)."
