# LCU for Oh My Pi on WSL

Run [LCU](https://github.com/amontlabs/lcu) on Windows and expose its computer-use tools to Oh My Pi (OMP) inside WSL. This repository manages installation and profile links only. It does not ship LCU, Codex or a separate MCP implementation.

## Install or update

Use Windows 11 x64 with the official `OpenAI.Codex` Store app installed for your account. In WSL, enable Windows interop, mount the system drive at `/mnt/c`, and install OMP, Git, Python 3.12+, Node 22.15+, npm, `tar`, `flock` and `sha256sum`. The build needs access to GitHub and npm. Windows support is experimental upstream.

For a **first install**, close other sessions using LCU and run these commands as your normal WSL user. The script without arguments always builds the pinned LCU release. For an existing installation, [use `--update` instead](#update-lcu).

```sh
git clone https://github.com/CandySunPlus/lcu-wsl-omp.git
cd lcu-wsl-omp
./scripts/refresh-wsl-omp.sh
```

LCU runs the registered Store app **in place**. Windows must allow its bundled Node to run. LCU keeps the host, inventory and a small installer ZIP with its checksum. It does not copy the entire Codex app.

### Verify the installation

Restart OMP and check that both `js` and `js_reset` appear:

```sh
omp render-system --tool js --tool js_reset
```

Chrome mode is enabled. Install and authorize the official Chrome extension separately. The manager does not change browser permissions or grant app approvals.

## Updates

| What changed? | What to do |
| --- | --- |
| Microsoft Store updated Codex | [Start OMP normally](#after-a-codex-store-update). |
| LCU published a new release | [Run `--update`](#update-lcu). |
| This repository changed, or you still use a private Codex copy | [Update the manager](#update-the-manager-or-migrate-a-private-copy). |

### After a Codex Store update

On startup, OMP checks the registered Codex version and actual installation path before connecting to LCU. If either changed, the bridge verifies the cached ZIP and rebuilds the host locally. It does not contact GitHub or npm. The first launch may take longer. Concurrent launches share a lock so only one rebuild runs.

Start through OMP or this manager. Running the generated `lcu.cmd` directly bypasses the check. `omp usage --json` skips the check and does not open a Computer Use session.

### Update LCU

Install and authenticate the [GitHub CLI](https://cli.github.com/) in WSL. Close active LCU sessions, then run this from the repository directory:

```sh
./scripts/refresh-wsl-omp.sh --update
```

`--update` selects the latest stable upstream release and refuses downgrades. If the installed version is current and its Store installer cache is valid, it skips the build and refreshes the profile link. Otherwise it builds LCU, runs the Windows checks and verifies both MCP tools. Restart OMP and [verify the installation](#verify-the-installation).

If validation fails, the manager restores the previous launcher and release selection. It cannot recover an old Store package that Windows removed. If the Store app is missing, reinstall it first. If the host layout is incompatible, a newer LCU release may be required.

### Update the manager or migrate a private copy

From the repository directory on `main`, pull the scripts and [update LCU](#update-lcu) in one step:

```sh
git pull --ff-only && ./scripts/refresh-wsl-omp.sh --update
```

This switches a private installation to the Store app even if the LCU version has not changed. The old copy stays on disk until you [verify the installation](#verify-the-installation) and [run `--prune`](#manage-profiles-and-disk-space).

## Manage profiles and disk space

```sh
# Link another OMP profile without fetching LCU.
OMP_PROFILE=work ./scripts/refresh-wsl-omp.sh --link-only

# Check the Windows runtime, including window enumeration.
./scripts/refresh-wsl-omp.sh --doctor

# After checking the update, close all LCU sessions before reclaiming disk space.
./scripts/refresh-wsl-omp.sh --prune
```

Profiles share the Windows runtime and `%LOCALAPPDATA%\LCU-OMP-WSL\codex-home`. Each has its own plugin link. Re-link other profiles after an LCU upgrade to use the matching adapter.

Cleanup is explicit: `--prune` keeps the current Windows release and removes obsolete private copies. It skips WSL adapters still referenced by any profile in `~/.local/share/lcu/omp`. It does not remove the Store app, Codex home or browser data.

## Source builds

Upstream does not publish a Windows ZIP yet. [The build script](scripts/build-windows.sh) defaults to a known release tag. It applies the pinned [Windows CLI getter fix](https://github.com/amontlabs/lcu/pull/111) and [Store installation support](https://github.com/CandySunPlus/lcu-wsl-omp/commit/41975ddf61403fd0a789ca90e67b32f1674b9dda) when absent. If upstream changes conflict with these patches, the build stops before installation.

Run `node --test tests/*.test.mjs` for the local safety checks. `bash scripts/build-windows.sh "$(mktemp -d)"` builds and verifies the Windows ZIP without installing anything. Keep installation and desktop checks in a disposable Windows/WSL environment.
