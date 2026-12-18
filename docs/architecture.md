# LCU for WSL：架构与更新时序

OMP、Antigravity CLI（agy）和通用 MCP 客户端共用一份 Windows LCU 安装。每个客户端独立启动宿主，不共享 MCP 连接，但同时操作同一桌面仍可能互相干扰。

## 运行架构

[![OMP 和 agy 通过 current 加载适配器，通用 MCP 按版本选择缓存，三者通过 stdio 访问 Windows 宿主](architecture.svg)](architecture.svg)

- **OMP**：当前配置的插件从 `~/.local/share/lcu/wsl/current` 加载适配器。连接前执行 `prepare`，避免把商店更新耗时算入 MCP 握手。
- **agy**：Relay 和生命周期 Hooks 都通过 `current` 加载，更新时不必逐个修改配置路径。
- **通用 MCP**：客户端只注册 `lcu-wsl mcp`，启动时按 Windows 当前版本选择缓存，不依赖客户端配置迁移。

Windows 的 `%LOCALAPPDATA%\LCU-WSL\current.json` 由上游安装器维护。启动前会检查 Store 包的版本和位置，发生变化时校验缓存 ZIP 并离线适配。刷新锁只保护更新与版本选择，不占用整个 MCP 会话。

## 更新时序

关闭使用 LCU 的会话，在仓库目录运行以下命令，成功后重启客户端：

```sh
git pull --ff-only && ./bin/lcu-wsl update
```

[![更新管理器校验新宿主和适配器，失败时恢复旧选择，成功时原子切换 current 并迁移受管注册](architecture-update.svg)](architecture-update.svg)

**何时重建？** 上图展示重建路径。稳定版标签或[补丁清单](../scripts/patches.json)的顺序、提交、检测条件变化，或构建记录缺失、缓存损坏时，管理器会重新构建。`--rebuild` 可强制重建，但不会降级。无需重建时仍检查稳定入口和旧注册。

**目录迁移。** `update` 在刷新锁内检查旧安装和活动会话。旧目录 `omp-wsl` 和 `LCU-OMP-WSL` 在各自文件系统内改名，Windows 的独立 `codex-home` 随目录保留。若新旧目录并存则停止；发布前验证失败会撤销本次目录移动。迁移不依赖版本变化。

**命令与客户端入口。** `install` 和 `update` 会将 `~/.local/bin/lcu-wsl` 链接到已安装的启动器，保留已有文件和链接，不改 Shell 配置。只自动迁移当前 OMP 配置和完整匹配的 agy 注册，不重新接入已解绑的客户端。其他旧 OMP 配置需各运行一次 `OMP_PROFILE=work ./bin/lcu-wsl update`。外部客户端保存的旧绝对路径需[按升级说明修改](../README.zh-CN.md#已有安装如何迁移)。此后更新无需重复 `setup`。

**失败如何恢复？** 新宿主或适配器校验失败时保留 WSL 旧链接，恢复 Windows 启动器与版本选择，但不能恢复商店已删除的应用。若发布后某个客户端迁移失败，修复原因后重跑 `update`，其他已成功的注册不受影响。

用 `lcu-wsl status` 查看构建来源和关联状态，用 `lcu-wsl doctor` 检查宿主与工具。参见[使用说明](../README.zh-CN.md)或[单文件 HTML 版](architecture.html)（下载后打开）。
