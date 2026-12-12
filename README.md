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

For updates, run `git pull --ff-only` in this checkout and repeat the same script. The first install copies the registered app and may take several minutes. Existing `--in-place` installations migrate to a **private copy** under `%LOCALAPPDATA%\LCU-OMP-WSL\apps`. Store updates no longer move the executable used by LCU. Run the script again to pick up a newer Store runtime; copies with identical inventories are reused.

Restart OMP. `omp render-system --tool js --tool js_reset` should list both tools. Chrome mode is enabled; install and authorize the official Chrome extension separately. The manager neither changes browser permissions nor grants app approvals.

## Manage profiles and disk space

```sh
# Link another OMP profile without downloading or updating Windows files.
OMP_PROFILE=work ./scripts/refresh-wsl-omp.sh --link-only

# Check the Windows runtime, including window enumeration.
./scripts/refresh-wsl-omp.sh --doctor

# After checking the update, close all LCU sessions before reclaiming disk space.
./scripts/refresh-wsl-omp.sh --prune
```

Profiles share the Windows runtime and `%LOCALAPPDATA%\LCU-OMP-WSL\codex-home`. Each has its own plugin link. Re-link other profiles after an update to use the matching adapter. Quota checks (`omp usage --json`) do not open a Computer Use session.

Cleanup is explicit: `--prune` keeps only the current Windows release and its private copy. It skips WSL adapters still referenced by any profile in `~/.local/share/lcu/omp`. It does not remove the Store app, Codex home or browser data. If linking failed after Windows installation succeeded, fix the reported error and run `--link-only` before pruning.

## Upstream pin

[The build script](scripts/build-windows.sh) fetches one exact commit from `amontlabs/lcu` into a temporary directory. Upstream does not publish a Windows ZIP yet. The current pin includes [the Windows CLI getter fix](https://github.com/amontlabs/lcu/pull/111); it is not a stable release tag. To upgrade, review and change the full commit ID there. No upstream merge is needed.

Run `node --test tests/*.test.mjs` for the local safety checks. `bash scripts/build-windows.sh "$(mktemp -d)"` builds and verifies the Windows ZIP without installing anything. Keep installation and desktop checks in a disposable Windows/WSL environment.
