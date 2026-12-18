#!/usr/bin/env bash
set -euo pipefail

output=${1:?Usage: build-windows.sh OUTPUT_DIRECTORY [vMAJOR.MINOR.PATCH]}
tag=${2:-v0.17.2}
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'Expected a stable LCU version.' >&2; exit 2; }
upstream=https://github.com/amontlabs/lcu.git
source_dir=$(mktemp -d)
trap 'rm -rf -- "$source_dir"' EXIT
repo() { git -C "$source_dir" "$@"; }
git init -q "$source_dir"
repo fetch --quiet --no-tags --depth=1 "$upstream" "refs/tags/$tag"
repo checkout -q --detach FETCH_HEAD

# Apply only the reviewed changes, not either repository's entire branch. A conflict stops the build.
apply_commit() {
  repo fetch --quiet --no-tags --depth=2 "$1" "$2"
  repo diff "$2^" "$2" -- lcu scripts tests/node | repo apply -
}
if ! grep -q getCodexCliPath "$source_dir/lcu/windows_host_analyze.cjs"; then
  apply_commit "$upstream" 0f41a081d60bfa7bba3229697bc18063d9f14b9a
fi
if ! grep -q pipeListeners "$source_dir/lcu/windows_host_analyze.cjs"; then
  apply_commit https://github.com/CandySunPlus/lcu.git 9b4c335523a140cd0bbbc225637f34ace8df5d86
fi
if ! grep -q "'in-place'" "$source_dir/scripts/install_windows.mjs"; then
  apply_commit https://github.com/CandySunPlus/lcu-wsl-omp.git 41975ddf61403fd0a789ca90e67b32f1674b9dda
fi
(cd "$source_dir" && node --test --test-reporter=dot tests/node/{windows_host,install_windows,windows,maintenance,runtime}.test.mjs)
python3 "$source_dir/scripts/build_bundle.py" --platform windows --output "$output"
(cd -- "$output" && sha256sum -c -- "lcu-${tag#v}-windows-x64.zip.sha256")
