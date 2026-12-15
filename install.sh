#!/usr/bin/env bash
# Install the dsh-mods plugin pack into a DeepSeek Harness (dsh) checkout.
#
# Usage:
#   ./install.sh /path/to/dsh [--force] [--dry-run]
#
# The pack is copied to <dsh>/mods; the only integration point is
# ./mods/mods.patch.yml, which is passed to dsh with --patch. Nothing in the dsh
# checkout is edited, so upgrading dsh never conflicts with this pack.
set -euo pipefail

FORCE=0
DRY_RUN=0
TARGET=""

for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    -*)
      echo "unknown option: $arg" >&2
      exit 2
      ;;
    *)
      if [ -z "$TARGET" ]; then
        TARGET="$arg"
      else
        echo "unexpected argument: $arg" >&2
        exit 2
      fi
      ;;
  esac
done

if [ -z "$TARGET" ]; then
  echo "usage: $0 /path/to/dsh [--force] [--dry-run]" >&2
  exit 2
fi

if [ ! -d "$TARGET" ]; then
  echo "error: target directory does not exist: $TARGET" >&2
  exit 1
fi

TARGET="$(cd "$TARGET" && pwd)"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ ! -f "$TARGET/package.json" ] || [ ! -d "$TARGET/apps/cli" ]; then
  echo "error: $TARGET does not look like a dsh checkout (missing package.json or apps/cli)" >&2
  exit 1
fi

if [ ! -f "$SRC/mods/mods.patch.yml" ]; then
  echo "error: pack is incomplete: missing $SRC/mods/mods.patch.yml" >&2
  exit 1
fi

DEST="$TARGET/mods"

if [ -e "$DEST" ]; then
  if [ "$FORCE" -ne 1 ]; then
    echo "error: $DEST already exists." >&2
    echo "       Re-run with --force to back it up and replace it." >&2
    exit 1
  fi
  BACKUP="$TARGET/mods.bak-$(date +%Y%m%d-%H%M%S)"
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] would move $DEST -> $BACKUP"
  else
    mv "$DEST" "$BACKUP"
    echo "backed up existing mods -> $BACKUP"
  fi
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo "[dry-run] would copy $SRC/mods -> $DEST"
else
  mkdir -p "$DEST"
  cp -R "$SRC/mods/." "$DEST/"
  chmod +x "$DEST"/scripts/*.sh 2>/dev/null || true
  echo "installed: $DEST"
fi

cat <<EOF

Next steps:
  cd "$TARGET"
  pnpm dsh web --patch ./mods/mods.patch.yml --no-open --port 3080

Open the tokenized http://127.0.0.1:3080/?token=... URL printed by dsh.
Details: $SRC/README.md and $DEST/README.md
EOF
