#!/usr/bin/env bash
# 启动「DS-Bot 版」UI（3080）：DS-Bot 的机器人团队界面 + mods 四件套。
#
# 与 start-plain.sh 使用不同的 profile，因此两套 UI 可以同时在线，
# 切换只是切浏览器标签页，不需要重启任何东西。
#
# 端口可用第一个参数覆盖：./start-dsbot.sh 3099
set -euo pipefail

PORT="${1:-3080}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

cd "$REPO"
exec pnpm dsh web --patch ./mods/mods.patch.yml --no-open --port "$PORT"
