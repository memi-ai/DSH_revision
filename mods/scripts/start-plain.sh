#!/usr/bin/env bash
# 启动「原版」UI（3081）：dsh 出厂界面 + mods 四件套，不含 DS-Bot。
#
# profile `webplain` 是 `web` 的一份副本，只是从 package.json 的
# dsh.profile.bundles 里去掉了 ds-bot —— 所以模型配置、主题、快捷键都还在，
# 唯独没有 DS-Bot 那层 UI。
#
# 端口可用第一个参数覆盖：./start-plain.sh 3098
set -euo pipefail

PORT="${1:-3081}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

cd "$REPO"
exec pnpm dsh --profile webplain --patch ./mods/mods.patch.yml --no-open --port "$PORT"
