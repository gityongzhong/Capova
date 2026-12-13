#!/usr/bin/env bash
# 用真实交付目录跑一次：老库搬家到 曲谱/，确认列表和文件都对得上
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR="E:/桌面文件/Capova"

export WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9224"
export NO_PROXY="127.0.0.1,localhost"
export no_proxy="127.0.0.1,localhost"

( cd "$APP_DIR" && ./Capova.exe >/dev/null 2>&1 ) &
PID=$!
for _ in $(seq 1 40); do
  if netstat -ano | grep -q "127.0.0.1:9224 .*LISTENING"; then break; fi
  sleep 0.5
done
sleep 2

echo "== 曲谱/ =="
ls -1 "$APP_DIR/曲谱" 2>/dev/null || echo "(没有)"
echo "== 数据/ =="
ls -1 "$APP_DIR/数据" 2>/dev/null

cd "$REPO" && node tools/probe-real.mjs

taskkill //F //IM Capova.exe >/dev/null 2>&1
wait "$PID" 2>/dev/null
