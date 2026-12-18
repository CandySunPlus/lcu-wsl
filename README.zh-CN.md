# 在 WSL 的 Oh My Pi 中使用 LCU

[English](README.md) | 简体中文

在 Windows 上运行 [LCU](https://github.com/amontlabs/lcu)，让 WSL 里的 Oh My Pi（OMP）可以调用它的电脑操作工具。本仓库只负责安装 LCU 并将插件关联到 OMP 配置，不包含 LCU、Codex 或独立的 MCP 实现。

## 安装或更新

- **Windows**：使用 Windows 11 x64，以当前用户身份从 Microsoft Store 安装官方 `OpenAI.Codex` 应用。LCU 上游对 Windows 的支持仍处于实验阶段。
- **WSL**：启用 Windows 互操作，将系统盘挂载到 `/mnt/c`，并安装 OMP、Git、Python 3.12+、Node 22.15+、npm、`tar`、`flock` 和 `sha256sum`。构建时需要访问 GitHub 和 npm。

**首次安装**时，先关闭其他正在使用 LCU 的会话，再以普通 WSL 用户身份执行以下命令。不带参数的脚本始终构建仓库指定的 LCU 版本。如果已经安装，请[使用 `--update` 更新](#更新-lcu)。

```sh
git clone https://github.com/CandySunPlus/lcu-wsl-omp.git
cd lcu-wsl-omp
./scripts/refresh-wsl-omp.sh
```

LCU 直接使用商店版 Codex。Windows 必须允许执行 Codex 自带的 Node。LCU 会缓存自己的 ZIP 安装包和校验值，供之后离线更新宿主程序使用。

### 验证安装

重启 OMP，执行以下命令，确认输出中同时出现 `js` 和 `js_reset`：

```sh
omp render-system --tool js --tool js_reset
```

默认启用 Chrome 模式。请另行安装并授权官方 Chrome 扩展。管理脚本不会更改浏览器权限，也不会代你批准应用访问请求。

## 更新

| 更新了什么？ | 需要做什么？ |
| --- | --- |
| Microsoft Store 更新了 Codex | [正常启动 OMP](#商店版-codex-更新后)。 |
| LCU 上游发布了新版本 | [执行 `--update`](#更新-lcu)。 |
| 本仓库的脚本有更新 | [更新管理脚本](#更新管理脚本)。 |

### 商店版 Codex 更新后

OMP 每次启动时，都会在连接 LCU 前检查商店版 Codex 的版本和实际安装路径。只要其中一项发生变化，适配器就会校验缓存的 ZIP 安装包，并在本机重新构建宿主程序。这个过程不需要访问 GitHub 或 npm。更新后首次启动可能耗时较长。即使同时启动多个 OMP 会话，也只会构建一次。

请通过 OMP 或管理脚本启动 LCU。直接运行生成的 `lcu.cmd` 会跳过检查。查询用量的命令 `omp usage --json` 也会跳过检查，不会启动电脑操作会话。

### 更新 LCU

先在 WSL 中安装并登录 [GitHub CLI](https://cli.github.com/)。关闭正在使用 LCU 的会话，然后在仓库目录中执行：

```sh
./scripts/refresh-wsl-omp.sh --update
```

`--update` 会选择上游最新稳定版，不会降级。如果当前已经是最新版，且缓存的 LCU 安装包校验通过，脚本会跳过构建，重新关联当前 OMP 配置。否则，脚本会构建 LCU、运行 Windows 相关检查，并验证两个 MCP 工具。完成后重启 OMP 并[验证安装](#验证安装)。

如果验证失败，脚本会恢复原来的启动器和 LCU 版本选择，但无法恢复 Windows 已移除的旧版商店应用。如果商店版 Codex 已被卸载，请先重新安装。如果宿主程序的文件布局不兼容，可能需要更新版本的 LCU。

### 更新管理脚本

在仓库的 `main` 分支上执行以下命令，一次完成脚本更新和 [LCU 更新](#更新-lcu)：

```sh
git pull --ff-only && ./scripts/refresh-wsl-omp.sh --update
```

## 管理 OMP 配置和磁盘空间

```sh
# 关联另一个 OMP 配置，不重新下载 LCU。
OMP_PROFILE=work ./scripts/refresh-wsl-omp.sh --link-only

# 检查 Windows 运行环境，包括能否列出窗口。
./scripts/refresh-wsl-omp.sh --doctor

# 确认更新正常后，关闭所有 LCU 会话，再清理旧版本。
./scripts/refresh-wsl-omp.sh --prune
```

所有 OMP 配置共用 Windows 运行环境和 `%LOCALAPPDATA%\LCU-OMP-WSL\codex-home`，但各自独立关联插件。升级 LCU 后，请用 `--link-only` 重新关联其他配置，确保适配器版本匹配。

旧版 LCU 会保留在磁盘上，直到你执行 `--prune`。清理时会保留当前 Windows 版本的 LCU，以及 `~/.local/share/lcu/omp` 下各配置仍在引用的 WSL 适配器。商店版 Codex、Codex 主目录和浏览器数据不受影响。

## 从源码构建

上游尚未发布 Windows ZIP 安装包。[构建脚本](scripts/build-windows.sh) 默认使用指定的发行版标签。如果该版本缺少 [Windows CLI 路径获取修复](https://github.com/amontlabs/lcu/pull/111)、[内联 native-pipe 宿主修复](https://github.com/amontlabs/lcu/pull/116)或[商店版安装支持](https://github.com/CandySunPlus/lcu-wsl-omp/commit/41975ddf61403fd0a789ca90e67b32f1674b9dda)，脚本会应用相应的固定补丁。如果补丁与上游代码冲突，构建会在安装前停止。

执行 `node --test tests/*.test.mjs` 运行本地安全检查。执行 `bash scripts/build-windows.sh "$(mktemp -d)"` 只构建并校验 Windows ZIP 安装包，不执行安装。请在可随时丢弃的 Windows/WSL 测试环境中验证安装流程和桌面操作。
