#!/bin/zsh
set -e
export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
cd -- "$(dirname -- "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo 'Cần cài Node.js 22+ từ https://nodejs.org/ rồi mở lại file này.'
  read -r '?Nhấn Enter để đóng.'
  exit 1
fi
npm run setup
npm run open
