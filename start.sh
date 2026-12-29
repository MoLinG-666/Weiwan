#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "请安装 Node.js 20.19 或以上版本。"
  exit 1
fi
exec node scripts/start.mjs
