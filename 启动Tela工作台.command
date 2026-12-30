#!/bin/zsh
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js，请先安装 Node.js (推荐 v20+): https://nodejs.org/"
  read -k 1 "?按任意键退出..."
  exit 1
fi
if [ ! -d "node_modules/mammoth" ]; then
  echo "首次运行，正在安装运行依赖..."
  npm ci --omit=dev
fi
if [ ! -f "dist/index.html" ]; then
  echo "正在构建前端页面..."
  npm ci && npm run build
fi
echo "正在启动 Tela Canvas 本地工作台..."
(sleep 1.2 && open "http://127.0.0.1:5178/") &
exec node server/index.mjs
