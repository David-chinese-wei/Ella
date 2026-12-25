![Ella](docs/screenshots/01-main-interface.png)

# Ella

> 正式版本 **1.0.00** · 开发者 **small-star-wei** · 团队 **点星科技（Dianxing Technology）**

Ella 是一个持续运行的开源桌面 AI Agent 项目。它不是一次问答结束就退出的聊天程序，而是由主循环驱动：有用户消息时优先处理，空闲时按节奏继续整理记忆、检查任务、刷新上下文，并把状态实时推送到 Brain UI。

项目由 Electron 桌面壳、本地 HTTP 服务、LLM 调用层、记忆系统、工具执行器、语音系统、社交连接器和 Brain UI 组成。它的目标是让一个本地 Agent 既能聊天，也能记住、行动、观察自己的运行状态，并通过工具完成文件、网页、媒体、提醒、任务和系统级操作。

**开源版不内置任何 API Key。** 首次启动在激活页自行填入模型密钥，所有凭据仅保存在本机。

## 主要能力

- 持续运行的主循环：处理用户消息、后台消息、提醒、任务续跑和空闲心跳。
- 记忆系统：基于本地 SQLite 持久化对话、记忆、行动日志、提醒、预取缓存、媒体历史和线程状态，并支持全文检索、语义补充、去重与合并。
- 动态上下文注入：每轮对话前自动选择相关记忆、最近对话、用户画像、工具结果、UI 信号、预取内容和运行状态。
- 多模型接入：通过 OpenAI 兼容接口连接 DeepSeek、MiniMax、OpenAI、Qwen、Moonshot、Zhipu、MiMo 以及自定义服务。
- 工具系统：按需注入工具，支持通信、文件系统、Shell、网页读取、搜索、媒体生成、记忆管理、UI 卡片、任务、提醒、本地 Agent 委托和系统操作。
- Brain UI：提供聊天、思考流、记忆图、焦点线程、热点面板、文档面板、人物卡片、语音控制、设置页和 ACUI 卡片渲染。
- 语音能力：支持云端语音识别和多种 TTS 服务，可在 UI 中配置语音输入、语音输出和声音参数。
- 社交连接器：支持 Discord 与微信桥接，外部消息进入同一个主循环，回复按渠道路由返回。
- 本地资源感知：启动时收集系统信息、桌面信息、已安装软件、本地 Agent、SSH 与 Git 资源、地理天气和热点内容。
- 桌面集成：Electron 窗口、托盘、自动更新状态、日志落盘、单实例运行和焦点横幅。
- 右侧窗口工具栏：顶部「+」新建窗口菜单（任务摘要 / 文件 / 侧边对话 / 代码变更 / 安全终端），各入口打开遵循避让原则的独立窗口。
- 多窗口智能避让：命令窗口无零重叠位时主窗口主动收窄让位；文件面板与代码变更窗口自动寻找空闲区，互不遮挡。
- 电脑控制与 AI 虚拟鼠标：悬浮窗 + 全屏覆盖层 + 双击 Esc 急停；白色虚线光标支持多光标并发，与真实鼠标分离并在操作完成后自动淡出；Windows 采用 `KEYEVENTF_UNICODE` 绕过输入法直输。
- 浏览器控制：内置 WebContentsView 浏览器 + 外部 Chrome / Edge CDP 控制（独立调试端口与专用配置目录），复用 24 个 `browser_*` 工具。
- 文件与代码变更：文件树、Markdown/代码/图片预览、源码切换、上下文用量条；代码变更窗口展示工作区 Git 状态与逐行 diff。
- 米家智能家居：扫码登录、设备列表、开关与状态查询，凭证仅保存在本机。

## 演示截图

所有截图均为开源版真实界面，不含任何 API Key 或账号凭据。

| 界面 | 图片 |
| --- | --- |
| 主界面（三栏认知界面 + 右侧工具栏） | ![主界面](docs/screenshots/01-main-interface.png) |
| 加号菜单（新建独立窗口） | ![加号菜单](docs/screenshots/13-rail-plus-menu.png) |
| 代码变更（Git diff 视图） | ![代码变更](docs/screenshots/14-code-changes.png) |
| 设置 · 关于（版本与开发者信息） | ![关于](docs/screenshots/02-settings-about.png) |
| 设置 · 浏览器后端（内置 / Chrome / Edge） | ![浏览器后端](docs/screenshots/05-settings-browser-backend.png) |
| 设置 · 米家智能家居 | ![米家](docs/screenshots/06-settings-mijia.png) |
| 设置 · 电脑控制 | ![电脑控制设置](docs/screenshots/07-settings-computer-control.png) |
| 设置 · LLM 模型 | ![模型配置](docs/screenshots/04-settings-llm.png) |
| 文件面板（项目文件树 + 预览 + 任务摘要） | ![文件面板](docs/screenshots/09-file-viewer.png) |
| 电脑控制面板 | ![电脑控制](docs/screenshots/10-computer-control-panel.png) |
| 语音球 | ![语音球](docs/screenshots/11-voice-orb.png) |
| 真实网页浏览 | ![真实网页](docs/screenshots/12-browser-real-web.png) |

## 项目结构

```text
electron/              Electron 主进程、预加载脚本和桌面窗口控制
src/index.js           Agent 主循环、调度、任务状态和启动流程
src/api.js             本地 HTTP 服务、SSE、WebSocket、设置和管理接口
src/llm.js             LLM 流式调用、工具调用执行和重试保护
src/config.js          Provider、模型、语音、社交、搜索和安全配置
src/db.js              SQLite 数据表、索引和持久化读写
src/memory/            记忆识别、注入、线程、焦点、召回和整理
src/context/           运行时上下文、规则、关键词和片段选择
src/capabilities/      工具 schema、执行器、沙箱和工具市场
src/social/            社交平台连接器和消息路由
src/voice/             云端 ASR、TTS 服务和语音相关逻辑
src/ui/brain-ui/       Brain UI 前端、ACUI 组件和可视化面板
scripts/               构建、探测、修复、冒烟测试和辅助脚本
sandbox/               Agent 工作区与生成内容存放区
data/                  本地运行数据，打包时不会带入安装包
```

## 运行方式

建议使用 Node.js 22.12 或更高的 LTS 版本（`@electron/rebuild` 要求 Node.js ≥22.12）。`npm start`、`npm run start:backend` 和 `npm run dev` 支持 Windows、macOS 和 Linux；后端启动时会加载项目根目录中存在的 `.env`，没有该文件也可启动。

先安装依赖：

```bash
npm install
```

启动桌面应用：

```bash
npm start
```

Windows 上需要从 iPad、手机或另一台电脑访问时，可使用安全局域网脚本（依赖 Windows PowerShell 证书工具）：

```bash
npm run start:lan
```

该命令会生成长期有效的本地根证书和当前局域网地址对应的 HTTPS 服务证书，并在终端输出：

- 根证书安装地址；
- 带局域网配对口令的 HTTPS 访问地址。

iPad 首次使用时，需要安装根证书描述文件，并在“设置 → 通用 → 关于本机 → 证书信任设置”中启用完全信任。配对口令通过 URL fragment 传递，页面保存后会立即从地址栏移除。语音配置仍只保存在运行 Ella 的主机上，不会复制到移动设备。

也可以直接在桌面端打开“设置 → 安全 → 局域网访问”。开启并重启后，页面会显示可复制的完整访问链接、根证书二维码和访问二维码；如果主机有多个局域网地址，可以在下拉框中切换。

桌面窗口与局域网浏览器共用主机上的聊天数据库：新消息会实时同步，页面重新获得焦点或 SSE 重连时也会自动补齐。语音回复只在发起该次语音输入的窗口或浏览器标签页播放，其他已打开的客户端只同步文字。

只启动本地后端：

```bash
npm run start:backend
```

开发时自动重启后端：

```bash
npm run dev
```

Windows 上也可以用以下脚本启动局域网桌面端或后端；macOS/Linux 请使用桌面端“设置 → 安全 → 局域网访问”：

```bash
npm run start:lan
npm run start:backend:lan
```

## 配置

首次启动后会进入激活页，填写已支持 Provider 的 API Key，并选择端点支持的 API 格式：Responses API 或 Chat Completions API。自定义端点也支持两种格式；Base URL 填写 API 根地址（如 `https://example.com/v1`），不用附加 `/responses` 或 `/chat/completions`。格式会随各 Provider 配置保存，旧配置继续使用 Responses。也可以通过 `.env` 提供环境变量：

```env
LLM_PROVIDER=minimax
MINIMAX_API_KEY=your_key
```

常用配置可以在 Brain UI 的设置页中完成：

- 模型 Provider、API 格式、模型、温度和 API Key。修改 API 格式会先验证连接；当前工具调用链保持原连接，新设置从下一次对话回合生效。
- 语音识别、TTS Provider、音色和凭证。
- 社交平台连接参数。
- 嵌入、网页搜索和安全开关。
- Agent 名称、UI 行为和媒体相关偏好。

配置会持久化到本地数据目录。局域网业务接口需要配对口令；浏览器通过配对链接建立短期 HttpOnly 会话，以访问聊天、实时消息和媒体。原生 API 客户端使用 `Authorization: Bearer <口令>`，并需开启局域网访问。页面和配对证书等启动资源可以匿名加载；跨源页面及 `Origin: null` 请求不能调用业务接口。

## Web 入口

本地服务默认监听：

```text
http://127.0.0.1:3721
```

常用页面：

| 页面 | 地址 | 用途 |
| --- | --- | --- |
| Brain UI | `/brain-ui` | 主界面、聊天、状态、设置和可视化 |
| 激活页 | `/activation` | 首次配置 API Key |
| 运行状态 | `/status` | 查看循环、任务和记忆概览 |
| 配额状态 | `/quota` | 查看当前请求与限流状态 |
| Turn Trace | `/turn-trace` | 查看回合级运行轨迹 |

如果 Electron 启动时默认端口被占用，主进程会自动寻找可用端口并加载对应地址。

## 常用 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/message` | 发送一条用户消息到主循环 |
| `GET` | `/events` | 订阅 SSE 事件流 |
| `GET` | `/status` | 获取运行状态 |
| `GET` | `/quota` | 获取配额与限流信息 |
| `GET` | `/memories` | 查询记忆 |
| `PATCH` | `/memories/:id` | 更新记忆 |
| `DELETE` | `/memories/:id` | 删除记忆 |
| `GET` | `/conversations` | 查询最近对话 |
| `GET` | `/settings` | 获取设置摘要 |
| `POST` | `/activate` | 写入 Provider 配置并激活 |
| `POST` | `/settings/model` | 切换模型 |
| `POST` | `/settings/models` | 从提供商动态读取模型列表（区分未配置、未公开目录 API、缓存及内置兜底） |
| `POST` | `/settings/temperature` | 调整温度 |
| `GET` | `/settings/heartbeat` | 获取心跳开关和默认间隔 |
| `POST` | `/settings/heartbeat` | 保存心跳开关和默认间隔 |
| `GET` | `/settings/voice` | 获取语音识别设置 |
| `POST` | `/settings/voice` | 保存语音识别设置 |
| `GET` | `/settings/tts` | 获取 TTS 设置 |
| `POST` | `/settings/tts` | 保存 TTS 设置 |
| `POST` | `/tts/stream` | 流式生成语音 |
| `GET` | `/social/wechat-clawbot/qr` | 获取微信桥接二维码状态 |
| `POST` | `/social/wechat-clawbot/logout` | 退出微信桥接 |
| `POST` | `/admin/stop` | 暂停主循环 |
| `POST` | `/admin/start` | 恢复主循环 |
| `POST` | `/admin/restart` | 重启应用进程 |
| `POST` | `/admin/reset-memories` | 清空记忆和对话 |
| `POST` | `/admin/reset-files` | 清空沙箱文件 |

部分接口还用于 Brain UI 内部面板，例如热点、文档、人物卡片、媒体历史、AI 视频面板、ACUI 和云端语音识别。

普通 JSON 请求体默认限制为 1 MiB，超限返回 HTTP 413。聊天 `/message` 的完整请求体限制为 30 MiB，以兼容 base64 图片；文件资源、知识导入和视频接口使用各自的有限上传上限。

## 数据与持久化

Ella 的长期状态主要保存在本地 SQLite 数据库中，包括：

- 对话记录、参与者身份和用户画像。
- 记忆节点、记忆关系、全文检索索引和可见性状态。
- 行动日志、工具结果摘要和回合轨迹。
- 提醒、预取任务、预取缓存和 UI 信号。
- 媒体历史、音乐库和 AI 视频记录。
- 焦点线程、承诺状态和旧焦点栈迁移结果。
- 微信桥接凭证与各类本地配置。

`sandbox/` 用作 Agent 的工作区，适合放置生成文件、临时项目、下载内容和媒体产物。`data/` 是运行数据目录，打包时会被排除。

## 工具系统

工具 schema 按能力拆分在 `src/capabilities/schemas/` 下，运行时由 `src/capabilities/schemas.js` 汇总。主循环会根据当前消息、任务状态、最近行动日志、UI 信号和可用 Provider 能力选择本轮要暴露给模型的工具，避免每轮都注入完整工具集。

内置工具覆盖这些方向：

- 给用户或外部渠道发送消息。
- 读取、列目录、写入和删除文件。
- 执行 Shell 命令和管理长运行进程。
- 搜索网页、抓取网页、读取浏览器内容。
- 搜索、召回、写入、合并和降权记忆。
- 管理提醒和预取任务。
- 展示、更新和关闭 ACUI 卡片。
- 生成语音、控制媒体面板、管理音乐和生成视频。
- 委托本地 Agent 执行子任务。
- 复核已完成工作。

工具市场允许安装自定义工具。安装后的工具会持久化在沙箱相关目录中，并在后续回合按需加入可用工具列表。

## Brain UI

Brain UI 是项目的主要操作界面，前端位于 `src/ui/brain-ui/`。它负责展示：

- 多渠道聊天和实时思考流。
- 记忆图、焦点线程和当前任务状态。
- 热点信息、文档知识、人物卡片和系统提示预览。
- 语音面板、TTS 效果、微信二维码弹窗和设置页。
- ACUI 卡片，如天气、自检、唤醒、图片、视频和安全确认。

前端通过 HTTP、SSE 和 WebSocket 与后端通信。Electron 预加载脚本会额外提供桌面端能力，例如窗口缩放、更新状态和外链打开。

## 测试与维护脚本

常用脚本：

```bash
npm run smoke:tools
npm run smoke:brain-ui
npm run smoke:social
npm run test:rule-context
npm run test:complex-task
npm run test:relevance
npm run test:section-gate
npm run test:agent-skills
npm run test:config-upgrade
npm run test:llm-protocols
```

`test:llm-protocols` 使用项目自带 Electron 的 Node 运行时匹配 SQLite 原生模块，在临时数据目录运行双协议、工具循环、配置和界面回归；模型请求仅连接本机模拟 SSE 服务，不调用付费 API。

记忆修复和配置探测：

```bash
npm run repair:memories:dry
npm run repair:memories
npm run probe:config-upgrade
```

打包 Windows 安装包：

```bash
npm ci
npm run build:win
```

Windows 构建目前只支持 x64，必须在 x64 Windows Node 进程中执行。构建脚本会检查
Windows 版 Sharp、Sherpa ONNX、ONNX Runtime、better-sqlite3 和 Node
runtime，并在打包后运行真实产物 smoke test。正式发布时使用
`npm run build:win:release`；该命令要求最终 NSIS 安装器具有有效的 Authenticode 签名。

发布到 GitHub Releases：

```bash
npm run publish
```

## 更新检查（非强制）

桌面端通过 GitHub Releases API 检查最新版本：

- 接口：`https://api.github.com/repos/David-chinese-wei/Ella/releases/latest`
- 本地版本与最新 Release 的 `tag_name`（如 `v1.0.00`）做纯版本号比较，支持 `1.0.00` 与 `1.0.0` 等价。
- 启动后延迟检查一次，也可在「设置 → 关于」中点击版本号旁的「检查更新」液态玻璃按钮。
- **非强制更新**：发现新版本只显示提示与「前往下载」按钮，由用户自行打开 GitHub Releases 页面选择对应平台安装包，不会自动下载或强制安装。
- 安装包内的 `app-update.yml` 也指向该 GitHub 仓库（`provider: github`）。

## 界面与主题

- 主界面、右侧快捷栏、文件面板弹出菜单、任务命名弹窗与独立对话窗口统一跟随 `data-theme` 自动切换浅色 / 深色液态玻璃，避免浮层与背景明暗错位。
- 右侧快捷栏默认折叠，鼠标移到屏幕右缘附近或点击展开按钮时展开，支持固定；内含多模型厂商/模型切换、推理强度、模型温度以及窗口快捷入口。
- 文件面板内含「文件 / 代码变更 / 浏览器 / 任务摘要」四个标签，代码变更不再单独开窗口；辅助窗口按命令执行窗口同款避让原则自动排布。
- 「独立对话」为普通轻量聊天窗口，与主界面共享上下文；粒子云相关功能已移除，语音球保留。

## 工作空间与任务目录

- 有效工作目录统一为「任务目录 > 空间目录 > sandbox」（`getEffectiveWorkspaceCwd()`），文件读写、Shell 命令、文件面板、代码变更与新建文件全部遵循这一口径，不会退回安装目录或 C 盘默认沙盒。
- 每个任务可通过工作空间列表中的 📁 按钮单独指定工作目录；未指定则继承所属空间。
- 新建空间在后端创建后立即激活；`GET /workspaces` 返回 `effectiveCwd`，文件面板与任务切换保持同步。

## 安全与访问控制

- 默认只允许本机访问本地服务。
- 敏感路径包括激活、设置、管理和记忆修改接口。
- 可以通过环境变量显式允许局域网访问。
- 可以通过 API Token 让远程请求携带凭证访问。
- 文件与工具能力经过执行器统一路由，部分危险操作会进入确认或策略流程。
- Electron 桌面端启用上下文隔离，前端通过预加载桥接访问必要能力。

## License

[MIT License](./LICENSE)

## 浏览器架构

默认使用 Ella 内置浏览器（WebContentsView 宿主 + `ellaChromeBridge` + CDP，`browser_*` 工具统一通过 `embedded` 后端调度，独立窗口 1280×840）。可在「设置 → 高级功能 → 外部浏览器控制」切换为 Google Chrome（9222）、Microsoft Edge（9223）或 BrowserSkill 后端；外部浏览器使用独立调试端口与专用配置目录，不干扰日常浏览器。详见 [BrowserSkill 后端说明](docs/browserskill-backend.md)。

## 分支与签名

- `main`：稳定开源版（无历史内置 Key，无历史凭据）
- `release/1.0.00`：1.0.00 正式交付分支
- `dev`：后续开发分支

三平台安装包使用自签名证书 `small-star-wei / dianxingkeji` 签名（macOS / Linux 强制自签名，Windows 同步 Authenticode 自签名；Linux 附 GPG 分离签名 `.asc`），仅用于开源自分发，不用于商业用途。证书与私钥不入库。
