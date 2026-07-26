# AIGC 创作工作台 — 设计文档

日期：2026-07-26　状态：定稿

## 1. 目标与范围

一个**单用户、本地自部署**的 AI 图片/视频生成工作平台。核心诉求：

1. **5 大基础生成功能**：文生图、图生图、文生视频、图生视频、视频生视频。
2. **模型来源双通道**：公开 API（OpenAI 兼容聚合站、Gemini、可灵、海螺、阿里百炼等）+ 自部署 ComfyUI。
3. **自定义模型配置**：文本（LLM）、图片、视频三类模型均可由用户自行添加/编辑（协议、Base URL、API Key、模型名、默认参数），可测试连通性。
4. **无限画布**：参考 liblib.tv / tapnow.ai —— 无限缩放的节点式工作区，节点承载文本/图片/视频，连线即数据流，模型是节点间的"变换"。操作要简单顺手。
5. **视频工作流（长视频流水线）**：单段生成 ≤15s；超长视频（如 2 分钟）通过"剧本→分镜→逐镜生成→尾帧续接→拼接成片"的流水线完成。工作流保持"适当复杂"——线性分镜表，不做自由节点编排。
6. **资产库**：所有生成/上传的图片视频统一入库，可检索、查看生成参数、复用、下载。
7. 页面美观、操作清晰；不需要多用户/鉴权。

**不做**（YAGNI）：多租户与权限、云存储、计费、社区分享、音频生成（预留扩展位）、3D。

## 2. 参考项目吸收的模式

| 来源 | 采纳 |
|---|---|
| nova-image-studio | 按模型条目独立存凭据的注册表；SQLite 任务表 + 内存队列 + 实时推送（兜底轮询）；启动时清理中断任务；幂等完成处理 |
| OpenMontage | 尾帧续接（clip N 尾帧 → clip N+1 首帧参考）；拼接前 ffprobe 归一化；concat demuxer 一次成片 + xfade 链；统一风格提示词层保证跨镜头一致性；ComfyUI workflow JSON 参数注入 |
| MoneyPrinterTurbo | 分阶段 checkpoint 的可恢复任务；进度百分比上报；"降级不失败"；分段临时文件 + 最后一次 concat 避免多次转码 |
| liblib.tv / tapnow.ai | 画布交互模型：双击放节点、拖拽连线、上游输出即下游输入、就地生成结果落回画布 |
| huobao-drama | **声明式适配器模式**：适配器只做 buildGenerateRequest/parseGenerateResponse/buildPollRequest/parsePollResponse/extractUrl，共享执行器统一 HTTP+轮询；Hono+Drizzle+better-sqlite3 全 TS 栈验证可行；具体协议参考（minimax/volcengine/vidu/ali/gemini/openai） |
| Toonflow / waoowaoo | 佐证 better-sqlite3 + p-limit 并发限制 + 任务日志的组合；短剧"剧本→角色→分镜→成片"流程与我们的视频工作流一致，但其复杂度（角色库/配音/多集）超出本项目范围，不引入 |
| 避开的坑 | 单文件巨型后端、无迁移、字符串化结果协议、凭据只存内存、无视频异步轮询模式 |

## 3. 技术栈

- **仓库结构**：pnpm workspace 单仓 —— `server/`（后端）+ `web/`（前端）+ `shared/`（共享类型）。
- **后端**：Node 24 + TypeScript + **Fastify**；**better-sqlite3 + Drizzle ORM**（含迁移）；**SSE** 推送任务事件（EventSource 自动重连，天然兜底）；`ffmpeg-static`（已验证 WSL2 可用）做视频拼接/抽帧/归一化；`sharp` 做缩略图。
- **前端**：**Vite + React 19 + TypeScript**；Tailwind CSS v4 + shadcn/ui 风格组件；zustand（本地状态）+ TanStack Query（服务端状态）；**@xyflow/react (React Flow 12)** 驱动无限画布；react-router v7；lucide-react 图标。UI 全中文、深色主题为主。
- **存储**：`data/app.db`（SQLite, WAL）+ `data/assets/`（原始文件）+ `data/thumbs/`（缩略图）。后端静态服务。

选型理由：全 TS 单语言栈便于共享类型；SQLite 零运维符合单用户自部署；React Flow 提供画布平移/缩放/选择/连线的成熟交互，把工期留给生成逻辑本身；SSE 比 WebSocket 少一套心跳/重连代码。

## 4. 架构

```
web (Vite/React SPA)
  ├─ 生成工作台（5 大基础功能的表单式快捷路径）
  ├─ 无限画布（React Flow 节点式创作）
  ├─ 视频工作流（分镜表驱动的长视频流水线）
  ├─ 资产库
  └─ 模型配置
        │ REST + SSE
server (Fastify)
  ├─ routes/（REST API + SSE /events + 静态资产）
  ├─ queue/（任务队列：并发槽、重试、取消、恢复）
  ├─ providers/（协议适配器注册表）
  │    ├─ text: openai-chat
  │    ├─ image: openai-image | gemini-image | comfyui-image
  │    └─ video: openai-video(Sora风) | dashscope(万相) | kling | minimax | comfyui-video
  ├─ pipeline/（长视频流水线编排：分镜→逐镜→续接→拼接）
  ├─ media/（ffmpeg 封装：抽尾帧、归一化、concat、xfade、缩略图）
  └─ db/（Drizzle schema + 迁移）
```

### Provider 适配器契约（声明式，借鉴 huobao-drama）

适配器**不直接发 HTTP**，只声明如何构建请求与解析响应；共享执行器统一处理 fetch、超时、重试、轮询节奏、进度上报与取消：

```ts
interface ProviderAdapter {
  protocol: string;          // 'openai-image' | 'kling-video' | 'comfyui-video' ...
  kind: 'text' | 'image' | 'video';
  buildSubmit(req: GenerateRequest, m: ModelConfig): HttpRequestSpec;
  parseSubmit(json: unknown): { taskId?: string; result?: MediaOutput[] }; // 同步返回或异步任务
  buildPoll?(taskId: string, m: ModelConfig): HttpRequestSpec;
  parsePoll?(json: unknown): { status: 'running'|'succeeded'|'failed'; progress?: number;
                               result?: MediaOutput[]; error?: string };
  testRequest?(m: ModelConfig): HttpRequestSpec;   // 测试连接
}
```

- 视频类适配器统一为 **submit → poll** 异步模式；ComfyUI 例外（自管 WebSocket/历史查询），以 `CustomAdapter.execute()` 逃生舱实现。
- 首批实现协议：文本 `openai-chat`；图片 `openai-image`、`gemini-image`、`comfyui-image`、`mock`；视频 `openai-video`(Sora 风格)、`dashscope-video`(阿里万相)、`kling-video`(可灵)、`minimax-video`(海螺)、`volcengine-video`(即梦/Seedance)、`comfyui-video`、`mock`。后续加协议 = 新增一个声明文件。
- ComfyUI 适配器：用户上传/粘贴 workflow JSON 模板 + 声明注入点（提示词、图片、种子、尺寸等映射到节点 ID/字段），适配器负责上传输入图、注入参数、`/prompt` 提交、WebSocket/轮询进度、取回输出。
- 结果统一为结构化 `GenerationResult { files: {url|base64|path, mime}[], seed?, raw? }`，落盘入资产库。**不用字符串协议。**

### 数据模型（SQLite）

- `model_configs`：id, kind(text/image/video), name, protocol, base_url, api_key, model, params_json(默认参数/能力声明: 支持的分辨率、时长上限、是否支持尾帧参考、并发数), comfy_template_json, enabled, sort。
- `tasks`：id, type(t2i/i2i/t2v/i2v/v2v/pipeline-shot/assemble…), status(queued/running/succeeded/failed/canceled), model_config_id, input_json, progress, error, cost_ms, created/started/finished_at, parent_id(流水线子任务), origin(workbench/canvas/pipeline), origin_ref(画布节点或分镜 id)。
- `assets`：id, kind(image/video), path, thumb_path, width, height, duration, size, source_task_id, meta_json(提示词/种子/模型), favorite, created_at。
- `canvases`：id, name, doc_json(React Flow 节点+边), updated_at。
- `video_projects`：id, name, idea, script_json(剧本), shots_json(分镜数组: prompt/时长/模型/首帧资产/尾帧续接开关/生成任务 id/选定资产 id), assemble_json(转场/音乐/输出参数), final_asset_id, updated_at。
- `settings`：k/v（默认模型、并发数、代理等）。

### 任务队列

- 内存队列 + SQLite 持久化：提交即写库，按模型并发上限调度（各模型条目可配并发，默认 2）。
- 事件经 SSE 广播：`task.updated {id, status, progress, resultAssetIds}`；前端 TanStack Query 失效刷新。
- 启动恢复：`running/queued` 任务标记为 failed(interrupted)，可一键重试。
- 取消：AbortSignal 贯穿适配器；流水线任务级联取消。

## 5. 功能设计

### 5.1 生成工作台

左侧参数面板（模式切换：文生图/图生图/文生视频/图生视频/视频生视频），右侧结果流（网格、实时进度卡片）。参数：模型选择、提示词（带 LLM 一键扩写/翻译，用已配置的文本模型）、负面提示词、尺寸/比例、时长（视频）、种子、参考图/视频上传或从资产库选取、生成数量。每张结果卡：重新生成、以图生图、以图生视频、进画布、收藏、下载。

### 5.2 无限画布

React Flow 无限工作区，交互对齐 liblib/tapnow：

- **双击空白处**：快捷菜单放置节点 —— 文本节点、图片节点（上传/资产库/粘贴）、视频节点、**生成节点**（选模型+参数）。
- **连线即输入**：文本→生成 = 提示词；图片→生成 = 参考图/首帧；视频→生成 = v2v 输入。生成节点运行后，结果作为新的图片/视频节点自动落在其右侧并连线，支持一次多张分叉。
- 节点操作：拖动、框选、复制粘贴、删除、对齐吸附；图片节点可预览放大；生成节点显示实时进度。
- 结果节点带快捷按钮：再次生成、作为新生成节点的输入、发送到视频工作流当首帧。
- 画布自动保存（防抖落库），多画布管理（新建/重命名/删除/缩略图列表）。
- 小地图 + 缩放控件 + 空格拖拽平移；快捷键（Del 删除、Ctrl+C/V、Ctrl+Z 撤销重做）。

### 5.3 视频工作流（长视频）

线性三步，刻意不做自由节点编排：

1. **剧本**：输入创意/主题 + 目标总时长 + 风格描述 → 文本模型生成剧本与分镜建议（可跳过手写）。
2. **分镜表**：卡片列表，每镜：画面提示词、时长（≤15s，超长自动拆分建议）、生成方式（文生视频/图生视频）、首帧图（可先文生图产出再确认）、**尾帧续接开关**（默认开：上一镜成片尾帧自动作为本镜首帧参考，保证连贯）、模型选择、状态。支持增删排序、逐镜生成/重生成、并行生成无续接依赖的镜头、每镜多候选选片。
3. **合成**：转场（硬切/交叉淡化/黑场过渡）、可选背景音乐（本地上传）、输出分辨率帧率 → ffmpeg 归一化各镜 → concat/xfade 成片 → 入资产库。

流水线为父任务 + 逐镜子任务，checkpoint 落库，可中断恢复；单镜失败不拖垮整体，可单独重试。

### 5.4 资产库

网格瀑布流（虚拟滚动），筛选（类型/收藏/来源/模型/日期）、搜索提示词；详情抽屉展示完整生成参数并支持"复用参数再生成"；批量选择删除/下载；上传入库。

### 5.5 模型配置

三个分区（文本/图片/视频模型），每条：名称、协议下拉、Base URL、API Key、模型名、默认参数、并发上限、（ComfyUI 协议）workflow 模板 JSON + 注入点映射编辑器、**测试连接**按钮、启用开关。内置常见协议预设模板一键填充。默认模型选择存 settings。

## 6. 错误处理与健壮性

- 适配器统一错误分类：可重试（429/5xx/超时，指数退避自动重试 ≤2 次）vs 终态（4xx 参数/密钥错误，直接失败并给出人话提示）。
- Base URL 配错返回 HTML 的探测（isLikelyHtmlResponse 模式）。
- 长视频流水线：每镜独立 checkpoint；合成前校验所有镜头资产存在；ffmpeg 失败保留中间产物与日志。
- 资产文件与 DB 记录的孤儿清理（启动扫描）。
- API Key 仅存本地 SQLite，接口返回时脱敏。

## 7. 测试策略

- 后端：vitest 单测覆盖适配器请求构造/响应解析（mock HTTP）、队列调度、ffmpeg 命令构造；一条使用 mock provider 的端到端任务流集成测试。
- **mock provider**（内置 `mock` 协议，生成占位图/视频）：无真实 API Key 也能全链路演示与测试。
- 前端：关键 store 与参数表单逻辑单测；整体以手动 + Playwright 冒烟为主。

## 8. 里程碑

1. 骨架：仓库/构建/DB/队列/SSE/静态服务 + mock provider 全链路打通。
2. 5 大基础功能 + 生成工作台 + 资产库。
3. 真实适配器：openai-image/gemini/comfyui + openai-video/dashscope/kling/minimax/volcengine/comfyui。
4. 无限画布。
5. 视频工作流（剧本→分镜→续接→合成）。
6. 模型配置页 + UI 打磨 + 端到端验证。
