# LCU for Oh My Pi on WSL

Run [LCU](https://github.com/amontlabs/lcu) on Windows and expose its computer-use tools to Oh My Pi (OMP) inside WSL. This repository manages installation and profile links only. It does not ship LCU, Codex or a separate MCP implementation.

## Install or update

Use Windows 11 x64 with the official `OpenAI.Codex` Store app installed for your account. In WSL, enable Windows interop, mount the system drive at `/mnt/c`, and install OMP, Git, Python 3.12+, Node 22.15+, npm, `tar`, `flock` and `sha256sum`. The build needs access to GitHub and npm. Windows support is experimental upstream.

Close other sessions using LCU, then run as your normal WSL user:

```sh
git clone https://github.com/CandySunPlus/lcu-wsl-omp.git
cd lcu-wsl-omp
./scripts/refresh-wsl-omp.sh
```

The installer uses the registered Windows Store app **in place**. Windows must allow its bundled Node to run. LCU keeps the thin installer ZIP, its checksum, the host and inventory, not a second copy of Codex. After migrating from a private installation, verify the new release before using `--prune` to reclaim the old copy.

Restart OMP. `omp render-system --tool js --tool js_reset` should list both tools. Chrome mode is enabled; install and authorize the official Chrome extension separately. The manager neither changes browser permissions nor grants app approvals.

## Two kinds of update

- **Codex Store updates:** No command needed. Before OMP connects to LCU, the bridge checks the registered package version and actual volume path. If either changed, it verifies the cached ZIP and adapts the Windows host locally before starting MCP. Concurrent launches share a lock. The first launch after a Store update can take longer. No GitHub or npm access is needed for this step.
- **LCU releases:** Run `./scripts/refresh-wsl-omp.sh --update` with an authenticated GitHub CLI (`gh`). It selects the latest stable upstream release, skips rebuilding a current, intact installation, and refuses downgrades. A new build must pass the Windows tests, installer validation and a real MCP tool handshake. Previous releases stay until explicitly pruned.
- **This manager:** Run `git pull --ff-only` in this checkout and then `./scripts/refresh-wsl-omp.sh --update` to refresh the OMP link too.

If the Store app is missing or incompatible, the bridge reports the error rather than silently copying Codex. A failed upgrade restores the prior launcher and release selection, but cannot restore an old Store package removed by Windows. Try `--update` for a newer compatible LCU. Start through OMP or this manager, not the generated version-specific `lcu.cmd`.

## Manage profiles and disk space

```sh
# Link another OMP profile without fetching LCU.
OMP_PROFILE=work ./scripts/refresh-wsl-omp.sh --link-only

# Check the Windows runtime, including window enumeration.
./scripts/refresh-wsl-omp.sh --doctor

# After checking the update, close all LCU sessions before reclaiming disk space.
./scripts/refresh-wsl-omp.sh --prune
```

Profiles share the Windows runtime and `%LOCALAPPDATA%\LCU-OMP-WSL\codex-home`. Each has its own plugin link. Re-link other profiles after an LCU upgrade to use the matching adapter. Quota checks (`omp usage --json`) skip the Store check and do not open a Computer Use session.

Cleanup is explicit: `--prune` keeps the current Windows release and removes obsolete private copies. It skips WSL adapters still referenced by any profile in `~/.local/share/lcu/omp`. It does not remove the Store app, Codex home or browser data.

## Source builds

Upstream does not publish a Windows ZIP yet. [The build script](scripts/build-windows.sh) defaults to a known release tag. It applies the pinned [Windows CLI getter fix](https://github.com/amontlabs/lcu/pull/111) and [Store installation support](https://github.com/CandySunPlus/lcu-wsl-omp/commit/41975ddf61403fd0a789ca90e67b32f1674b9dda) when absent. If upstream changes conflict with these patches, the build stops before installation.

Run `node --test tests/*.test.mjs` for the local safety checks. `bash scripts/build-windows.sh "$(mktemp -d)"` builds and verifies the Windows ZIP without installing anything. Keep installation and desktop checks in a disposable Windows/WSL environment.
