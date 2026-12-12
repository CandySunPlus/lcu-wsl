# WSL bridge

Keep the Windows runtime, host extraction, MCP transport and OMP package registration upstream. Change the pinned commit in `scripts/build-windows.sh` instead of importing upstream history or vendoring its source.

Keep the Store app, browser permissions, Codex home and other OMP profiles untouched. Never commit application files, extracted host code, credentials or generated bundles. Exercise installation and cleanup only in a disposable environment. See the README for checks and update steps.
