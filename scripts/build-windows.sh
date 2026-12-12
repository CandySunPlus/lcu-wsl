#!/usr/bin/env bash
set -euo pipefail

# amontlabs/lcu#111: Windows hosts with getCodexCliPath. Pin the commit, not a moving PR ref.
revision=0f41a081d60bfa7bba3229697bc18063d9f14b9a
output=${1:?Usage: build-windows.sh OUTPUT_DIRECTORY}
source_dir=$(mktemp -d)
trap 'rm -rf -- "$source_dir"' EXIT

git init -q "$source_dir"
git -C "$source_dir" fetch --quiet --no-tags --depth=1 https://github.com/amontlabs/lcu.git "$revision"
git -C "$source_dir" checkout -q --detach "$revision"
python3 "$source_dir/scripts/build_bundle.py" --platform windows --output "$output"
(cd -- "$output" && sha256sum -c -- lcu-*-windows-x64.zip.sha256)
