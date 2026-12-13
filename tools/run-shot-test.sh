#!/usr/bin/env bash
# 真机验分享图：干净目录起 app（9222 调试端口）→ 跑 tauri-shot.mjs → 收尾
set -u

cd "$(dirname "$0")/.." || exit 1

TEST_DIR="$(mktemp -d "tmp/shotrun-XXXXXX")"
cp src-tauri/target/release/capova.exe "$TEST_DIR/Capova.exe" || exit 1

export WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"
export NO_PROXY="127.0.0.1,localhost"
export no_proxy="127.0.0.1,localhost"

( cd "$TEST_DIR" && ./Capova.exe >/dev/null 2>&1 ) &
APP_PID=$!
for _ in $(seq 1 40); do
  if netstat -ano | grep -q "127.0.0.1:9222 .*LISTENING"; then break; fi
  sleep 0.5
done

node tools/tauri-shot.mjs "$PWD/$TEST_DIR"
CODE=$?

taskkill //F //IM Capova.exe >/dev/null 2>&1
wait "$APP_PID" 2>/dev/null

echo "（测试目录：$TEST_DIR）"
echo "$TEST_DIR" > tmp/last-shot-dir.txt
exit $CODE
