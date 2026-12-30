#!/usr/bin/env bash
# 启一个带 --remote-debugging-port 的独立 Chrome，使用专用 user-data-dir（不复用
# 用户主 Chrome Profile，避免干扰日常 Chrome；登录态持久化在专用目录里）。
#
# 端口约定（绝对不要碰 9222！它是 OpenCLIApp / xhs-info-crawl 项目独占的端口）：
#   9222 - ✗ OpenCLIApp（xhs-info-crawl 项目）独占，本脚本不管理
#   9223 - ✓ media-manager 项目测试 / 调试 Chrome（Agent 写测试用）
#   9224 - ✓ 备用
#
# 用法：
#   scripts/start_chrome_cdp.sh start [port]
#   scripts/start_chrome_cdp.sh stop  [port]
#   scripts/start_chrome_cdp.sh stop-all
#   scripts/start_chrome_cdp.sh status
set -euo pipefail

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# 默认 9223；可选 9224。**绝对禁止 9222**（OpenCLIApp 占用）
PORT="${1:-start}"
if [[ "$PORT" == "start" || "$PORT" == "stop" || "$PORT" == "stop-all" || "$PORT" == "status" ]]; then
    ACTION="$PORT"
    PORT="${2:-9223}"
else
    ACTION="start"
    PORT="$1"
    shift || true
fi

# 硬拦截：禁止 9222
if [[ "$PORT" == "9222" ]]; then
    echo "[FATAL] port 9222 is owned by OpenCLIApp / xhs-info-crawl project." >&2
    echo "        This script will NOT manage it. Use 9223 / 9224 instead." >&2
    exit 1
fi

# 每个端口独立的 user-data-dir + LaunchAgent label
# 全部位于 ~/.opencli/ 下，与用户主 Chrome Profile（~/Library/Application Support/Google/Chrome）隔离
PROFILE_BASE="$HOME/.opencli/chrome-profiles"
LABEL="com.xhs.opencli-chrome-${PORT}"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
USER_DATA_DIR="${PROFILE_BASE}/chrome-${PORT}"
PID_FILE="${PROFILE_BASE}/chrome-${PORT}.pid"

# 进程匹配串：只杀 opencli 自己这个端口的 Chrome，绝不碰用户的 Chrome
PROC_PATTERN="chrome-cdp-${PORT}"

start() {
    /bin/mkdir -p "$PROFILE_BASE" "$USER_DATA_DIR" "$(dirname "$PLIST")"

    # 先停掉旧的（只匹配本端口的 label，不动用户的 Chrome）
    /usr/bin/pkill -9 -f "$PROC_PATTERN" 2>/dev/null || true
    /bin/launchctl unload "$PLIST" 2>/dev/null || true
    sleep 1

    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${CHROME}</string>
        <string>--remote-debugging-port=${PORT}</string>
        <string>--remote-debugging-address=127.0.0.1</string>
        <string>--user-data-dir=${USER_DATA_DIR}</string>
        <string>--no-first-run</string>
        <string>--no-default-browser-check</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${PROFILE_BASE}/chrome-${PORT}.log</string>
    <key>StandardErrorPath</key>
    <string>${PROFILE_BASE}/chrome-${PORT}.log</string>
</dict>
</plist>
EOF

    /bin/launchctl load "$PLIST"
    sleep 4

    if /usr/bin/curl -s -m 3 "http://127.0.0.1:${PORT}/json/version" >/dev/null; then
        echo "[OK] Chrome CDP listening on http://127.0.0.1:${PORT}"
        echo "     user-data-dir: ${USER_DATA_DIR}（独立 Profile，登录态持久化，不影响你日常 Chrome）"
        /usr/bin/curl -s "http://127.0.0.1:${PORT}/json/version" | /usr/bin/grep -E "Browser|webSocketDebuggerUrl" | /usr/bin/sed 's/^/     /'
    else
        echo "[FAIL] Chrome CDP not responding on port ${PORT}"
        /bin/cat "${PROFILE_BASE}/chrome-${PORT}.log" 2>/dev/null | /usr/bin/tail -20
        return 1
    fi
}

stop() {
    /usr/bin/pkill -9 -f "$PROC_PATTERN" 2>/dev/null || true
    /bin/launchctl unload "$PLIST" 2>/dev/null || true
    /bin/rm -f "$PID_FILE"
    echo "[OK] Chrome on port ${PORT} stopped (user's Chrome untouched)"
}

stop_all() {
    # 注意：不包含 9222（那是 OpenCLIApp 的，不归我们管）
    for p in 9223 9224; do
        /usr/bin/pkill -9 -f "chrome-cdp-${p}" 2>/dev/null || true
        /bin/launchctl unload "$HOME/Library/LaunchAgents/com.xhs.opencli-chrome-${p}.plist" 2>/dev/null || true
    done
    echo "[OK] media-manager Chrome instances stopped (9222 OpenCLIApp untouched)"
}

status() {
    if /usr/bin/curl -s -m 3 "http://127.0.0.1:${PORT}/json/version" >/dev/null 2>&1; then
        echo "[RUNNING] port ${PORT}"
        /usr/bin/curl -s "http://127.0.0.1:${PORT}/json/version" | /usr/bin/grep -E '"Browser"' | /usr/bin/sed 's/^/  /'
    else
        echo "[STOPPED] port ${PORT}"
    fi
}

case "$ACTION" in
    start)    start ;;
    stop)     stop ;;
    stop-all) stop_all ;;
    status)   status ;;
    *) echo "usage: $0 {start [port]|stop [port]|stop-all|status [port]}"; exit 2 ;;
esac