# `mainuse` 分支差异说明与版本更新日志

本文档用于长期维护个人主用分支 **`mainuse`** 与上游跟踪分支 **`main`** 之间的完整功能差异、文件变更清单以及随版本迭代的更新记录。

> **分支定位（双轨并行）：**
> - `main`：严格保持与上游一致，仅用于追更上游新版本，或整理准备向原版提交的纯净特性。
> - `mainuse`：个人主用稳定分支，在 `main` 的最新能力基础上保留并持续维护个人定制功能（OpenList 深度联动、播放接管、双栏管理与影视工具等）。

---

## 一、`mainuse` 相对 `main` 的全部核心差异

### 1. OpenList 服务端配置与后端代理网关
- **配置持久化**：在 `config/app.toml` 中新增 `[openlist]` 配置段（`backend/src/config/openlist.rs`），支持通过系统设置页「OpenList 联动设置」可视化配置：
  - 基础连接（`enabled`、`baseUrl`、`username`、`password` 脱敏与自动保留）
  - 多账号挂载点映射表 `accounts`（支持按百度 UID 或用户名映射 `{ mount, root, base }`，及 `autoMountByUsername` 自动推导与 `fallbackMount` 兜底）
  - 跨平台播放器配置（`desktopScheme`、`androidPackage`、`iosScheme`）
  - 接管策略（`takeoverMode: off | observe | on`、`crossAccountDeleteTakeover`）
- **后端统一代理**：在 `backend/src/server/handlers/openlist.rs` 实现 8 个路由（均需 Web 认证）：
  - `GET/PUT /api/v1/config/openlist`：读写并原子保存 `[openlist]` 配置
  - `POST /api/v1/openlist/test`：测试连接与账号凭据
  - `POST /api/v1/openlist/refresh`：强制刷新 OpenList 目录缓存
  - `POST /api/v1/openlist/execute`：代理执行 `mkdir` / `rename` / `delete` / `move` / `copy`（内置 401 自动重登与 `not found` 刷缓存重试）
  - `POST /api/v1/openlist/fs/call`：通用 `/api/fs/*` 与 `/api/public/*` 安全代理（防路径穿越）
  - `POST /api/v1/openlist/tmdb/proxy`：TMDB API 服务端代理（解决前端跨域及网络访问问题）
  - `POST /api/v1/openlist/space`：查询当前挂载存储驱动与总/已用/剩余空间

### 2. 文件操作与跨账号删除接管（`OL·关闭` / `OL·观察` / `OL·接管`）
- **顶栏快捷切换胶囊**：在 `MainLayout.vue` 顶栏右侧显示 `OL·关闭` / `OL·观察` / `OL·接管` 状态标签，点击即可一键循环切换并持久化保存。
- **同盘写操作接管**（`frontend/src/utils/openlistTakeover.ts`）：拦截 `createFolder`、`renameFile`、`deleteFiles`、`copyFiles`、`moveFiles`：
  - `off`：全部走 BaiduPCS 原生接口
  - `observe`：弹窗提示该操作可由 OpenList 接管，但仍走原生执行（便于安全验证映射）
  - `on`：优先通过 `/openlist/execute` 由 OpenList 执行；遇到“移动/复制同时重命名”或“未映射账号”自动回退原生；OpenList 执行失败时弹窗允许一键改用原生重试
- **跨账号移动删源接管**（`backend/src/cross_account/mod.rs`）：开启接管模式且开启 `crossAccountDeleteTakeover` 时，跨账号移动完成核对后的「删除源文件」优先走 OpenList 删除，失败自动回退原生。

### 3. 音视频播放接管、多端播放器、自动字幕与剧集连播
> 与上游 `v2.5.0` 新增的原生在线播放（`stream` + `FilePreviewDialog`）形成互补协同：

- **播放接管规则**（`frontend/src/composables/useOpenListPlayback.ts`）：
  - **接管模式（`on`）+ 未加密网盘音视频**：双击文件、移动端点击或右键点击「播放 (OpenList)」，直接通过 OpenList 直链唤起本地/外部播放器（不消耗 BaiduPCS 服务器中转带宽），并在右键菜单保留「内置预览 (BaiduPCS)」作为备用入口。
  - **观察模式（`observe`）**：弹出可接管提示后，仍使用原生内置播放器打开。
  - **关闭模式（`off`）或未启用 OpenList**：完全使用原版 `FilePreviewDialog`。
  - **能力边界自动兜底**：**加密文件（`.dat`）**、**非音视频文件（图片 / PDF / 文本）**、**本地已下载文件**以及**未配置挂载点的账号**自动走原生 `FilePreviewDialog`，确保加密边下边解、文本/图片/PDF 预览不受影响。
  - **搜索模式兼容**：搜索结果中按文件实际所在目录（`dirname(file.path)`）拼装 OpenList 直链与字幕候选列表。
- **多端播放器唤起**（`launchMpv` + `AndroidPlayerChooserModal.vue`）：
  - **桌面端（Windows / macOS / Linux）**：替换协议为 `desktopScheme`（默认 `mpvpcs://`），并自动将同目录匹配字幕以 `?sub=...` 附带给本地协议处理脚本。
  - **Android 端**：支持配置指定包名直达（如 `is.xyz.mpv`、`org.videolan.vlc`），留空时每次打开前弹出网页端播放器选择窗口（附带 `S.subtitles_location` 字幕参数，兼容 Firefox / Via / Brave）。
  - **iOS 端**：支持 `vlc` / `infuse` / `nplayer-https` / `vidhub` / `fileball` 或自定义 Scheme（`vlc` / `infuse` 自动附带 `&sub=`）。
- **Jellyfin 规范自动字幕匹配**（`findMatchingSubtitles`）：自动匹配同目录同名或以 `视频基名.` 开头的 `.srt` / `.ass` / `.ssa` / `.vtt` / `.sub` / `.idx` / `.sup`，并将中文标识字幕排在首位。
- **悬浮剧集连播控制栏**（`EpisodePlayerBar.vue`）：识别显式集数（`S01E05`、`第5集`、`EP05`）及位置数字序列（如 `198_4K.mkv`），在右下角提供上一集、下一集、复制直链、重新唤起操作。

### 4. OpenList 双栏文件管理面板与影视整理套件
- 详见专项说明文档：[openlist-dualpanel-guide.md](./openlist-dualpanel-guide.md)（`OpenListDualPaneModal.vue`）：
  - PC 左右双栏 / 移动端 A·B Tab 切换浏览、跨栏复制/移动、实时容量条展示
  - 按名称/时间/大小升降序记忆、正则/关键字/前 N 项筛选、扩展名标签快选
  - **批量重命名**（正则替换 / 顺序编号 / 查找替换，改前预览）
  - **智能影视重命名**（季/集自动识别、拖拽排序、行内铅笔编辑、重复/跳号预警、字幕标签保留）
  - **TMDB 智能刮削**（中英文检索、IMDb 关联、豆瓣/IMDb/TMDB 外链、4 种标准命名一键应用）

### 5. 构建与发布工作流差异
- 移除 Docker 构建与编排文件（分支专注于纯二进制 + 前端静态资源部署）。
- 新增 `.github/workflows/build-frontend.yml`：独立快速构建前端并输出 `frontend-dist.zip`。
- 修改 `.github/workflows/release-binaries.yml`：改为纯二进制 + 前端打包发布，使用 `cargo-zigbuild` 构建 Linux musl（amd64/arm64），并新增 **`windows-arm64`**（`aarch64-pc-windows-msvc`）发布目标。

---

## 二、相对 `main` 的文件变更清单

### 新增文件
| 类别 | 文件路径 | 说明 |
| :--- | :--- | :--- |
| 后端配置 | `backend/src/config/openlist.rs` | `OpenListConfig` 与 `OpenListAccountMapping` 定义与默认值 |
| 后端接口 | `backend/src/server/handlers/openlist.rs` | OpenList 配置读写、连接测试、刷新、操作接管、FS 代理、TMDB 代理与空间查询 |
| 前端类型 | `frontend/src/types/openlist.ts` | OpenList 配置、空间信息与操作请求 TS 类型 |
| 前端状态 | `frontend/src/stores/openlist.ts` | `useOpenListStore`（后端配置加载/保存与接管模式循环切换） |
| 前端逻辑 | `frontend/src/composables/useOpenListPlayback.ts` | 网盘播放接管分流、直链字幕关联、搜索目录解析与剧集连播控制 |
| 前端工具 | `frontend/src/utils/openlist.ts` | 挂载映射解析、直链生成、多端唤起、字幕匹配、剧集算法、OpenList API 封装 |
| 前端工具 | `frontend/src/utils/openlistTakeover.ts` | `mkdir`/`rename`/`delete`/`move`/`copy` 统一接管拦截层 |
| 前端工具 | `frontend/src/utils/androidPlayer.ts` | Android 播放器预设、Intent URL 构造与选择器弹窗状态 |
| 前端组件 | `frontend/src/components/AndroidPlayerChooserModal.vue` | Android 播放前播放器选择弹窗 |
| 前端组件 | `frontend/src/components/EpisodePlayerBar.vue` | 右下角悬浮剧集连播控制栏 |
| 前端组件 | `frontend/src/components/OpenListDualPaneModal.vue` | OpenList 双栏文件管理与影视工具弹窗 |
| 前端设置 | `frontend/src/components/settings/OpenListSettingsSection.vue` | 系统设置页「OpenList 联动设置」表单 |
| 前端测试 | `frontend/src/composables/__tests__/useOpenListPlayback.test.ts` | 播放接管与搜索模式分流单元测试 |
| 工作流 | `.github/workflows/build-frontend.yml` | 前端独立构建工作流 |
| 文档 | `docs/openlist-dualpanel-guide.md` | OpenList 与双栏管理功能专项指南 |
| 文档 | `docs/mainuse-changelog.md` | 本文档（`mainuse` 相对 `main` 的全量差异与版本更新日志） |

### 修改 / 移除文件
| 状态 | 文件路径 | 差异说明 |
| :--- | :--- | :--- |
| 修改 | `backend/src/config/mod.rs` | 注册 `openlist` 模块并在 `AppConfig` 中保留 `openlist` 字段（同时保留上游 `stream`） |
| 修改 | `backend/src/cross_account/mod.rs` | 跨账号移动删除源文件支持接入 OpenList 接管模式 |
| 修改 | `backend/src/lib.rs` | 导出 `OpenListConfig`、`OpenListAccountMapping` |
| 修改 | `backend/src/main.rs` | 注册 `/config/openlist` 与 `/openlist/*` 系列路由 |
| 修改 | `backend/src/server/handlers/mod.rs` | 注册 `openlist` 处理器模块 |
| 修改 | `backend/src/server/handlers/config.rs` | `PUT /api/v1/config` 时保留 `openlist` 段不被覆盖 |
| 修改 | `config/app.toml.example` | 补充 `[openlist]` 配置示例 |
| 修改 | `frontend/src/App.vue` | 全局挂载 `AndroidPlayerChooserModal` |
| 修改 | `frontend/src/api/config.ts` | 新增 OpenList 相关后端 API 调用函数 |
| 修改 | `frontend/src/api/file.ts` | 为原生文件写操作接入 `handleTakeoverOperation` |
| 修改 | `frontend/src/components/CrossAccountTransferDialog.vue` | 移动模式开启删源接管时展示对应提示 |
| 修改 | `frontend/src/layouts/MainLayout.vue` | 顶栏增加 `OL·关闭`/`OL·观察`/`OL·接管` 快捷切换标签 |
| 修改 | `frontend/src/views/FilesView.vue` | 集成 OpenList 工具栏按钮、双栏入口、右键菜单、剧集连播栏及播放接管分流 |
| 修改 | `frontend/src/views/SettingsView.vue` | 集成 `OpenListSettingsSection` 与导航锚点 |
| 修改 | `frontend/src/components/__tests__/CrossAccountTransferDialog.test.ts` | Mock `useOpenListStore` 以适配组件测试 |
| 修改 | `frontend/src/views/__tests__/FilesView.test.ts` | Mock `useOpenListStore` |
| 修改 | `frontend/src/views/__tests__/FilesView.mobileSelect.test.ts` | Mock `useOpenListStore` |
| 修改 | `frontend/src/views/__tests__/dirUrlSync.test.ts` | Mock `useOpenListStore` |
| 修改 | `frontend/src/views/__tests__/SettingsView.test.ts` | Stub `OpenListSettingsSection` |
| 修改 | `.github/workflows/release-binaries.yml` | 纯二进制构建与 `windows-arm64` 支持 |
| 移除 | `Dockerfile`、`docker-compose*.yml`、`.github/workflows/docker-publish.yml`、`.github/workflows/release-docker-arm64.yml` | 移除不使用的 Docker 配置 |

---

## 三、版本迭代更新日志（Changelog）

> 每次同步上游 `main` 或在 `mainuse` 新增/修改个人功能后，请按时间倒序在此处追加记录。

### `mainuse` v2.5.1-ol.1（2026-12-30｜基于上游 `v2.5.1` @ `7c7832b`）
- **基线建立与上游同步**：
  - 从原开发分支 `feat/openlist-cross-delete-and-space` 切出长期主用稳定分支 `mainuse`，合并上游 `main` 至 `v2.5.1`（引入上游在线流媒体预览、加密边下边解、本地文件预览、上传页自动备份管控、文件列表 `?path=` 地址栏同步与底部状态栏，以及自动备份/加密/下载/扫码登录等大量修复）。
  - 对齐 `FileTypeIcon.vue` 与 `fileIcon.ts`（此前 PR #197 已合入上游 `main`）。
- **新增 / 优化功能**：
  - **OpenList 播放接管**：将原本的原生音视频播放入口（桌面端双击、移动端点击、右键「播放」）接入顶栏 `OL·关闭 / 观察 / 接管` 体系：
    - 接管模式（`on`）下，未加密网盘音视频自动交由 OpenList 唤起播放器并关联同目录字幕与 `EpisodePlayerBar` 连播，同时在右键菜单保留「内置预览 (BaiduPCS)」备用入口；
    - 观察模式（`observe`）弹提示后仍走原生内置播放；
    - 加密文件（`.dat`）、图片 / PDF / 文本、本地文件及未映射账号自动回退原生 `FilePreviewDialog`。
  - **搜索模式播放修复与代码拆分**：将 OpenList 播放与连播控制从 `FilesView.vue` 抽离至独立组合式函数 `frontend/src/composables/useOpenListPlayback.ts`，并修复搜索模式下按文件自身目录（`dirname(file.path)`）生成直链与匹配同目录字幕。
  - **测试与文档整理**：补充 `useOpenListPlayback.test.ts` 单元测试，为受 `useOpenListStore` 影响的 5 个前端测试文件补齐 store mock/stub，新建本文档 `docs/mainuse-changelog.md`。

---

### 历史功能沉淀（`mainuse` 建分支前，基于 `v2.4.1` ~ `v2.4.2` 迭代）
- **`feat/openlist-cross-delete-and-space` 阶段**：
  - 新增跨账号移动「删除源文件」OpenList 接管开关与后端回退逻辑（`cross_account/mod.rs`）。
  - 双栏管理面板新增驱动识别与存储空间容量展示（`POST /api/v1/openlist/space`）及排序持久化。
- **`dualpanel` 阶段**：
  - 新增 OpenList 双栏文件管理弹窗（`OpenListDualPaneModal.vue`），集成批量重命名、智能影视重命名与 TMDB 智能刮削。
  - 新增多端播放器支持（桌面自定义 Scheme、Android 播放前选择器与指定包名 Intent、iOS URL Scheme）、Jellyfin 同目录外挂字幕自动匹配、`EpisodePlayerBar` 悬浮剧集连播栏。
  - 新增彩色文件类型图标 `FileTypeIcon.vue` 与表格粘性行悬停高亮修复（同步向上游提交 PR #197）。
- **`openlistbdp` 初始阶段**：
  - 搭建 `backend/src/config/openlist.rs` 与 `backend/src/server/handlers/openlist.rs` 网关，实现 `[openlist]` 持久化配置、目录刷新、网盘操作接管（`off`/`observe`/`on`）与非 Docker 发布工作流（含 `windows-arm64`）。

---

## 四、后续双轨维护速查

### 1. 上游发新版后，同步 `main` 并合入 `mainuse`
```bash
# 1) 保持 main 干净追更上游
git checkout main
git pull origin main

# 2) 将上游更新合并到个人主用分支 mainuse
git checkout mainuse
git merge main
# 如有冲突解决后提交，并更新 docs/mainuse-changelog.md 新增一条版本记录
```

### 2. 新增记录模板（复制到「三、版本迭代更新日志」顶部）
```markdown
### `mainuse` vX.Y.Z-ol.N（YYYY-MM-DD｜基于上游 `vX.Y.Z` @ `<commit>`）
- **上游同步**（如有）：简述同步了上游哪些核心功能或修复
- **个人新增 / 修改**：
  - 功能点 1（涉及文件：`...`）
- **问题修复 / 优化**：
  - 修复点 1
```
