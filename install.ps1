# Install the dsh-mods plugin pack into a DeepSeek Harness (dsh) checkout.
#
# Usage:
#   .\install.ps1 -DshRepo "C:\path\to\dsh" [-Force] [-DryRun]
#
# The pack is copied to <dsh>\mods; the only integration point is
# .\mods\mods.patch.yml, passed to dsh with --patch. Nothing in the dsh checkout
# is edited, so upgrading dsh never conflicts with this pack.
param(
  [Parameter(Mandatory = $true)][string]$DshRepo,
  [switch]$Force,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $DshRepo -PathType Container)) {
  Write-Error "target directory does not exist: $DshRepo"
  exit 1
}

$target = (Resolve-Path -LiteralPath $DshRepo).Path
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$srcMods = Join-Path $src 'mods'

if (-not (Test-Path -LiteralPath (Join-Path $target 'package.json')) -or
    -not (Test-Path -LiteralPath (Join-Path $target 'apps\cli') -PathType Container)) {
  Write-Error "$target does not look like a dsh checkout (missing package.json or apps\cli)"
  exit 1
}

if (-not (Test-Path -LiteralPath (Join-Path $srcMods 'mods.patch.yml'))) {
  Write-Error "pack is incomplete: missing $srcMods\mods.patch.yml"
  exit 1
}

$dest = Join-Path $target 'mods'

if (Test-Path -LiteralPath $dest) {
  if (-not $Force) {
    Write-Error "$dest already exists. Re-run with -Force to back it up and replace it."
    exit 1
  }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backup = Join-Path $target "mods.bak-$stamp"
  if ($DryRun) {
    Write-Output "[dry-run] would move $dest -> $backup"
  } else {
    Move-Item -LiteralPath $dest -Destination $backup
    Write-Output "backed up existing mods -> $backup"
  }
}

if ($DryRun) {
  Write-Output "[dry-run] would copy $srcMods -> $dest"
} else {
  New-Item -ItemType Directory -Path $dest -Force | Out-Null
  Copy-Item -Path (Join-Path $srcMods '*') -Destination $dest -Recurse -Force
  Write-Output "installed: $dest"
}

Write-Output ""
Write-Output "Next steps:"
Write-Output "  cd `"$target`""
Write-Output "  pnpm dsh web --patch ./mods/mods.patch.yml --no-open --port 3080"
Write-Output ""
Write-Output "Open the tokenized http://127.0.0.1:3080/?token=... URL printed by dsh."
Write-Output "Details: $src\README.md and $dest\README.md"
