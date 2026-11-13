> 本仓库是 [kadevin/ilab-conjure](https://github.com/Tran314/ilab-conjure) 的 Tran314 分支，包含备份恢复安全与 Windows 兼容性修复。下载和签名更新使用本 fork 的独立发布渠道；首次从上游版本切换时，请手动下载完整安装包。

<h1 align="center">iLab CONJURE</h1>

<p align="center">
  <sub>多模型 AI 图片生成工作台 · GPT Image / Gemini · 图库、模板、历史库与并发任务</sub>
</p>

<p align="center">
  <a href="https://github.com/Tran314/ilab-conjure/releases"><img alt="release" src="https://img.shields.io/github/v/release/Tran314/ilab-conjure?style=flat-square&logo=github&label=release&color=0EA5E9"></a>
  <a href="https://github.com/Tran314/ilab-conjure/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/Tran314/ilab-conjure/actions/workflows/ci.yml/badge.svg?branch=main&event=push"></a>
  <a href="https://github.com/Tran314/ilab-conjure/commits/main"><img alt="last commit" src="https://img.shields.io/github/last-commit/Tran314/ilab-conjure?style=flat-square&logo=github&label=last%20commit&color=10B981"></a>
  <a href="https://github.com/Tran314/ilab-conjure/stargazers"><img alt="stars" src="https://img.shields.io/github/stars/Tran314/ilab-conjure?style=flat-square&logo=github&label=stars&color=0284C7"></a>
  <a href="https://github.com/Tran314/ilab-conjure/network/members"><img alt="forks" src="https://img.shields.io/github/forks/Tran314/ilab-conjure?style=flat-square&logo=github&label=forks&color=0369A1"></a>
</p>

<p align="center">
  <img alt="license AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-22C55E?style=flat-square">
  <img alt="Python 3.11+" src="https://img.shields.io/badge/python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white">
  <img alt="FastAPI WebUI" src="https://img.shields.io/badge/WebUI-FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white">
  <img alt="CLI" src="https://img.shields.io/badge/CLI-enabled-334155?style=flat-square">
  <img alt="OpenAI-Compatible API" src="https://img.shields.io/badge/OpenAI--Compatible-API-111827?style=flat-square">
  <img alt="Advanced OAuth mode" src="https://img.shields.io/badge/local%20OAuth-advanced%20mode-B45309?style=flat-square">
</p>


<p align="center">
  中文 · <a href="README.en.md">English</a> · <a href="RELEASES.md">下载 / Releases</a>
</p>

<p align="center">
  <img src="assets/UI_cn.webp" alt="iLab CONJURE WebUI 截图" width="960" />
</p>

如果使用 Clash/Mihomo Fake-IP DNS 导致图片生成成功但下载失败，可在“系统设置 → 网络”开启“图片下载兼容 Fake-IP DNS”。该选项默认关闭，只针对图片域名查询 Cloudflare DNS 的真实公网地址，不改变系统或局域网 DNS。

## 简介

> [!IMPORTANT]
> **项目升级：** 本项目原名 `iLab GPT CONJURE`，最初围绕 `GPT-Image-2` 构建。从 `v0.7.0` 起，随着
> 新增 Gemini 支持并为后续更多模型预留统一扩展能力，项目名称和产品显示名统一更名为 `iLab CONJURE`，
> GitHub 仓库由 `ilab-gpt-conjure` 更名为 `ilab-conjure`。这是同一项目的延续；原项目名称和旧仓库名仍会
> 保留在历史版本与 Release 记录中。过渡期安装包、程序文件名和用户数据目录也继续沿用原项目名称，升级不会
> 创建新的数据目录或丢失原有任务与图片。

iLab CONJURE 是本地优先的多模型 AI 图片生成工作台，同时提供 CLI 便于本地
自动化。统一模型目录支持 GPT Image 与 Gemini，可使用官方协议或
OpenAI-compatible 中转站；Codex 工作流继续支持默认 Codex Image 通道、Codex Responses
兼容通道。公用图库、多类型 chip 快捷引用、提示词模板、多任务并发、
分页历史库和本地队列管理均内置于同一套 WebUI。

公开版推荐优先使用 OpenAI-compatible API 模式，通过你配置的供应商使用
Images API 或 Responses API 形态。

标准包和过渡期免安装一键包下载见 [下载 / Releases](RELEASES.md)。

Codex Responses 的默认主模型为 `gpt-6-luna`；已保存的主模型选择继续保留。若仍保存了 `gpt-5.4-mini`，请在主模型输入框中切换为 `gpt-6-luna`。Image 直连通道不使用主模型。

API 中转站可分别绑定 GPT Image 2、GPT Image 2.5 Flare 和 Sunburst，并自定义远端模型名。各版本共用 GPT Image 输出参数；配置多个版本后，生成页显示紧凑的版本选择框。现有 Image 2 绑定不会自动升级，Codex 通道仍保持 Image 2；历史任务保留所选版本、供应商和远端模型名。

## 功能

- 在同一模型目录中使用 GPT Image 与 Gemini，覆盖文生图及模型支持的参考图生成、图像编辑工作流。Gemini 包含 Nano Banana Pro、2.1、2 和 2 Lite；Nano Banana 2.1 支持 1K / 2K / 4K、最多 14 张参考图及 Google 搜索。
- 支持 Codex Image、Codex Responses 和 OpenAI 兼容 API 接入；公开或共享使用优先选择 API 模式。
- 多任务并发、本地队列状态、分页历史库、缩略图和结果归档。
- 停止任务会中断本地请求及等待中的图片槽位，保留已生成图片和历史记录；服务商可能仍继续生成并计费。
- 生成页按需加载最近任务和媒体，隐藏图库与模板仅在打开后渲染；响应式工作区由 CSS Grid 与容器查询驱动，刷新和调整窗口尺寸更流畅。
- 输出参数支持一键锁定并以只读摘要展示，避免连续生成或浏览历史任务时误改设置；切换任务不会覆盖当前锁定参数。
- 独立 `/history` 页面支持 SQLite 分页、搜索、筛选、网格/列表视图和懒加载详情。
- 历史任务可收藏并添加多个标签，也可按收藏、标签或无标签筛选；最多可一次整理 300 个已选任务。
- 单个或多个历史任务可导出成一个 ZIP，支持仅图片或图片＋提示词；每张图优先附带自己的优化后提示词，没有时回退到任务原提示词。
- 生成页与历史库共用顶部工具栏、小兔子 Logo、返回入口和跟随系统／浅色／深色主题偏好。
- GPT Image 2、2.5 Flare / Sunburst 可在输出格式旁开启透明背景，支持 PNG / WebP；Codex 使用提示词兼容，API 模型绑定可选择原生参数或提示词兼容。结果会检测真实透明像素，未实现透明时保留图片并提示，不自动重新生成。
- Codex Responses 和 API Responses 生图可选启用联网搜索；生成页和历史库搜索支持提示词与任务 ID，并可命中历史任务。
- 单任务多图输出、部分失败处理和失败重试。
- 公用图库、最近参考图、颜色 chip、提示词片段 chip 和提示词模板。
- 图像编辑器支持插入输入框里的其他图片、多图层组合、默认锁定比例变换、
  Shift 自由变换、局部擦除和真实图层缩略图。
- 系统设置提供语言下拉菜单，支持简体中文、正體中文、繁体中文、日语、韩语、English、越南语、西班牙语、葡萄牙语、法语、德语、俄语、意大利语和印地语；首次启动自动跟随浏览器语言，手动选择后偏好保存在当前浏览器。
- 系统设置整合 API 设置、网络、语言 / Language、存储与通知四个 Tab；Codex Image / Codex Responses 直接在生成页供应商菜单中选择。
- 系统设置的“存储与通知”提供配置备份与恢复，可按需迁移 chip、公用图、提示词模板和系统设置，并支持增量恢复或经二次确认的替换恢复。
- 网络设置明确提供系统、直连和自定义 HTTP(S) 代理三种出口；还可全局设置单次生图请求超时（1–30 分钟，默认 10 分钟）和可重试瞬时失败后的重试次数（0–5 次，默认 2 次）。设置保存在应用数据目录，覆盖所有供应商的生成与编辑，并从后续任务执行开始生效，无需重启。连接建立失败会在当前 HTTP 请求内有限重试，计入本次生图超时；图片下载或独立 DNS 查询的连接重试不会重新提交生图。其他支持整次重试的瞬时失败仍使用新的完整超时窗口。
- API 供应商以卡片快速选择，默认只读详情，支持显式编辑、复制、删除确认和多供应商排序；自定义供应商可选一个 emoji 标识以便快速识别。
- 编辑 API 供应商的模型绑定时，可点击“获取可用模型”查询当前 Base URL 与 API Key 对应的模型列表，选中后填入中转站模型名称；不支持查询的供应商仍可手动填写，获取列表不会自动保存配置或验证生图能力。
- 标准 macOS DMG 和 Windows App ZIP 提供 Rust 托盘 / 菜单栏启动器、小兔子图标、系统语言跟随、原生关于窗口，并在首次启动时由用户确认复制旧 portable 数据。
- 包含标准更新助手的 macOS App 支持用户确认后的一键覆盖：helper 校验 signed manifest 与 DMG SHA256，退出当前 App，带回滚保护地替换并重新启动；用户数据仍保存在应用包外。旧版 macOS App 需要手动引导升级一次，Windows 标准 ZIP 仍手动替换。
- 过渡期 portable 包继续把数据保存在同级 `data/`，并支持用户确认后的自动替换更新；更新器读取带签名的 `latest.json` manifest、校验 Ed25519 签名和 SHA256、保留 `data/`，并把被替换文件备份到 `.backup/`。
- 高级本机 OAuth 工作流支持个人本地 Codex 使用，并明确提示接口风险。
- API 供应商配置，支持 Base URL、API Key、图像模型、调用方式和并发上限。
- CLI 支持生成、参考图、图像编辑、mask 和 dry-run。

## 认证模式

### 推荐：OpenAI-compatible API

稳定集成、团队使用、共享工作站或可能公开提供服务的场景，应使用 API 模式。
你可以在 WebUI 中配置 Base URL、API Key、模型名和调用方式。

### 高级本机模式：Codex / ChatGPT OAuth

本项目可选复用本机 Codex / ChatGPT OAuth 登录态，调用 ChatGPT 内部后端接口。
生成页供应商菜单将 Codex Image 与 Codex Responses 作为两个明确的内置绑定；前者用于生成和编辑，后者走 Responses
兼容通道。该模式只面向个人本机工作流。

这不是 OpenAI 官方推荐的 API 集成方式。接口可能随时变更、失效，也可能受到
账号、产品或用量规则影响。生产环境、团队部署、公开服务或需要稳定性的场景，
应优先使用 OpenAI-compatible API 模式。

不要提交 OAuth 文件、API key、本地输入图、生成结果、任务 metadata、SQLite
数据库或调试日志。

## 环境要求

- Python 3.11 或更高版本。
- WebUI 依赖由 `requirements-webui.txt` 精确锁定并附带包哈希。
- 修改 TypeScript 或 CSS 时需要 `package.json` 中的前端工具。

## 安装

```bash
git clone https://github.com/Tran314/ilab-conjure.git
cd ilab-conjure
python3 -m venv .venv
.venv/bin/python -m pip install --require-hashes -r requirements-webui.txt
```

普通升级前先退出旧实例。标准包和 portable 包已包含匹配依赖，通常不会出现依赖提示；复用旧
`.venv` 的源码或旧 portable 安装可能显示一次 `Installing WebUI dependencies...`。如果安装
失败，保留现有数据，检查网络后重试或重新覆盖完整安装包；不要删除 `data/`、`output/`、
`source-data/`、图库或配置，更新依赖不需要重置这些文件。

## 启动 WebUI

macOS：

```bash
open "Start WebUI.command"
```

Windows：

```text
Start WebUI.bat
```

手动启动：

```bash
.venv/bin/python -m codex_image.webui.server codex_image.webui.app:app --port 8787 --no-access-log
```

然后打开：

```text
http://127.0.0.1:8787/
```

在 **系统设置 → 网络** 打开“允许局域网访问”，然后重启 WebUI 服务。
同一局域网内的其他设备可以打开设置中显示的 `http://本机局域网IP:端口/`。
无需登录，所有人共用任务、图库、供应商和队列，也可以修改设置、删除共享数据。
此选项默认关闭，关闭后同样需要重启；保存不会中断当前任务。仅用于可信局域网。
手动启动时请省略 `--host`，让设置决定监听地址；显式的 `--host 127.0.0.1`
会保持仅本机监听。LAN 地址使用 HTTP，部分需要安全上下文的浏览器功能可能不可用。

## 应用包下载

当前版本为 `v0.9.10`。正式安装包见
[下载 / Releases](RELEASES.md) 或 [GitHub 最新正式版](https://github.com/Tran314/ilab-conjure/releases/latest)。

新用户建议优先下载标准包：

1. macOS：Apple Silicon 下载 `iLab-GPT-CONJURE-macos-arm64-0.9.10.dmg`，
   Intel 下载 `iLab-GPT-CONJURE-macos-x64-0.9.10.dmg`，然后把
   `iLab GPT CONJURE.app` 拖到 Applications。
2. Windows：下载 `iLab-GPT-CONJURE-windows-x64_0.9.10.zip`，
   解压到普通用户目录，双击 `iLab GPT CONJURE.exe`。

标准包的用户数据会写入 macOS 的
`~/Library/Application Support/iLab GPT CONJURE` 或 Windows 的
`%APPDATA%\iLab GPT CONJURE`。首次启动时，标准包可以检测相邻旧 portable
`data/`，并在用户确认后复制旧数据；旧目录不会被移动或删除，目标标准数据目录
已有 WebUI 数据时不会自动覆盖。

包含标准更新助手的 macOS App 可从菜单栏“检查更新”执行后续一键更新。用户确认后，独立 helper 会下载并校验 signed manifest 对应的 DMG，退出当前 App，带回滚保护地覆盖并重新启动；这不是后台静默安装。`v0.6.1` 及更早标准 App 需要手动覆盖安装首个支持版本一次。Windows 标准 ZIP 仍下载后手动替换。

`v0.5.4` 及更早 portable 用户首次升级到 `0.5.5` 时，建议手动下载完整标准包或完整 portable 包；旧 updater 只保证升级 WebUI/依赖，不保证安装新的小兔子启动器、标准 `.app` / `.exe` 入口和迁移助手。

portable 包继续提供给老用户、调试用户，以及希望像 ComfyUI 一样“解压即用”的用户：

1. 从下载页选择对应平台的 portable zip。
2. 解压到普通用户目录。
3. Windows 双击 `Start iLab GPT CONJURE.exe`；macOS 双击
   `Start iLab GPT CONJURE.app`。旧的 `Start WebUI Portable.bat` /
   `Start WebUI Portable.command` 仍保留，用于终端调试。
4. 如果浏览器没有自动打开，手动访问 `http://127.0.0.1:8787/`。

一键包内包含打包好的 CPython、已安装的 WebUI 依赖、预构建的 WebUI 静态资源、
用于源码复构的前端 package 元数据和构建配置、应用源码、许可证文件，以及本地
`data/` 目录。设置、公用图库、输入图、输出图、任务数据库和日志都会写入 `data/`。

一键包启动脚本不会运行 `npm install`，也不会重建前端资源。只有你主动修改
TypeScript 或 CSS 并从源码重新生成 `codex_image/webui/static/app.js` 时，才需要
本机安装 Node.js。

一键包启动器不会后台自动访问 GitHub。更新已经解压的一键包时，可在托盘 / 菜单栏
菜单选择检查更新，并在发现新版本后确认 `安装更新`；也可以退出启动器后手动运行
Windows 的 `Update WebUI Portable.bat` 或 macOS 的 `Update WebUI Portable.command`。
更新脚本会读取带签名的 `latest.json`
manifest，先用启动器内置公钥校验 Ed25519 签名，再下载当前平台对应的最新
GitHub Release 资产，执行前显示所选资产和 manifest SHA256，校验下载 zip 的
SHA256，只替换一键包目录内由程序管理的文件，保留本地 `data/`，并把被替换文件备份到 `.backup/`。

Apple Silicon Mac 下载 `macos_portable_arm64`，Intel Mac 下载
`macos_portable_x64`。

标准 macOS DMG 和 portable zip 都暂未签名、未 notarize。如果 macOS
拦截下载后的 App，可以右键或 Control-click App，选择 Open，并在系统安全提示里
再次确认 Open。portable zip 还可以对解压目录执行：

```bash
xattr -dr com.apple.quarantine /path/to/ilab-gpt-conjure_macos_portable_arm64
# 或：
xattr -dr com.apple.quarantine /path/to/ilab-gpt-conjure_macos_portable_x64
```

不要把一键包里的 Python、依赖、API key、OAuth 文件、本地输入图、生成结果、
SQLite 数据库或日志提交回 Git。

应用包打包和 CI 明确分离：`Portable Release` workflow 只会在 `CI` workflow 于
`main` push 上成功完成后运行，并生成标准包、portable 包和 SHA256 文件作为
workflow artifact。如果该提交带有 `v*` tag，release job 还会使用
`ILAB_CONJURE_UPDATE_SIGNING_PRIVATE_KEY_B64` secret 生成 signed `latest.json`，
并把所有安装包、SHA256 文件与更新 manifest 上传到对应
GitHub Release。对于已经通过 CI 的 tag，也可以手动运行同一个 workflow，并填写
`ref` 与 `release_tag`。

## WebUI 使用说明

1. 在顶部选择认证来源。`Codex` 在本机 OAuth 可用时默认使用 Image 通道；
   稳定或共享使用建议选择 `API`，也就是 OpenAI-compatible API 模式。
2. 打开系统设置维护 API 供应商卡片、网络出口、界面语言、存储目录和通知偏好。
3. 添加参考图：支持上传、拖拽、粘贴、最近上传和公用图库。
4. 编写提示词：可直接输入文本，也可插入图库、颜色和片段 chip，并选择原文、
   保真或自动提示词处理模式，默认为自动。
5. 设置数量、尺寸、方向、质量、输出格式和压缩率。
6. 点击开始生成后，在左侧任务列表查看运行中和排队任务，在右侧预览区查看、
   精选、重试、下载、打包或归档结果；完整历史在 `/history` 中搜索和筛选。

同标签页进入历史库会临时保留提示词、参考图片和文件，返回生成页后恢复。
从历史库复用任务或添加参考输入时，原输入可通过“恢复草稿”找回。

### 存储路径与旧数据

存储路径保存后需要重启 WebUI 才会生效，修改路径不会自动搬迁图片、素材或任务历史。
如果切换后历史为空，请在“系统设置 → 存储与通知”展开“查看原默认目录”，将相关
路径改回原目录并重启。需要搬迁时，先备份并退出应用，再完整复制输入目录和输出
目录，包括公用图库、参考素材及源数据目录；不要只复制图片或单个数据库文件，也不要
覆盖已有目标数据。

macOS 标准版会保留已保存的自定义路径。从便携版迁移时，应用根据迁移记录将旧
`data/` 内的路径调整到已复制的标准版目录，外部自定义目录保持原样；这也适用于此前
已完成迁移的安装。修正前的路径配置保留在应用数据目录的
`.migration/webui-settings-before-path-rebase.json`，旧便携版数据保持不变。

### 用户配置备份与恢复

在“系统设置 → 存储与通知 → 配置备份与恢复”中，可以选择 chip、公用图、
提示词模板、系统设置中的一项或多项生成 ZIP。每次备份都是所选类别的完整快照；
完成后的文件在创建后 24 小时内可以重复下载，关闭并放弃该备份或到期后会清理服务端临时副本。

恢复前会先上传并校验 ZIP、展示可恢复类别，以及各子类别的“备份数量 / 当前数量”，
再由用户选择：

- **增量恢复**：保留现有内容，重复项跳过，普通资源冲突创建恢复副本；
- **替换恢复**：只替换明确选择的类别，先展示删除与引用影响，必须再次勾选确认
  才会执行。若备份中的颜色、提示词片段、公用图或模板为空，而当前对应类别仍有
  数据，系统会拒绝替换；请取消选择或改用增量恢复。运行中或等待中的任务可能阻止
  公用图或系统设置替换。

API Key 默认不进入备份；只有明确勾选后才会包含，并且 ZIP **不会加密**。
Codex / ChatGPT OAuth 登录态永远不会备份。模板的本地缩略图会随包迁移，外部
HTTP(S) 缩略图仍保留为 URL；缺失素材或无效路径会跳过并显示警告。恢复后的存储
路径变化需要重启 WebUI 才会生效。生成任务与历史图片不属于用户配置，请继续使用
历史库中独立的“任务备份”流程。

## 公用图库（公共图库）

公用图库是本地可复用参考图资源库，适合保存固定人物、角色设定、产品主图、
品牌素材、风格参考和其他长期复用图片。

- 上传图、最近上传图和生成结果都可以保存到公用图库。
- 右侧图库抽屉支持分类、命名、提示词用途、引用备注、替换原图、删除和拖拽排序。
- 可在图库抽屉中直接使用图片，也可以在提示词编辑器里输入 `@` 搜索并插入。
- 图库文件只保存在本机。不要提交 `input/`、`inputs/`、`output/`、`outputs/`。
  如果后续删除图库条目，旧任务可能显示缺失引用。

## 三种 chip

提示词编辑器支持三种原子 chip：

- `@` 图片 chip：统一搜索当前参考图和公用图库，当前参考图优先。选择已上传的
  图片只插入引用，选择图库图片会同时加入参考输入。支持上下键选择、回车确认和 Esc 关闭。
- `#` 颜色 chip：插入 `#FF6600` 这类十六进制颜色，适合约束商品、海报、品牌、
  材质或背景色。
- `~` 提示词片段 chip：用短标签插入常用提示词片段。编辑器保持短标签可见，
  提交给模型时会展开为完整片段内容。

提示词片段可以从选中文本收藏，之后可用 `~`、`～` 或常见波浪号变体再次调用；
chip 支持查看完整内容、展开为正文、编辑和复用。

图片引用按实际提交、去重后的图片顺序解析为“参考图 N”，原文模式也会解析引用，
但不附加图库用途说明。同一图片可多次引用；同名图片依靠身份区分。删除上传图的
chip 会保留参考图，删除图库最后一处 chip 会同步移除本次图库参考。删除参考栏图片
会移除对应引用，可用“恢复输入”整体恢复。历史和草稿保留引用身份；缺失引用需要
重新选择或删除。粘贴的普通 `@图1` 文本不会自动绑定图片，保存模板时上传图引用
转换为 `{{图1}}` 这类占位符。

## 提示词模板

提示词模板用于保存更长、可复用的生成结构，不是短句片段。模板默认保存在本机
`output/webui-prompt-templates.json`。

在提示词区域点击 `管理模板库`，可以搜索、按分类筛选、收藏、新建、编辑、复制、
插入、替换、导入和导出模板。模板可以从历史任务结果中选择小缩略图辅助识别。

插入模板会写入当前可见提示词；替换模板会覆盖当前可见提示词。模板不会作为隐藏
提示词注入。

## CLI

```bash
.venv/bin/python -m codex_image generate --prompt "A clean product photo of a ceramic mug" --out output/mug.png
```

更多参数请使用 `--help`。

## 开发

```bash
.venv/bin/python -m unittest discover -s tests -v
npm run check:webui
```

修改前端 TypeScript 或 CSS 时，先运行 `npm install` 安装 `package-lock.json`
锁定的前端构建依赖，包括图层编辑器使用的 Konva；再提交生成后的浏览器资源：
`codex_image/webui/static/`。

GitHub CI 会在 pull request 和推送到 `main` 时运行 Python 测试和 WebUI 前端检查。
后续 Release 一键包打包流程应接在 CI 成功之后。

## 许可证

本项目采用 GNU AGPLv3 协议。详见 `LICENSE`。

如果你修改本软件，并通过网络向用户提供服务，需要按照 AGPLv3 要求开放对应源码。

该许可证只适用于本项目代码，不授权项目名称、Logo、个人素材、API 凭据、用户
提示词、输入图、输出图，或软件调用的模型/API 服务。

## 交流与定制开发

欢迎添加微信交流 AI 编程、AI 生图和本地图片生成工作流经验。

也接受合适的定制开发需求：

- 定制软件工具：本地工作台、内部自动化、批量处理、数据看板和 AI 生产流程。
- 企业网站：企业官网、产品展示、活动落地页和轻量后台管理系统。
- 智能体网站：客服问答、知识库检索、内容生成和业务流程助手类 Web 应用。

扫码添加微信时，可以备注 `iLab CONJURE` 或 `定制开发`，方便快速对齐需求。

<p align="center">
  <img src="assets/wechat-qr.jpg" alt="iLab WeChat QR Code" width="240" />
</p>
