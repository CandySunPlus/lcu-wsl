#!/usr/bin/env bash
set -euo pipefail

output=${1:?Usage: build-windows.sh OUTPUT_DIRECTORY [vMAJOR.MINOR.PATCH]}
tag=${2:-v0.18.0}
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'Expected a stable LCU version.' >&2; exit 2; }
source_dir=$(mktemp -d)
trap 'rm -rf -- "$source_dir"' EXIT
node "$(dirname -- "${BASH_SOURCE[0]}")/build.mjs" "$source_dir" "$tag" "$output"
