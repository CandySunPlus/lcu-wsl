#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo 'Usage: refresh-wsl-omp.sh [--update | --link-only | --doctor | --prune]'
  echo 'Default: build the pinned LCU and link this OMP profile directly to the Codex Store app.'
  echo '  --update     Check GitHub for the latest stable LCU and upgrade without pruning.'
  echo '  --link-only  Link this profile without downloading LCU.'
  echo '  --doctor     Run the Windows readiness check.'
  echo '  --prune      Remove superseded releases, private copies and unreferenced WSL adapters.'
}
if (( $# > 1 )); then usage >&2; exit 2; fi
case ${1-} in
  -h|--help) usage; exit 0 ;;
  ''|--update|--link-only|--doctor|--prune) ;;
  *) usage >&2; exit 2 ;;
esac

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
system32=/mnt/c/Windows/System32
powershell=$(command -v powershell.exe || echo "$system32/WindowsPowerShell/v1.0/powershell.exe")
cmd=$(command -v cmd.exe || echo "$system32/cmd.exe")
for tool in "$powershell" "$cmd" wslpath flock node; do
  command -v "$tool" >/dev/null || { echo "Missing WSL prerequisite: $tool" >&2; exit 1; }
done
pswin() { "$powershell" -NoProfile -NonInteractive "$@"; }
winpath() { pswin -Command "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Console]::Write($1)"; }
win_prefix=$(winpath '(Join-Path $env:LOCALAPPDATA "LCU-OMP-WSL")')
prefix=$(wslpath -u "$win_prefix")
data="$HOME/.local/share/lcu/omp-wsl"
mkdir -p -m 700 -- "$data"
exec 9>"$data/.refresh.lock"
flock -n 9 || { echo 'Another WSL refresh is running.' >&2; exit 1; }

paths=("$prefix" "$win_prefix" "$cmd" "$powershell")
manage() { node "$here/adapter.mjs" "$1" "${paths[@]}" "${@:2}"; }
lcu() (
  cd -- "$prefix"
  WSLENV=CODEX_HOME/w CODEX_HOME="$win_prefix\\codex-home" "$cmd" /d /c lcu.cmd "$@"
)

if [[ ${1-} == --doctor || ${1-} == --prune ]]; then
  node "$here/store.mjs" "${paths[@]}"
  if [[ $1 == --doctor ]]; then
    lcu doctor --non-interactive
    exit
  fi
  pswin -Command '
    $ErrorActionPreference = "Stop"
    $root = (Join-Path $env:LOCALAPPDATA "LCU-OMP-WSL") + "\"
    $active = Get-CimInstance Win32_Process | Where-Object {
      $_.ProcessId -ne $PID -and ($_.ExecutablePath -like "$root*" -or $_.CommandLine -like "*$root*")
    }
    if ($active) { throw "Close active LCU sessions before pruning." }'
  lcu prune --keep 1 --yes
  manage prune
  exit
fi

command -v omp >/dev/null || { echo 'Install Oh My Pi in WSL first.' >&2; exit 1; }
mode=${1-}
tag=''
if [[ $mode == --update ]]; then
  command -v gh >/dev/null || { echo 'Install GitHub CLI (gh) for --update.' >&2; exit 1; }
  tag=$(gh release view --repo amontlabs/lcu --json tagName --jq .tagName)
  plan=$(manage plan "$tag")
  if [[ $plan == current ]]; then
    echo "LCU $tag is already current. Checking Store registration."
    mode=--link-only
  else
    echo "Installing stable LCU $tag."
  fi
fi
if [[ $mode == --link-only ]]; then
  manage link
else
  win_temp=$(winpath '$env:TEMP')
  stage=$(mktemp -d "$(wslpath -u "$win_temp")/lcu-omp.XXXXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  bash "$here/build-windows.sh" "$stage" "$tag"
  manage link "$stage"/lcu-*-windows-x64.zip
fi
lcu --version
echo "Linked LCU with Chrome for OMP profile ${OMP_PROFILE:-default}. Restart OMP."
