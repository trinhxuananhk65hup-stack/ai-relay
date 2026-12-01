# Tìm Node.js/npm trên Mac (Homebrew, nvm, bản cài từ nodejs.org).
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
[ -x /opt/homebrew/bin/brew ] && eval "$(/opt/homebrew/bin/brew shellenv)"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  export NVM_DIR="$HOME/.nvm"
  . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "Máy chưa có Node.js (cần để chạy và đóng gói NuaXospt)."
  echo "Tải bản LTS tại https://nodejs.org, cài xong rồi bấm đúp lại file này."
  open "https://nodejs.org/en/download" 2>/dev/null
  read -r -p "Nhấn Enter để đóng."
  return 1 2>/dev/null || exit 1
fi
echo "Dùng Node $(node -v), npm $(npm -v)"
