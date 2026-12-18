# 在 iLab CONJURE 使用 Nano Banana 3

本地型号为 `nano-banana-3`，Google 远端模型名为 `gemini-nano-banana-3`。添加新绑定即可使用，已有模型和 Codex 通道可以继续使用。

## 没有 API 凭据时

在已安装项目依赖的源码目录运行以下命令。Windows 可将 `.venv/bin/python` 换为 `.venv\Scripts\python.exe`。

```sh
.venv/bin/python scripts/run-webui-provider-fixture.py --port 8787
```

打开 [本地演示工作台](http://127.0.0.1:8787/)，选择 **Gemini → Nano Banana 3 → Google generateContent Fixture**。输入任意测试文字并生成，指向预览图，选择 **图片处理 → 分离图层 → 开始编辑**。在结果上点 **图层 · 3**，可隐藏背景、调整层序、下载 PSD。再试抠图、蒙版、SVG 和放大。历史库也可以查看图层、下载源文件。

演示服务使用临时目录和本机模拟接口。返回内容是固定的合成图案，不会按提示词作画。请只用测试内容，保持模拟供应商设置，勿填真实凭据。用 Ctrl+C 正常退出会清理临时目录，需保留的文件请提前下载。

也可以直接检查请求编码和响应解析。下面三条命令均在本地运行，无需密钥。前两条分别检查两种请求格式的常规生成、透明像素、蒙版、图层、SVG 和放大。第三条单独解码 8192 × 8192 的 PNG，内存开销较大。

```sh
.venv/bin/python scripts/check-nano-banana-3.py
.venv/bin/python scripts/check-nano-banana-3.py --vertex-project example-project
.venv/bin/python scripts/check-nano-banana-3.py --case 8k
```

检查报告中的 `mode: offline` 表示 HTTP 状态和响应均来自模拟接口。离线测试可以验证文件结构、图层顺序、透明像素和像素差异，无法确认账号权限、价格、实际速度、字体还原、HEX 色值准确度或模型能否保持画面一致。

## 接入真实供应商

打开供应商设置，新增供应商或编辑已有配置，添加 **Nano Banana 3** 绑定并确认远端模型名。协议和凭据需要匹配。建议先用原生 Gemini 协议测试单张 1K。

| 供应商协议 | Base URL | 凭据与用途 |
| --- | --- | --- |
| Gemini | `https://generativelanguage.googleapis.com/v1beta` | 使用有对应权限的 Gemini API Key，调用 generateContent |
| Gemini Interactions | `https://generativelanguage.googleapis.com/v1beta` | 使用 Gemini API Key，支持选择云端存储与会话续用 |
| Vertex AI (OAuth) | `https://aiplatform.googleapis.com/v1/projects/PROJECT_ID/locations/global/publishers/google` | 单独建供应商，将 PROJECT_ID 换成项目 ID。在 API Key 栏填写短期 OAuth 访问令牌，省略 Bearer 前缀，过期后手动更新 |
| OpenAI Images 兼容服务 | 按供应商文档填写 | 仅开放服务适配器能传递的常规参数。兼容服务是否实际提供此模型需要单独验证 |
| OpenAI Images → OpenRouter | `https://openrouter.ai/api/v1` | 使用 OpenRouter API Key，远端模型名填写 `google/gemini-nano-banana-3`。支持常规生成和参考图编辑。 |

本版 OpenRouter 兼容层使用 `/images`，提供 1K、2K、4K。按 [OpenRouter 图像模型目录](https://openrouter.ai/api/v1/images/models)中该型号的单次上限，多张任务会逐张发送，每次请求都可能计费。分离图层、蒙版和专项放大请使用原生协议。

使用 OpenRouter 兼容层向官方 HTTPS 地址发送生成或编辑请求时，工作台会按 [OpenRouter 应用归因说明](https://openrouter.ai/docs/app-attribution)附加固定的项目主页和应用名称，用于应用统计及排行。自定义网关和结果下载不附加这两个字段。

项目沿用本地供应商凭据存储。请保护本地配置，不要将密钥、令牌、私人提示词、会话 ID 或原始任务记录贴到公开问题中。应用不会用 Codex 登录态换取 Google 权限。

## 功能与限制

| 任务 | 操作与结果 |
| --- | --- |
| 常规生成与编辑 | 可选比例、1K／2K／4K／8K、思考强度及背景。最多 14 张参考图。原生接口选 2–4 张时按张请求，每次请求都可能计费。 |
| 透明背景 | 在常规任务选择“透明”，或对预览图使用“抠图”。以实际像素检测结果为准。如果没有透明像素，保留原结果并提示。 |
| 分离图层 | 添加一张参考图即可，提示词可留空。工作台会补入拆层指令，实际层数由返回结果决定。为控制内存，常规档位最高 2K。保留原始底图及各层文件，底图可以是 JPEG。 |
| 分层 SVG | 输入文字，或从已有结果选择 SVG。使用 SVG_LAYERING 任务，保存返回的 SVG 和 PNG 预览。SVG 可包含内嵌位图，编辑能力取决于文件内容。此任务为单轮，禁用蒙版、会话父 ID 和搜索。 |
| 蒙版 | 在首张参考图的编辑器中选择“蒙版”，涂抹需修改的部分，保存后写明修改要求。传输为同尺寸黑白 PNG，白色修改，黑色保留。原图必须完全不透明，面积 512²–2048² 像素，长宽比不超过 8:1。输出尺寸跟随原图。 |
| 放大 | 一次一张原图，不附带文字、比例、搜索或蒙版。选择 2K、4K 或 8K。原图不超过 2,097,152 像素且长边不足 4096 时，先放大到 2K，检查结果后再手动选择 8K。每一步单独计费。 |
| 自定义尺寸 | Vertex 原生协议可输入如 `1536x1024`。面积 512²–2048² 像素，长宽比不超过 8:1。 |
| 深度图、法线图、分割蒙版 | 选择任务并添加参考图，工作台会补入指令。返回普通位图，适合视觉参考，精度需另外验证。 |
| 继续会话 | 仅 Gemini Interactions。默认关闭云端存储。明确开启“由 Google 保存输入和结果以便续聊”之后，有有效会话 ID 的结果才显示“继续会话”。多图逐张选择，使用原供应商、绑定和模型。关闭后不再附带父 ID。查看历史或采纳任务参数不会恢复云端存储授权，续聊请使用“继续会话”。本地删除任务不会清除 Google 已保存的记录。 |

**文件管理**　预览图和附件属于同一个输出，不额外占用数量。图层面板从上至下显示前景到背景。隐藏和排序只影响本次预览与下载的 PSD，关闭后恢复原序。PSD 保留独立的位图层与可见性，不会将位图文字转换成文字层。ZIP 按原序下载源文件。SVG 可单独下载，有 PNG 预览时也会一并收入 ZIP。同一次请求返回多个候选作品时，优先保留首个完整作品，避免混用不同候选的预览和源文件。只收到部分文件时保留可用部分并提示。历史备份包含附件。导入后发现必需的蒙版缺失时，请重新添加原图并绘制蒙版。

**资源限制**　一次模型响应最多处理 8 个候选、16 个图像部件，合计最多 256 MiB。8K 结果单文件上限为 192 MiB，普通上传仍为 50 MiB。超大图片作参考前需缩小。4K、8K 和 SVG 可能耗时较长，建议核对网络设置中的超时时间。应用使用普通同步响应，超时后请先核实供应商账单再重试。

## 有权限后做最小真实验证

以下命令会向 Google 发送合成测试请求，可能计费。脚本需要同时传入 `--live` 和明确的 `--case`，未配置环境变量时会隐藏输入凭据。请勿把密钥作为命令行参数传入。脚本不读取工作台的任务、图库和凭据。

```sh
.venv/bin/python scripts/check-nano-banana-3.py --live --case standard
.venv/bin/python scripts/check-nano-banana-3.py --live --case transparent
.venv/bin/python scripts/check-nano-banana-3.py --live --vertex-project PROJECT_ID --case mask
```

Developer API 读取 `GEMINI_API_KEY`，Vertex 读取 `CONJURE_VERTEX_ACCESS_TOKEN`。可重复指定 `--case` 依次检查 `standard`、`transparent`、`mask`、`layers`、`svg`、`upscale`、`8k`。收到 401、403 或 429 后停止。蒙版报告 `review` 表示未涂抹区域也有像素变化，需检查实际效果。脚本不自动重试，分层和高分辨率请求可能产生更多费用。

详细约束可查阅 Google 的 [generateContent 图像指南](https://ai.google.dev/gemini-api/docs/generate-content/image-generation)、[Interactions 图像指南](https://ai.google.dev/gemini-api/docs/image-generation)、[Vertex 图像限制](https://docs.cloud.google.com/gemini/platform/models/capabilities/gemini-image-generation-limitations)和 [Gemini API 价格](https://ai.google.dev/gemini-api/docs/pricing)。
