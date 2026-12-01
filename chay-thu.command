#!/bin/bash
# Chạy NuaXospt trực tiếp từ mã nguồn (để thử nhanh sau khi sửa).
cd "$(dirname "$0")" || exit 1
source "$(dirname "$0")/scripts/node-env.sh" || exit 1
if [ ! -d node_modules/electron/dist ]; then
  echo "Đang cài thư viện lần đầu (vài phút)…"
  npm install || { read -r -p "Lỗi khi cài. Nhấn Enter để đóng."; exit 1; }
fi
npm start
