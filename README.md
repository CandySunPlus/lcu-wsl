# LCU for WSL

English | [简体中文](README.zh-CN.md) | [Architecture and update sequence (中文)](docs/architecture.md)

Use the Windows desktop from Oh My Pi (OMP), Antigravity CLI (`agy`) or another stdio MCP client in WSL. Clients share one Windows [LCU](https://github.com/amontlabs/lcu) installation, not a running MCP connection. LCU supplies the adapters, transport and host. Windows support is experimental. Independent sessions can still interfere on the same desktop.

## Install once

Use Windows 11 x64 with the official `OpenAI.Codex` Store app installed for your account. Windows must allow the bundled Node executable to run. In WSL, enable Windows interop, mount the system drive at `/mnt/c`, and install Git, Python 3.12+, Node 22.15+, npm, `tar`, `flock` and `sha256sum`. Build access to GitHub and npm is required. You only need the clients you use.

```sh
git clone https://github.com/CandySunPlus/lcu-wsl.git
cd lcu-wsl
./bin/lcu-wsl install
```

Run as your normal WSL account. `install` builds the pinned release without registering any agent. `install` and `update` create `~/.local/bin/lcu-wsl` if missing, without replacing existing files or links or editing shell profiles. If `~/.local/bin` is on PATH and the name is free, use `lcu-wsl` directly. Otherwise use `~/.local/share/lcu/wsl/bin/lcu-wsl`. Node must be available to your client.

### Upgrade an existing installation

Close all LCU sessions. From the updated checkout, run `./bin/lcu-wsl update` instead of `install`. It moves `~/.local/share/lcu/omp-wsl` to `~/.local/share/lcu/wsl` and `%LOCALAPPDATA%\LCU-OMP-WSL` to `%LOCALAPPDATA%\LCU-WSL`, including the isolated `codex-home`, cached ZIP and releases. No Store app or browser permissions are changed. If both names exist on either side, the command stops rather than merging them.

The current OMP profile and agy are relinked automatically when their registrations match the old managed entries. Before restarting other OMP profiles, run `OMP_PROFILE=work ./bin/lcu-wsl update` once per profile. For externally managed MCP settings, use `./bin/lcu-wsl setup --agent mcp` to get the new absolute command and keep your existing arguments.

## Connect clients

### Oh My Pi

```sh
lcu-wsl setup --agent omp
# Optional: link another profile separately.
OMP_PROFILE=work lcu-wsl setup --agent omp
```

Restart OMP. Check `omp render-system --tool js --tool js_reset`. The native plugin prepares the Store host before connecting; `omp usage --json` skips that work.

### Antigravity CLI

```sh
lcu-wsl setup --agent agy
```

Restart agy. The [upstream relay and hooks](https://github.com/amontlabs/lcu/blob/v0.18.0/docs/ADAPTERS.md#antigravity) run in WSL. Setup registers `lcu` in `~/.gemini/config/mcp_config.json` and `~/.gemini/config/hooks.json`, shared by Antigravity CLI, App and IDE. It refuses conflicting entries. Do not also register the generic server in the same client.

### Other MCP clients

```sh
lcu-wsl setup --agent mcp
```

Merge the printed JSON into your client's MCP settings. It runs `lcu-wsl mcp` using an absolute path. No client file is edited. For Chrome, change `args` to `["mcp", "--chrome"]`. The [generic relay](https://github.com/amontlabs/lcu/blob/v0.18.0/docs/ADAPTERS.md#plain-mcp-clients-lcu-mcp) treats the connection as one turn by default. Use a client that passes initialization instructions and supports MCP form elicitation.

**Permissions:** OMP and agy request Chrome mode. Install and authorize the official extension separately. Setup never grants app or site access. Some agy versions cancel approval forms. If a prompt cannot be shown, access may fail even when both tools are listed. Use a client that can show it; do not bypass approvals. Real Windows desktop interaction with these WSL relays is not verified.

## Manage the shared installation

```sh
lcu-wsl status                 # installed build, patches and client links
lcu-wsl doctor                 # MCP handshake and Windows readiness
lcu-wsl doctor --agent agy     # also check registration (omp or agy)
lcu-wsl doctor --agent mcp     # check through the generic relay
lcu-wsl unlink --agent agy     # or omp for the current profile
lcu-wsl update                 # latest stable LCU; requires authenticated gh
lcu-wsl update --rebuild       # force a fresh build, still refuse downgrades
lcu-wsl prune                  # close all LCU sessions first
```

Remove generic MCP entries in the client itself. `status` cannot see those registrations. Diagnostics do not approve apps or prove that the client can display prompts.

- **Store change:** start the client normally. Before launching Windows, the bridge checks the actual app version and path. A shared lock serializes offline host refresh from the verified cached ZIP. Running `lcu.cmd` directly bypasses this. If needed, run `doctor` first to avoid a client startup timeout.
- **LCU change:** close sessions, run `update`, then restart clients. No repeat `setup` is needed. OMP and agy follow the stable `current` link; generic MCP resolves the selected release on launch. For each additional profile with an old version-specific link, run `OMP_PROFILE=work lcu-wsl update` once with its profile name. Unlinked and custom registrations are not re-created.
- **Recovery:** failed host or adapter validation keeps the previous link and restores the Windows selectors. This cannot restore a removed Store app. If a client migration fails after publication, resolve the error and repeat `update`; successful registrations remain in place.
- **Manager change:** run `git pull --ff-only && ./bin/lcu-wsl update` in the checkout.
- **Cleanup:** `prune` keeps the current Windows release and WSL adapters referenced by OMP packages or Antigravity configuration. It leaves the Store app, Codex home and browser data alone.

## Source builds and checks

`status` reports the installed upstream tag and commit, build fingerprint and each patch (`applied` or `included` in the source already). The record travels with the cached ZIP across offline Store refreshes. An older installation without a record reports unknown provenance; the next `update` rebuilds it once.

To use a reviewed fork fix before an upstream release, edit [the ordered patch list](scripts/patches.json) in the checkout, then run `./bin/lcu-wsl update`. Give each entry a purpose, GitHub repository, full commit SHA and literal file markers under `contains`. All markers must be present to skip the patch, and all must be present after applying it. Changes to pins, order or markers trigger a rebuild even at the same LCU version. The installed command uses its own copy of the list, not uninstalled edits in your checkout.

[The build script](scripts/build-windows.sh) applies the pinned [Windows CLI getter fix](https://github.com/amontlabs/lcu/pull/111), [inlined native-pipe host fix](https://github.com/amontlabs/lcu/pull/116) and [Store installation support](https://github.com/CandySunPlus/lcu-wsl/commit/41975ddf61403fd0a789ca90e67b32f1674b9dda) when absent. Conflicts stop the build before installation.

Run `node --test tests/*.test.mjs` for safety checks. To include isolated integration tests, install OMP and set `LCU_UPSTREAM` to a v0.18.0 LCU checkout with `npm ci --prefix adapters` completed there. `bash scripts/build-windows.sh "$(mktemp -d)"` builds and verifies the Windows ZIP without installation. Only exercise installation, cleanup and desktop checks in a disposable Windows/WSL environment.
