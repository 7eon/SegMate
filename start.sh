#!/usr/bin/env bash
# SegMate viewer — 一键启动开发服务器
# 流程：检查 5173 占用 → 关闭占用进程 → 精确清理无头 chromium 孤儿 → 启动 vite(dev) → 等待就绪
#
# 用法（在 Git Bash 中）：
#   bash start.sh
#
# 说明：
#   - vite 强制绑定 IPv4 127.0.0.1，避免默认只监听 IPv6 [::1] 导致 127.0.0.1 连不上。
#   - 脚本通过 cd "$(dirname "$0")" 进入自身目录运行，规避 Windows 反斜杠路径被转义的问题。

set -uo pipefail

# 进入脚本所在目录（保证在 segmate-viewer 下运行）
cd "$(dirname "$0")"
PROJECT_DIR="$(pwd)"
echo "📁 项目目录: $PROJECT_DIR"

PORT=5173
HOST=127.0.0.1

# 1) 检查端口占用（仅 LISTENING，避免误匹配 SYN_SENT 连接）
echo "🔍 检查 ${HOST}:${PORT} 端口占用…"
OCC_PID=""
if command -v netstat >/dev/null 2>&1; then
  OCC_PID=$(netstat -ano 2>/dev/null | grep -i ":${PORT} " | grep -i LISTENING | awk '{print $NF}' | head -1) || true
fi

if [ -n "$OCC_PID" ]; then
  echo "⚠️  检测到端口被 PID=${OCC_PID} 占用，正在关闭…"
  taskkill -F -PID "$OCC_PID" >/dev/null 2>&1 || true
  sleep 1
  echo "✅ 已关闭占用进程"
else
  echo "✅ 端口未被占用"
fi

# 2) 仅清理验证脚本（verify_all.mjs）可能泄漏的「无头 Playwright Chromium」孤儿进程。
#    按「可执行文件路径」精确匹配 ms-playwright 缓存目录下的 chrome/headless_shell，
#    绝不误杀用户正常浏览的 Chrome（其路径在 C:\Program Files\Google\Chrome\...）。
echo "🧹 检查验证脚本遗留的无头 chromium（仅 ms-playwright 目录）…"
if command -v powershell.exe >/dev/null 2>&1; then
  POWERSHELL_KILL=$(powershell.exe -NoProfile -Command '
$procs = Get-Process -Name chrome, headless_shell -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*ms-playwright*" };
if ($procs) {
  $ids = $procs | ForEach-Object { $_.Id };
  $ids | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue };
  "$($ids.Count) killed PIDs: $($ids -join ",")";
} else {
  "0 matched (no orphan Playwright chromium)";
}
' 2>/dev/null)
  echo "   ${POWERSHELL_KILL:-<powershell 无输出>}"
else
  echo "   ⚠️ 未找到 powershell.exe，跳过 chrome 清理（如需清理请手动结束 ms-playwright 下的 chrome 进程）"
fi

# 3) 启动 vite（强制 IPv4）
#    不依赖 npm / PATH：直接用定位到的 node 运行 node_modules/vite/bin/vite.js
#    （npm run dev 本质就是执行 vite，等价但更稳，避免 'npm: No such file' 导致启动失败）
echo "🚀 启动 vite dev server（绑定 ${HOST}）…"

# 3.1) 定位 node：优先受管 node，其次 PATH 中的 node
NODE_BIN=""
if [ -x "/c/Users/ADMIN/.workbuddy/binaries/node/versions/22.22.2/node.exe" ]; then
  NODE_BIN="/c/Users/ADMIN/.workbuddy/binaries/node/versions/22.22.2/node.exe"
elif command -v node >/dev/null 2>&1; then
  NODE_BIN="$(command -v node)"
fi
if [ -z "$NODE_BIN" ]; then
  echo "❌ 找不到 node，请确认 Node.js 已安装或受管 node 路径正确"
  exit 1
fi
echo "   node: $NODE_BIN"

VITE_BIN="$PROJECT_DIR/node_modules/vite/bin/vite.js"
if [ ! -f "$VITE_BIN" ]; then
  echo "❌ 未找到 $VITE_BIN，请先执行 npm install 安装依赖"
  exit 1
fi

# 3.2) 用 node 直接启动（nohup 后台 + 完全脱离），日志落到 /tmp/vite-dev.log
#      < /dev/null 切断标准输入，disown 移出 shell 任务表，避免 vite 常驻进程挂住启动脚本
nohup "$NODE_BIN" "$VITE_BIN" --host "$HOST" > /tmp/vite-dev.log 2>&1 < /dev/null &
DEV_PID=$!
disown "$DEV_PID" 2>/dev/null || true
echo "   dev server PID=$DEV_PID"

# 4) 等待就绪
echo "⏳ 等待服务就绪（最多 60s）…"
for i in $(seq 1 60); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" "http://${HOST}:${PORT}/" 2>/dev/null || true)
  if [ "$CODE" = "200" ]; then
    echo ""
    echo "✅ 服务已就绪！"
    echo "   ➡️  http://localhost:${PORT}/"
    echo "   ➡️  http://${HOST}:${PORT}/"
    echo ""
    echo "   (dev server 在后台运行中；日志: /tmp/vite-dev.log)"
    exit 0
  fi
  sleep 1
done

echo "❌ 等待超时，服务可能启动失败。最近日志："
tail -20 /tmp/vite-dev.log
exit 1
