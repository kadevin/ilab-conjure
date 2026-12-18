# 下载 / Releases

正式版本见 [GitHub 最新正式版](https://github.com/kadevin/ilab-conjure/releases/latest)。以下为 v1.3.0 的安装包及校验文件。

## 版本说明

### v1.3.0

本版新增 Nano Banana 3。使用 Gemini 的用户可以在「API 设置」中添加模型绑定，选择与凭据匹配的协议。现有 Codex、GPT Image 和旧版 Nano Banana 绑定保持原样。

#### 图片生成与编辑

- **透明背景与局部编辑。** 在支持的原生通道选择透明背景，或打开首张参考图绘制蒙版。白色区域表示需要修改的部分。
- **拆分图层。** 在生成页或历史库逐层查看、隐藏、调整顺序，按当前状态导出 PSD，或用 ZIP 保存原始图层。拆层最高支持 2K，PSD 保留独立位图层。
- **分层 SVG 与放大。** 保存返回的 SVG 和 PNG 预览，文字能否直接修改取决于文件内容。单图放大可选 2K、4K 或 8K，Vertex AI 还可指定生成尺寸。
- **参考图处理。** 可以从已有结果创建深度图、法线图和分割图任务。这些预设通过提示词生成参考图，精度需要自行核实。

#### 会话与文件

- **按图片继续会话。** Gemini Interactions 默认关闭云端存储。主动开启后可从选定结果继续编辑。浏览历史和采纳参数不会重新开启存储。本地删除任务不会清除 Google 已保存的记录。
- **随任务保留源文件。** 任务备份包含图层和 SVG 附件。若备份缺少必需的蒙版，工作台会提示重新绘制，避免将局部修改应用到整张图片。

#### OpenRouter 与启动器

- **OpenRouter 应用标识。** 使用 OpenRouter 兼容层向官方 HTTPS 接口生图或编辑时，会发送应用名和公开项目地址，供 OpenRouter 统计应用使用量及排行。自定义网关、普通 OpenAI Images 连接和结果下载不附加这些字段。感谢 [@emaliahiggins 提交的 PR #63](https://github.com/kadevin/ilab-conjure/pull/63)。
- **启动器依赖更新。** 更新了读取更新清单和验证签名所用的依赖，保留原有签名公钥和更新清单格式。自行编译启动器需要 Rust 1.88 或更新版本，使用安装包无需安装 Rust。

#### 升级与使用

- 等待当前任务完成并退出旧实例后升级。标准版会保留已有图片、设置和历史任务。Windows 标准 ZIP 仍需手动替换应用文件。
- **旧版一键包用户建议手动升级。** 先备份原包的 `data/` 目录，从本次 GitHub Release 下载对应平台的一键包 ZIP 并核对 SHA256。解压到新目录，首次启动前将旧包的 `data/` 复制到新包同一位置。新版更新助手会在清单验证失败时停止更新。
- 实际可用功能取决于供应商和账号权限。Nano Banana 3 在原生通道和 OpenRouter 上生成多张图片时会逐张请求，每次都可能计费。此版使用合成样图验证了工作流，真实模型输出尚未验证。有源码的用户可按[接入与离线演示指南](https://github.com/kadevin/ilab-conjure/blob/v1.3.0/docs/nano-banana-3.md)在本机试用。

## 推荐下载

| 平台 | 推荐给 | 下载 | SHA256 |
| --- | --- | --- | --- |
| macOS Apple Silicon | 新用户，M1/M2/M3/M4 | [iLab-GPT-CONJURE-macos-arm64-1.3.0.dmg](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/iLab-GPT-CONJURE-macos-arm64-1.3.0.dmg) | [sha256](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/iLab-GPT-CONJURE-macos-arm64-1.3.0.dmg.sha256.txt) |
| macOS Intel | 新用户，Intel x64 | [iLab-GPT-CONJURE-macos-x64-1.3.0.dmg](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/iLab-GPT-CONJURE-macos-x64-1.3.0.dmg) | [sha256](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/iLab-GPT-CONJURE-macos-x64-1.3.0.dmg.sha256.txt) |
| Windows x64 | 新用户，Windows 10/11 x64 | [iLab-GPT-CONJURE-windows-x64_1.3.0.zip](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/iLab-GPT-CONJURE-windows-x64_1.3.0.zip) | [sha256](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/iLab-GPT-CONJURE-windows-x64_1.3.0.zip.sha256.txt) |

标准包数据目录：

- macOS：`~/Library/Application Support/iLab GPT CONJURE/`
- Windows：`%APPDATA%\iLab GPT CONJURE\`

包含更新助手的 macOS 标准 App 会校验 signed `latest.json` 与 DMG SHA256，并在用户确认后自动覆盖、失败回滚和重新启动；`v0.6.1` 及更早的 macOS 标准 App 需要先手动安装当前版本一次，Windows 标准 ZIP 仍手动替换。

## 免安装一键包

| 平台 | 适用设备 | 下载 | SHA256 |
| --- | --- | --- | --- |
| Windows x64 | Windows 10/11 x64 | [ilab-gpt-conjure_windows_portable_x64_1.3.0.zip](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/ilab-gpt-conjure_windows_portable_x64_1.3.0.zip) | [sha256](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/ilab-gpt-conjure_windows_portable_x64_1.3.0.zip.sha256.txt) |
| macOS Apple Silicon | M1/M2/M3/M4 | [ilab-gpt-conjure_macos_portable_arm64_1.3.0.zip](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/ilab-gpt-conjure_macos_portable_arm64_1.3.0.zip) | [sha256](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/ilab-gpt-conjure_macos_portable_arm64_1.3.0.zip.sha256.txt) |
| macOS Intel | Intel x64 | [ilab-gpt-conjure_macos_portable_x64_1.3.0.zip](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/ilab-gpt-conjure_macos_portable_x64_1.3.0.zip) | [sha256](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/ilab-gpt-conjure_macos_portable_x64_1.3.0.zip.sha256.txt) |

portable 自动更新 manifest：

- [latest.json](https://github.com/kadevin/ilab-conjure/releases/download/v1.3.0/latest.json)

使用方式：

1. 下载对应平台的 zip。
2. 解压到普通用户目录，不要放在系统保护目录。
3. Windows 双击 `Start iLab GPT CONJURE.exe`；macOS 双击
   `Start iLab GPT CONJURE.app`。旧的 `Start WebUI Portable.bat` /
   `Start WebUI Portable.command` 仍保留，用于终端调试。
4. 如果浏览器没有自动打开，访问 `http://127.0.0.1:8787/`。

一键包启动器不会后台自动访问 GitHub。更新已经解压的一键包时，可在托盘 / 菜单栏
菜单选择检查更新，并在发现新版本后确认 `安装更新`；也可以退出启动器后手动运行
Windows 的 `Update WebUI Portable.bat` 或 macOS 的 `Update WebUI Portable.command`。
更新脚本会读取带签名的 `latest.json`
manifest，先用启动器内置公钥校验 Ed25519 签名，再下载当前平台对应的最新
GitHub Release 资产，执行前显示所选资产和 manifest SHA256，校验下载 zip 的
SHA256，只替换一键包目录内由程序管理的文件，保留本地 `data/`，并把被替换文件备份到 `.backup/`。

macOS 标准 DMG 和 portable zip 都暂未使用 Apple Developer ID 签名，也未 notarize。如果 macOS
拦截启动，可以右键或 Control-click App，选择 Open，并在系统安全提示中再次确认。
portable zip 也可以对解压目录执行：

```bash
xattr -dr com.apple.quarantine /path/to/ilab-gpt-conjure_macos_portable_arm64
# 或：
xattr -dr com.apple.quarantine /path/to/ilab-gpt-conjure_macos_portable_x64
```

一键包内的 `data/` 目录会保存本地设置、公用图库、输入图、输出图、任务数据库和日志。
不要把这些本地数据、API key 或 OAuth 文件提交到 Git。
