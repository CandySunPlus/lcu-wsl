#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo 'Usage: refresh-wsl-omp.sh [--link-only | --doctor | --prune]'
  echo 'Default: build the pinned LCU, install a private Windows runtime and link this OMP profile.'
  echo '  --link-only  Link an existing private installation without downloading or rebuilding.'
  echo '  --doctor     Run the Windows readiness check.'
  echo '  --prune      Remove all superseded releases and unreferenced WSL adapters.'
}
if (( $# > 1 )); then usage >&2; exit 2; fi
case ${1-} in
  -h|--help) usage; exit 0 ;;
  ''|--link-only|--doctor|--prune) ;;
  *) usage >&2; exit 2 ;;
esac

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# WSL can have appendWindowsPath=false. Do not require the Windows PATH in that case.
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

lcu() (
  cd -- "$prefix"
  WSLENV=CODEX_HOME/w CODEX_HOME="$win_prefix\\codex-home" "$cmd" /d /c lcu.cmd "$@"
)
manage() { node "$here/adapter.mjs" "$1" "$prefix" "$win_prefix" "$cmd"; }

if [[ ${1-} == --doctor ]]; then
  lcu doctor --non-interactive
  exit
fi
if [[ ${1-} == --prune ]]; then
  manage validate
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
if (( $# == 0 )); then
  # Only the archive crosses to Windows. Extract on NTFS, outside the installation prefix.
  win_temp=$(winpath '$env:TEMP')
  stage=$(mktemp -d "$(wslpath -u "$win_temp")/lcu-omp.XXXXXXXX")
  cleanup() {
    # Delete the thousands of extracted files natively rather than crossing DrvFS for each file.
    WSLENV=LCU_STAGE/w LCU_STAGE="$(wslpath -w "$stage")" pswin -Command 'Remove-Item -LiteralPath $env:LCU_STAGE -Recurse -Force'
  }
  trap cleanup EXIT
  bash "$here/build-windows.sh" "$stage"
  (
    cd -- "$stage"
    "$system32/tar.exe" -xf lcu-*-windows-x64.zip
    cd -- lcu-*-windows-x64
    pswin -ExecutionPolicy Bypass -File "$(wslpath -w "$PWD/scripts/install.ps1")" --runtime-only --prefix "$win_prefix"
  )
fi

manage validate
lcu --version
manage link
echo "Linked LCU with Chrome for OMP profile ${OMP_PROFILE:-default}. Restart OMP."
