#!/usr/bin/env bash
# 真机验证的一次性编排：干净目录 → 起 app（带调试端口）→ 跑断言 → 重启再验 → 收尾
set -u

cd "$(dirname "$0")/.." || exit 1

TEST_DIR="$(mktemp -d "tmp/librun-XXXXXX")"
cp src-tauri/target/release/capova.exe "$TEST_DIR/Capova.exe" || exit 1

export WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9223"
export NO_PROXY="127.0.0.1,localhost"
export no_proxy="127.0.0.1,localhost"

start_app() {
  ( cd "$TEST_DIR" && ./Capova.exe >/dev/null 2>&1 ) &
  APP_PID=$!
  for _ in $(seq 1 40); do
    if netstat -ano | grep -q "127.0.0.1:9223 .*LISTENING"; then return 0; fi
    sleep 0.5
  done
  echo "调试端口没起来"
  return 1
}

stop_app() {
  taskkill //F //IM Capova.exe >/dev/null 2>&1
  wait "$APP_PID" 2>/dev/null
  # 端口释放要一点时间，否则第二次连上的是还没退干净的旧进程
  for _ in $(seq 1 20); do
    if ! netstat -ano | grep -q "127.0.0.1:9223 .*LISTENING"; then return 0; fi
    sleep 0.3
  done
}

start_app || exit 1
LIB_DIR="$PWD/$TEST_DIR" node tools/tauri-library.mjs
CODE=$?
stop_app

# 模拟用户在资源管理器里改名（正文里的曲名还是「成都（改）」）：应用不该把它改回去
COUNT_BEFORE=$(ls "$TEST_DIR/曲谱" | wc -l)
mv "$TEST_DIR/曲谱/成都.chordpro" "$TEST_DIR/曲谱/我手动改的.chordpro"
LIST_BEFORE=$(ls "$TEST_DIR/曲谱" | tr '\n' '|')

start_app || exit 1
LIB_DIR="$PWD/$TEST_DIR" EXPECT_COUNT="$COUNT_BEFORE" EXPECT_LIST="$LIST_BEFORE" \
  node tools/tauri-library-restart.mjs
CODE2=$?
stop_app

echo "（测试目录：$TEST_DIR · 文件：$(ls "$TEST_DIR/曲谱" | tr '\n' ' ')）"
[ $CODE -eq 0 ] && [ $CODE2 -eq 0 ]
