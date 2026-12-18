# 在 WSL 中使用 LCU

[English](README.md) | 简体中文 | [架构与更新时序图](docs/architecture.md)

让 WSL 里的 Oh My Pi（OMP）、Antigravity CLI（`agy`）和其他 stdio MCP 客户端操作 Windows 桌面。只需安装一份 Windows [LCU](https://github.com/amontlabs/lcu)，各客户端独立启动 MCP 连接。适配器、传输和宿主均由上游提供。Windows 支持仍属实验性质。会话虽然独立，但同时操作同一桌面仍可能互相干扰。

## 安装一次

- **Windows 11 x64**：当前用户已从 Microsoft Store 安装官方 `OpenAI.Codex` 应用，并允许执行应用自带的 Node。
- **WSL**：启用 Windows 互操作，系统盘挂载到 `/mnt/c`。安装 Git、Python 3.12+、Node 22.15+、npm、`tar`、`flock` 和 `sha256sum`。构建时需要访问 GitHub 和 npm。只需安装自己使用的客户端，不强制安装 OMP。

```sh
git clone https://github.com/CandySunPlus/lcu-wsl.git
cd lcu-wsl
./bin/lcu-wsl install
```

以普通 WSL 用户身份执行。`install` 构建指定版本，不注册任何客户端。`install` 和 `update` 会自动补齐 `~/.local/bin/lcu-wsl` 软链接，不覆盖已有文件或链接，也不修改 Shell 配置。若 `~/.local/bin` 已在 PATH 中且没有同名冲突，直接使用 `lcu-wsl` 即可；否则可用 `~/.local/share/lcu/wsl/bin/lcu-wsl`。客户端运行环境需要能执行 Node。

### 已有安装如何迁移

关闭所有 LCU 会话，在更新后的仓库中执行 `./bin/lcu-wsl update`，不要重新 `install`。命令会将 `~/.local/share/lcu/omp-wsl` 移到 `~/.local/share/lcu/wsl`，将 `%LOCALAPPDATA%\LCU-OMP-WSL` 移到 `%LOCALAPPDATA%\LCU-WSL`。独立的 `codex-home`、缓存 ZIP 和历史版本随目录保留，不改商店应用或浏览器权限。任一端新旧目录同时存在时，命令会停止，不会合并或覆盖。

当前 OMP 配置和 agy 的受管注册自动迁移。其他 OMP 配置请在重新启动前分别执行一次 `OMP_PROFILE=work ./bin/lcu-wsl update`。若通用 MCP 客户端保存了旧绝对路径，执行 `./bin/lcu-wsl setup --agent mcp` 获取新命令，只替换 `command`，保留原参数。

## 接入客户端

### Oh My Pi

```sh
lcu-wsl setup --agent omp
# 可选：单独关联另一个配置
OMP_PROFILE=work lcu-wsl setup --agent omp
```

重启 OMP，执行 `omp render-system --tool js --tool js_reset` 检查工具。原生插件会在建立连接前检查商店宿主；`omp usage --json` 跳过此过程。

### Antigravity CLI

```sh
lcu-wsl setup --agent agy
```

重启 agy。[上游 Relay 和生命周期钩子](https://github.com/amontlabs/lcu/blob/v0.17.2/docs/ADAPTERS.md#antigravity)在 WSL 运行。命令会在 `~/.gemini/config/mcp_config.json` 和 `~/.gemini/config/hooks.json` 注册 `lcu`，遇到冲突则停止。Antigravity CLI、App 和 IDE 共用这些配置。不要在同一客户端重复注册通用 MCP。

### 其他 MCP 客户端

```sh
lcu-wsl setup --agent mcp
```

将输出的 JSON 合并到客户端 MCP 配置中。它使用绝对路径执行 `lcu-wsl mcp`，不会自动修改客户端文件。需要 Chrome 时，将 `args` 改成 `["mcp", "--chrome"]`。[通用 Relay](https://github.com/amontlabs/lcu/blob/v0.17.2/docs/ADAPTERS.md#plain-mcp-clients-lcu-mcp) 默认将整个连接视为一轮。请选择能传递初始化指令并支持 MCP 表单授权的客户端。

**授权限制**：OMP 和 agy 默认启用 Chrome 模式，需另行安装并授权官方扩展。管理器不会批准应用或站点访问。部分 agy 版本会取消授权表单，因此即使工具可见，操作仍可能失败。请换用能正常显示授权请求的客户端，不要绕过授权。尚未验证这两种 WSL Relay 对真实 Windows 桌面的操作。

## 维护共享安装

```sh
lcu-wsl status                 # 已安装的构建来源、补丁和客户端关联
lcu-wsl doctor                 # MCP 握手及 Windows 就绪检查
lcu-wsl doctor --agent agy     # 额外检查客户端注册，也可指定 omp
lcu-wsl doctor --agent mcp     # 通过通用 Relay 检查工具
lcu-wsl unlink --agent agy     # 指定 omp 则解除当前 OMP 配置的关联
lcu-wsl update                 # 最新稳定版 LCU，需安装并登录 gh
lcu-wsl update --rebuild       # 强制重新构建，仍然拒绝降级
lcu-wsl prune                  # 先关闭所有 LCU 会话
```

通用 MCP 配置由客户端自行管理和删除，`status` 无法列出这些注册。诊断不会批准应用访问，也不能证明客户端可以显示授权表单。

- **商店更新**：正常启动客户端即可。启动 Windows 宿主前会检查应用版本和实际路径。若有变化，使用共享锁和校验过的 ZIP 离线适配。直接运行 `lcu.cmd` 会跳过检查。为避免首次启动超时，可以提前运行 `doctor`。
- **LCU 更新**：关闭会话，运行 `update` 后重启客户端，不必重复 `setup`。OMP 和 agy 通过 `current` 跟随新版本；通用 MCP 启动时自动选择当前版本。其他仍绑定旧版本的 OMP 配置需分别执行一次 `OMP_PROFILE=work lcu-wsl update`，将 `work` 换成对应配置名。更新不会重新注册已解绑或自定义的入口。
- **失败恢复**：宿主或适配器校验失败时保留旧链接，恢复 Windows 版本选择，但无法恢复已被商店移除的应用。若版本发布后某个客户端迁移报错，解决问题后再次运行 `update` 即可，已成功的注册不受影响。
- **管理器更新**：在仓库中执行 `git pull --ff-only && ./bin/lcu-wsl update`。
- **清理**：`prune` 保留当前 Windows 版本及 OMP 插件包或 Antigravity 配置仍引用的 WSL 适配器。不修改商店应用、Codex 主目录或浏览器数据。

## 从源码构建与检查

`status` 显示已安装的上游版本和提交、构建指纹以及每项补丁的结果：`applied` 表示此次构建应用了补丁，`included` 表示源码已包含修复。商店离线适配时随缓存 ZIP 保留原始记录。没有记录的旧安装会显示来源未知，下次 `update` 会重建一次。

如需在上游发版前使用 Fork 修复，在仓库中编辑[有序补丁清单](scripts/patches.json)，再执行 `./bin/lcu-wsl update`。每项填写用途、GitHub 仓库、完整提交 SHA 和 `contains` 中各文件应包含的文本。全部标志已存在时跳过补丁，应用后也会检查全部标志。即使 LCU 版本相同，更换提交、调整顺序或修改标志都会触发重建。已安装的命令使用自己的清单副本，不会读取仓库中尚未安装的改动。

[构建脚本](scripts/build-windows.sh)按需应用固定的 [Windows CLI 路径获取修复](https://github.com/amontlabs/lcu/pull/111)、[内联 native-pipe 宿主修复](https://github.com/amontlabs/lcu/pull/116)和[商店版安装支持](https://github.com/CandySunPlus/lcu-wsl/commit/41975ddf61403fd0a789ca90e67b32f1674b9dda)。补丁冲突时会在安装前停止。

执行 `node --test tests/*.test.mjs` 运行安全检查。如需包含隔离集成测试，安装 OMP，将 `LCU_UPSTREAM` 设为上游 v0.17.2 源码目录，并在该目录执行 `npm ci --prefix adapters`。`bash scripts/build-windows.sh "$(mktemp -d)"` 仅构建和校验 Windows ZIP，不执行安装。安装、清理和桌面操作只应在可丢弃的 Windows/WSL 环境中验证。
