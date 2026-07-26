# AIGC 创作工作台 — 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 单用户自部署的 AI 图片/视频生成平台：5 大基础生成 + 无限画布 + 长视频工作流 + 自定义模型配置。

**Architecture:** pnpm workspace 单仓：`server/`（Fastify + Drizzle + better-sqlite3 + SSE + 内存任务队列 + 声明式 Provider 适配器 + ffmpeg 流水线）、`web/`（Vite + React 19 + Tailwind v4 + zustand + TanStack Query + React Flow）、`shared/`（TS 类型契约）。文件落盘 `data/`，无鉴权。

**Tech Stack:** Node 24, TypeScript 5.x (strict), Fastify 5, drizzle-orm + better-sqlite3, ffmpeg-static, sharp, vitest; React 19, Vite 7, Tailwind CSS v4, @xyflow/react 12, @tanstack/react-query 5, zustand 5, react-router 7, lucide-react, sonner(toast)。

## Global Constraints

- 全 UI 中文，深色主题为主；spec: docs/superpowers/specs/2026-07-26-aigc-workbench-design.md。
- 单用户、无鉴权、无多租户。API Key 明文存本地 SQLite，GET 返回时脱敏为 `sk-***abc`（保留尾 3 位），前端编辑时空值=不修改。
- 端口：server 8787，web dev 5173（proxy /api → 8787）。生产：server 静态托管 `web/dist`。
- 所有生成结果必须落盘为资产（`data/assets/YYYYMM/<id>.<ext>`）并写 `assets` 表；接口间禁止裸 base64 字符串协议。
- 任务事件统一经 SSE `/api/events` 推送 `{type:'task.updated', task: TaskDTO}`。
- 每个任务提交即写库；进程重启时将 queued/running 标记为 `failed`, error=`interrupted`。
- 视频单片段时长上限 15s（clamp）；更长时长必须走视频工作流拼接。
- ffmpeg 一律用 `ffmpeg-static` 提供的二进制，spawn 调用，不用 fluent-ffmpeg。
- 提交信息用 conventional commits；git author `zz <zhangaa615@gmail.com>`。
- 测试命令：`pnpm -C server test`（vitest run）。前端以构建通过 + 手动/脚本冒烟为准。

---

## 全局契约（所有任务的对齐基准）

### shared/src/types.ts（Task 1 创建，后续任务只增不改已有字段）

```ts
export type ModelKind = 'text' | 'image' | 'video';
export type TaskType = 't2i' | 'i2i' | 't2v' | 'i2v' | 'v2v' | 'assemble';
export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export type TaskOrigin = 'workbench' | 'canvas' | 'pipeline';

export interface ModelConfigDTO {
  id: number; kind: ModelKind; name: string; protocol: string;
  baseUrl: string; apiKey: string;          // GET 时脱敏
  model: string;                            // 模型名，如 'wan2.2-t2v-plus'
  params: Record<string, unknown>;          // 默认参数 & 能力：maxDuration, sizes[], concurrency...
  comfyTemplate?: ComfyTemplate | null;     // 仅 comfyui-* 协议
  enabled: boolean; sort: number;
}
export interface ComfyTemplate {
  workflow: Record<string, any>;            // ComfyUI API-format graph JSON
  inputs: { key: 'prompt'|'negativePrompt'|'image'|'video'|'seed'|'width'|'height'|'duration'|string;
            nodeId: string; field: string }[]; // 注入点: workflow[nodeId].inputs[field]=value
  outputNodeId?: string;                    // 缺省自动找 SaveImage/SaveVideo/VHS 节点
}

export interface GenerateInput {
  prompt?: string; negativePrompt?: string;
  width?: number; height?: number; aspectRatio?: string;
  duration?: number; seed?: number; count?: number;      // count 仅图片, 1-4
  refAssetIds?: number[];        // i2i 参考图 / i2v 首帧 / v2v 输入视频（资产 id）
  tailAssetId?: number;          // i2v 尾帧参考（可选，续接用）
  extra?: Record<string, unknown>;
}

export interface TaskDTO {
  id: number; type: TaskType; status: TaskStatus; origin: TaskOrigin;
  originRef?: string | null;     // canvas:<canvasId>:<nodeId> | shot:<projectId>:<shotId>
  parentId?: number | null;
  modelConfigId?: number | null; modelName?: string;
  input: GenerateInput; progress: number;                 // 0-100
  error?: string | null; resultAssetIds: number[];
  createdAt: number; startedAt?: number | null; finishedAt?: number | null;
}

export interface AssetDTO {
  id: number; kind: 'image' | 'video' | 'audio'; url: string; thumbUrl?: string | null;
  width?: number | null; height?: number | null; duration?: number | null; size: number;
  sourceTaskId?: number | null; favorite: boolean; createdAt: number;
  meta: { prompt?: string; negativePrompt?: string; seed?: number;
          modelName?: string; protocol?: string; taskType?: TaskType } & Record<string, unknown>;
}

export interface ShotDTO {
  id: string;                    // nanoid
  prompt: string; duration: number;          // 秒, 1-15
  mode: 't2v' | 'i2v';
  firstFrameAssetId?: number | null;         // i2v 首帧
  chainTail: boolean;                        // 尾帧续接开关（默认 true）
  modelConfigId?: number | null;             // 覆盖项目默认
  taskId?: number | null;                    // 最近一次生成任务
  candidateAssetIds: number[]; selectedAssetId?: number | null;
}
export interface VideoProjectDTO {
  id: number; name: string; idea: string; style: string; targetDuration: number;
  script: string;                            // LLM 生成或手写的剧本文本
  shots: ShotDTO[];
  assemble: { transition: 'cut'|'xfade'|'fadeblack'; transitionDuration: number;
              musicAssetId?: number | null; width: number; height: number; fps: number };
  defaultVideoModelId?: number | null; defaultImageModelId?: number | null;
  finalAssetId?: number | null; updatedAt: number;
}

export interface CanvasDTO { id: number; name: string; doc: { nodes: any[]; edges: any[] }; updatedAt: number; }

export interface SettingsDTO {
  defaultTextModelId?: number | null; defaultImageModelId?: number | null;
  defaultVideoModelId?: number | null; maxGlobalConcurrency: number;   // default 4
}
```

### DB schema（server/src/db/schema.ts, Task 2）

表：`model_configs`, `tasks`, `assets`, `canvases`, `video_projects`, `settings`(k,v json)。列与 DTO 一一对应（json 列存 `input/params/meta/shots/assemble/doc`），整型时间戳（ms）。索引：tasks(status), tasks(parent_id), assets(created_at desc), assets(source_task_id)。

### REST API（server, 前缀 /api）

| Method Path | 说明 |
|---|---|
| GET /events | SSE：task.updated |
| GET /health | {ok:true, version} |
| POST /generate | body {type, modelConfigId, input, origin?, originRef?} → TaskDTO（入队） |
| GET /tasks?status=&origin=&limit= | TaskDTO[]（默认最近 100） |
| GET /tasks/:id | TaskDTO |
| POST /tasks/:id/cancel | 取消（级联子任务） |
| POST /tasks/:id/retry | 复制 input 重新入队 → 新 TaskDTO |
| GET /assets?kind=&favorite=&q=&limit=&offset= | {items: AssetDTO[], total} |
| GET /assets/:id | AssetDTO |
| PATCH /assets/:id | {favorite?} |
| DELETE /assets/:id | 删文件+缩略图+记录 |
| POST /assets/upload | multipart → AssetDTO（图/视频/音频） |
| GET /files/* | 静态资产（data/ 下） |
| CRUD /model-configs | GET 列表(脱敏)/POST/PATCH/:id/DELETE/:id |
| POST /model-configs/:id/test | {ok, message, latencyMs} |
| GET/PATCH /settings | SettingsDTO |
| POST /llm/expand | {text, mode:'expand'|'translate', modelConfigId?} → {text}（用文本模型扩写提示词） |
| CRUD /canvases | GET 列表(不含doc)/GET /:id/POST/PATCH /:id(重命名或存doc)/DELETE |
| CRUD /video-projects | 同上 |
| POST /video-projects/:id/script | {idea?, style?, targetDuration?} → 调 LLM 生成 {script, shots:ShotDTO[]}并落库 |
| POST /video-projects/:id/shots/:shotId/generate | 生成该镜 → TaskDTO |
| POST /video-projects/:id/generate-all | 依 chainTail 拓扑逐镜/并行入队 → {taskIds} |
| POST /video-projects/:id/assemble | 合成 → TaskDTO(type=assemble) |

### Provider 适配器契约（server/src/providers/types.ts, Task 5）

```ts
export interface HttpRequestSpec {
  url: string; method: 'GET'|'POST';
  headers: Record<string,string>; body?: unknown;       // JSON.stringify by executor
  timeoutMs?: number;                                    // default 120_000
}
export interface MediaOutput { kind: 'image'|'video';
  data: { url: string } | { base64: string; mime: string }; seed?: number; }
export interface SubmitResult { taskId?: string; outputs?: MediaOutput[] }   // 二选一
export interface PollResult { status: 'running'|'succeeded'|'failed';
  progress?: number; outputs?: MediaOutput[]; error?: string }
export interface AdapterCtx { model: ResolvedModelConfig;                    // apiKey 明文
  loadAssetAsBase64(id: number): Promise<{ base64: string; mime: string }>;
  loadAssetAsUrl(id: number): Promise<string>; }        // ComfyUI 上传等场景
export interface DeclarativeAdapter {
  protocol: string; kind: ModelKind;
  buildSubmit(input: GenerateInput, ctx: AdapterCtx): Promise<HttpRequestSpec>;
  parseSubmit(json: unknown): SubmitResult;
  buildPoll?(taskId: string, ctx: AdapterCtx): HttpRequestSpec;
  parsePoll?(json: unknown): PollResult;
  pollIntervalMs?: number;                               // default 3000
  buildTest?(ctx: AdapterCtx): HttpRequestSpec;
}
export interface CustomAdapter {                          // ComfyUI / mock 逃生舱
  protocol: string; kind: ModelKind; custom: true;
  execute(input: GenerateInput, ctx: AdapterCtx, signal: AbortSignal,
          onProgress: (p: number) => void): Promise<MediaOutput[]>;
  test?(ctx: AdapterCtx): Promise<{ ok: boolean; message: string }>;
}
export type ProviderAdapter = DeclarativeAdapter | CustomAdapter;
```

执行器 `server/src/providers/executor.ts`：`runAdapter(adapter, input, ctx, signal, onProgress): Promise<MediaOutput[]>` —— 统一 fetch（undici 全局）、JSON 解析、HTML 响应探测（Content-Type 或 `<html` 前缀 → 报"Base URL 配置错误"）、429/5xx 指数退避重试 2 次、轮询循环（最长 15 分钟）、AbortSignal 贯穿。错误分类：`RetryableError` / `TerminalError`。

### 长视频续接与拼接（Task 20/21 核心算法）

- 续接：`chainTail=true` 的镜头 i，生成前置条件是镜头 i-1 已有 selectedAsset；用 ffmpeg `-sseof -0.25 -frames:v 1` 抽尾帧→存为 image 资产→作为镜头 i 的 `refAssetIds[0]`（i2v 首帧）。`generate-all` 按此依赖串行推进链段，无依赖镜头并行。
- 拼接：每镜 ffprobe 探测 → 不合规(分辨率/fps/无音轨)则转码归一化（scale+pad 到目标、fps、`anullsrc` 补静音）→ `cut` 用 concat demuxer 一次成片；`xfade`/`fadeblack` 用 filter_complex 链式 `xfade`+`acrossfade`，offset 累计 = Σ(duration_k) - i*transitionDuration；配乐则最后 `amix`（音乐 `-stream_loop -1` + `volume=0.3` + 时长截断）。

---

## Phase 0 — 骨架

### Task 1: Monorepo 骨架 + shared 类型

**Files:** Create: 根 `package.json`(workspaces+scripts: dev/build/test), `pnpm-workspace.yaml`, `tsconfig.base.json`(strict), `shared/package.json`, `shared/src/types.ts`(上文全量), `shared/src/index.ts`, `server/package.json`, `server/tsconfig.json`, `server/src/index.ts`(Fastify 启动: /api/health, 静态 web/dist 兜底), `server/src/config.ts`(端口/data 目录/env), `web/`(Vite react-ts 模板 + Tailwind v4 + path alias `@`/`@shared`), `web/vite.config.ts`(proxy /api,/files → 8787)。
**Interfaces:** Produces: `@aigc/shared` 包导出所有 DTO；server `pnpm -C server dev` 起 8787；web `pnpm -C web dev` 起 5173。

- [ ] Step 1: 按上文创建 workspace 与三包；server 依赖 fastify @fastify/cors @fastify/static @fastify/multipart tsx typescript vitest；web 用 `pnpm create vite` 后加 tailwindcss @tailwindcss/vite。
- [ ] Step 2: 验证 `curl localhost:8787/api/health` 返回 `{ok:true}`；web dev 页面可开；`pnpm -C server test` 跑一个 `expect(true)` 占位测试通过。
- [ ] Step 3: Commit `feat: monorepo skeleton (server/web/shared)`。

### Task 2: 数据库层

**Files:** Create: `server/src/db/schema.ts`(六表), `server/src/db/index.ts`(better-sqlite3 + drizzle + WAL + 启动迁移 + interrupted 清理), `server/drizzle.config.ts`, 迁移文件(drizzle-kit generate), Test: `server/test/db.test.ts`。
**Interfaces:** Produces: `db`, `schema`, `initDb(dataDir): {db}`；`markInterruptedTasks()`。

- [ ] Step 1: 写失败测试：initDb 后可插入/读回 model_config；插入 status='running' 任务后重跑 `markInterruptedTasks()` 变 failed/interrupted。
- [ ] Step 2: 实现 schema（列与 DTO 对应，json 用 text+JSON.parse 包装列 helper `jsonText<T>()`），跑测试通过。
- [ ] Step 3: Commit `feat(server): sqlite schema + boot recovery`。

### Task 3: 事件总线 + 任务队列 + mock provider 全链路

**Files:** Create: `server/src/events.ts`(EventEmitter + SSE 序列化), `server/src/queue.ts`, `server/src/providers/types.ts`, `server/src/providers/registry.ts`, `server/src/providers/executor.ts`, `server/src/providers/adapters/mock.ts`(mock-image: sharp 画 512x512 渐变+文字 PNG，2s 假进度；mock-video: ffmpeg lavfi testsrc2+文字 生成 `duration` 秒 mp4), `server/src/routes/tasks.ts`(POST /generate, GET /tasks..., cancel, retry), `server/src/routes/events.ts`(SSE), Test: `server/test/queue.test.ts`。
**Interfaces:** Consumes: Task 2 db。Produces: `enqueueTask(params): TaskDTO`; `cancelTask(id)`; queue 按 modelConfig.params.concurrency(默认2) 与全局并发调度；完成时写 assets（Task 4 的 `saveOutputs`，本任务先以内联最简版落盘）并广播 task.updated。
- [ ] Step 1: 失败测试：enqueue 一个 mock-image 任务 → 轮询 db 至 succeeded，resultAssetIds 长度 1，文件存在；cancel 一个 running 任务 → status=canceled。
- [ ] Step 2: 实现 queue（p-limit 风格计数器自写，无新依赖）、executor、mock 适配器、路由；测试通过。
- [ ] Step 3: 手动验证 SSE：`curl -N localhost:8787/api/events` 期间 POST /generate，能看到事件流。
- [ ] Step 4: Commit `feat(server): task queue + SSE + mock providers end-to-end`。

### Task 4: 资产服务

**Files:** Create: `server/src/assets.ts`(`saveOutputs(taskId, meta, outputs): Promise<number[]>` 下载 url/解码 base64 → data/assets/YYYYMM/、sharp 图片缩略图 400px webp、ffmpeg 视频首帧缩略图 + ffprobe 宽高时长), `server/src/routes/assets.ts`(列表/详情/patch/delete/upload), 静态 `/files/*`, Test: `server/test/assets.test.ts`。Modify: queue 完成路径改用 `saveOutputs`。
**Interfaces:** Produces: `saveOutputs`, `assetToDTO(row)`（url=`/files/assets/...`）。

- [ ] Step 1: 失败测试：saveOutputs 对 base64 PNG 与本地 mp4 文件 url（file:// 或已存在路径）各产出资产行+缩略图存在；DELETE 清文件。
- [ ] Step 2: 实现并通过；upload 走同一管道。
- [ ] Step 3: Commit `feat(server): asset pipeline with thumbnails`。

## Phase 1 — 真实 Provider 与模型配置

### Task 5: 文本适配器 + LLM 服务

**Files:** Create: `server/src/providers/adapters/openai-chat.ts`(CustomAdapter, 非流式 chat.completions), `server/src/llm.ts`(`chatOnce(modelId|undefined, system, user): Promise<string>` 取默认文本模型), `server/src/routes/llm.ts`(POST /llm/expand: mode=expand 用中文系统提示词扩写画面描述; translate 中译英), Test: `server/test/llm.test.ts`(mock fetch)。
**Interfaces:** Produces: `chatOnce` 供 Task 19 剧本生成复用。
- [ ] 实现+测试+commit `feat(server): openai-chat text adapter + prompt expand`。

### Task 6: 图片适配器（openai-image / gemini-image）

**Files:** Create: `server/src/providers/adapters/openai-image.ts`(POST {base}/images/generations; b64_json 优先, 支持 size/n/seed 透传; i2i 用 images/edits multipart 或 gpt-image content 数组, 按 params.i2iMode 选择), `server/src/providers/adapters/gemini-image.ts`({base}/v1beta/models/{model}:generateContent, inlineData base64 输入输出), Test: `server/test/adapters-image.test.ts`(构建请求断言 URL/headers/body 形状；解析样例响应)。
- [ ] 实现+测试+commit `feat(server): openai/gemini image adapters`。

### Task 7: 视频适配器五连（declarative）

**Files:** Create: `server/src/providers/adapters/openai-video.ts`(POST /videos {model,prompt,seconds,size,input_reference?} → id; GET /videos/{id} status=completed → GET /videos/{id}/content 二进制，声明 `binaryResult:true` 由 executor 落临时文件), `dashscope-video.ts`(POST {base}/api/v1/services/aigc/video-generation/generation, header `X-DashScope-Async: enable`, input{prompt,img_url?}, → output.task_id; poll GET /api/v1/tasks/{id}; SUCCEEDED→output.video_url), `kling-video.ts`(JWT 签名 ak/sk→Authorization; POST /v1/videos/text2video 或 image2video{image,image_tail}; poll GET 同路径/{task_id}; data.task_result.videos[0].url), `minimax-video.ts`(POST /v1/video_generation {model,prompt,first_frame_image?} → task_id; poll /v1/query/video_generation?task_id=; Success→file_id→GET /v1/files/retrieve?file_id= → download_url), `volcengine-video.ts`(POST {base}/api/v3/contents/generations/tasks {model,content:[{type:text},{type:image_url}?]} → id; poll GET .../tasks/{id}; succeeded→content.video_url), Test: `server/test/adapters-video.test.ts`(每适配器: buildSubmit 形状 + parseSubmit/parsePoll 用各家样例 JSON)。
**Interfaces:** Consumes: executor 轮询循环；kling 需 `params.accessKey/secretKey`，JWT 用 node:crypto HS256 自实现（无新依赖）。
- [ ] 实现+测试+commit `feat(server): five real video adapters`。

### Task 8: ComfyUI 适配器（image+video）

**Files:** Create: `server/src/providers/adapters/comfyui.ts`(CustomAdapter ×2 共享核心：/upload/image 传参考图 → 注入 ComfyTemplate.inputs（prompt/seed/尺寸/时长/图名）→ POST /prompt {prompt: workflow, client_id} → 轮询 GET /history/{prompt_id}（2s，进度可从 /queue 估算）→ outputs 里找 images/gifs/videos → GET /view?filename= 下载), Test: `server/test/comfyui.test.ts`(注入逻辑：给定模板+input 断言 workflow 被正确改写；输出解析)。
- [ ] 实现+测试+commit `feat(server): comfyui adapter with template injection`。

### Task 9: 模型配置 CRUD + 测试连接 + 种子数据

**Files:** Create: `server/src/routes/model-configs.ts`(CRUD+脱敏+`POST /:id/test`: declarative 用 buildTest 或 buildSubmit dry；custom 用 test()), `server/src/routes/settings.ts`, `server/src/seed.ts`(首次启动插入 mock-image/mock-video/内置协议示例条目 disabled), Test: `server/test/model-configs.test.ts`(脱敏、apiKey 空值不覆盖)。
- [ ] 实现+测试+commit `feat(server): model config CRUD + connection test + seed`。

## Phase 2 — 前端基础

### Task 10: 应用壳与设计系统

**Files:** Create: `web/src/main.tsx`, `web/src/App.tsx`(路由: /generate /canvas /video /assets /settings), `web/src/components/layout/Sidebar.tsx`(图标导航), `web/src/index.css`(Tailwind v4 @theme: 深色底 zinc-950、主色 violet-500、圆角/阴影 tokens), `web/src/lib/api.ts`(typed fetch 封装), `web/src/lib/sse.ts`(EventSource → query invalidate + zustand task store), `web/src/lib/queries.ts`(TanStack hooks), shadcn 风格基础组件 `web/src/components/ui/*`(button/input/select/dialog/dropdown/slider/tabs/tooltip/scroll-area, 手写精简版)。invoke frontend-design skill 定视觉方向。
**Interfaces:** Produces: `api.get/post/patch/del`, `useTasksStore`, `useSSE()` 挂 App 根。
- [ ] 实现+`pnpm -C web build` 通过+commit `feat(web): app shell, design tokens, api/sse infra`。

### Task 11: 模型配置页

**Files:** Create: `web/src/pages/SettingsPage.tsx`(三分区列表+默认模型选择), `web/src/components/settings/ModelConfigDialog.tsx`(协议下拉联动字段: 基础四件套 + kling ak/sk + comfyui 模板编辑器(textarea JSON + 注入点表格) + 默认参数 JSON), 测试连接按钮(loading/结果 toast)。协议预设常量 `web/src/lib/protocol-presets.ts`(每协议: 默认 baseUrl 占位、参数说明文案)。
- [ ] 实现+build+commit `feat(web): model config management page`。

### Task 12: 生成工作台（5 模式）

**Files:** Create: `web/src/pages/GeneratePage.tsx`(左参数右结果双栏), `web/src/components/generate/ModeSwitcher.tsx`(t2i/i2i/t2v/i2v/v2v Tabs), `PromptBox.tsx`(提示词+负面+AI扩写/翻译按钮), `ParamsPanel.tsx`(模型选择(按 kind+mode 过滤)、比例/尺寸预设、时长 slider(视频, clamp 15s)、种子、数量), `RefPicker.tsx`(上传/资产库选择 参考图|首帧|输入视频), `ResultFeed.tsx`(任务卡: 进度环/结果网格/失败重试), `TaskCard.tsx`, `web/src/components/assets/AssetPickerDialog.tsx`。行动按钮：结果卡 hover → 重生成/图生图/图生视频/进画布/收藏/下载。
**Interfaces:** Consumes: POST /generate, SSE store。Produces: `AssetPickerDialog` 供画布/工作流复用。
- [ ] 实现+build+用 mock 模型手动跑通 5 模式+commit `feat(web): generation workbench with 5 modes`。

### Task 13: 资产库

**Files:** Create: `web/src/pages/AssetsPage.tsx`(响应式网格+无限滚动+筛选栏: 类型/收藏/搜索), `web/src/components/assets/AssetCard.tsx`(hover 播放视频预览), `AssetDetailDrawer.tsx`(大图/播放器+全部 meta+按钮: 复用参数、发送到画布、设为首帧生成视频、收藏、下载、删除), 多选批量删除。
- [ ] 实现+build+commit `feat(web): asset library`。

## Phase 3 — 无限画布

### Task 14: 画布骨架与持久化

**Files:** Create: `web/src/pages/CanvasPage.tsx`(画布列表侧栏+React Flow 主区), `web/src/canvas/store.ts`(zustand: nodes/edges/onNodesChange...; 1.5s 防抖 PATCH doc), `web/src/canvas/CanvasFlow.tsx`(Background dots + MiniMap + Controls + 双击空白弹 QuickAddMenu), `web/src/canvas/QuickAddMenu.tsx`(文本/图片/视频/生成 四项)。
**Interfaces:** Produces: node data 契约：`{kind:'text',text}` `{kind:'image',assetId}` `{kind:'video',assetId}` `{kind:'generate',taskType,modelConfigId,params,status,taskId}`。
- [ ] 实现+build+commit `feat(web): infinite canvas shell with persistence`。

### Task 15: 画布节点与生成执行

**Files:** Create: `web/src/canvas/nodes/TextNode.tsx`(就地编辑 textarea), `ImageNode.tsx`(缩略图+放大预览+上传/选资产), `VideoNode.tsx`(hover 播放), `GenerateNode.tsx`(模型+关键参数+运行按钮+进度), `web/src/canvas/runGenerate.ts`(收集入边: text→prompt(多条拼接), image→refAssetIds, video→v2v; 校验组合→POST /generate origin=canvas originRef=canvas:<id>:<nodeId>; SSE 完成→在生成节点右侧偏移创建结果节点+连线, 多结果扇形排列), Handle 规则(text/image/video 出; generate 入多出一)。
**Interfaces:** Consumes: Task 12 的任务流、Task 14 store。
- [ ] 实现+build+mock 模型画布跑通 t2i→i2v 链+commit `feat(web): canvas nodes and generate-on-canvas`。

### Task 16: 画布操作打磨

**Files:** Modify: store/CanvasFlow。新增: 节点右键菜单(复制/删除/从此生成), Del 删除, Ctrl+C/V, Ctrl+Z/Y(zundo 或手写 50 步历史), 框选, 对齐吸附(snapGrid), 结果节点快捷条(再次生成/设为工作流首帧→跳转), 空态引导文案。
- [ ] 实现+build+commit `feat(web): canvas UX polish (undo, clipboard, context menu)`。

## Phase 4 — 视频工作流

### Task 17: 项目 CRUD + 剧本生成

**Files:** Create: `server/src/routes/video-projects.ts`(CRUD + POST /:id/script: prompt 模板要求 LLM 输出 JSON {script, shots:[{prompt,duration,mode}]}, zod 校验+一次重试, duration clamp 1-15, 总和≈targetDuration), Test: `server/test/video-projects.test.ts`(mock chatOnce: 剧本 JSON 解析与 clamp)。
**Interfaces:** Consumes: Task 5 `chatOnce`。Produces: shots 数组写入 project。
- [ ] 实现+测试+commit `feat(server): video project CRUD + AI storyboard`。

### Task 18: 逐镜生成与尾帧续接编排

**Files:** Create: `server/src/pipeline/shots.ts`(`generateShot(project, shotId)`: mode=i2v 且 chainTail 且无 firstFrame → 取上一镜 selectedAsset 抽尾帧(`server/src/media/frames.ts`: extractLastFrame(assetId)→image 资产)作首帧; 入队任务 origin=pipeline originRef=shot:<pid>:<sid>; 完成回调把 resultAssetIds 追加 candidates 并自动 selected(若空)), `generateAll(project)`: 分链段(连续 chainTail 为一链)→链内串行(前镜完成触发后镜)、链间并行; 任一失败停该链余镜), Modify: queue 完成钩子支持 originRef 分发, Test: `server/test/pipeline.test.ts`(mock 视频模型: 3 镜链式生成, 断言第 2/3 镜 refAssetIds 来自前镜尾帧; 失败中断链)。
- [ ] 实现+测试+commit `feat(server): shot pipeline with tail-frame chaining`。

### Task 19: 合成器

**Files:** Create: `server/src/media/probe.ts`(ffprobe json), `server/src/media/stitch.ts`(`assemble(project): assetId`: 归一化(不合规才转码: scale/pad/fps/anullsrc 补音) → cut: concat demuxer; xfade/fadeblack: filter_complex 链式 offset 累计; 音乐 amix+loop+volume+apad 截断; 输出 h264+aac mp4), `server/src/pipeline/assemble.ts`(包装成 assemble 任务, 进度按阶段 30/60/100), Test: `server/test/stitch.test.ts`(用 mock-video 生成 3 段真实小 mp4: cut 与 xfade 各断言产物 ffprobe 时长≈预期)。
- [ ] 实现+测试+commit `feat(server): video assembly (normalize/concat/xfade/music)`。

### Task 20: 视频工作流前端

**Files:** Create: `web/src/pages/VideoStudioPage.tsx`(项目列表+三步 Stepper: 剧本/分镜/合成), `web/src/components/video/ScriptStep.tsx`(创意+风格+目标时长→AI 生成剧本(可编辑)→"生成分镜"), `StoryboardStep.tsx`(镜头卡列表: 序号缩略图/prompt 编辑/时长/模式/首帧选择(画首帧: 快捷用图片模型 t2i)/chainTail 开关/模型/状态进度/生成/重生成/候选选片(横向缩略图点选)/拖拽排序(dnd-kit 或手写)/增删), `AssembleStep.tsx`(转场/时长/音乐上传/分辨率 fps→合成按钮→进度→成片播放器+入资产库提示), 顶栏总时长统计(Σduration, >15s 提示将拼接)。
**Interfaces:** Consumes: Task 17/18/19 API。
- [ ] 实现+build+mock 模型端到端跑 30s 项目+commit `feat(web): video studio (script/storyboard/assemble)`。

## Phase 5 — 打磨与验证

### Task 21: 端到端冒烟脚本

**Files:** Create: `scripts/smoke.mjs`(node: 起 server(或复用) → 建 mock 模型 → 5 种 /generate 全部 succeeded → 建视频项目 3 镜 generate-all → assemble → 断言 final asset ffprobe 时长≈Σ; 画布/资产 CRUD 冒烟), 根 package.json `"smoke"` script。
- [ ] 跑通+commit `test: e2e smoke via mock providers`。

### Task 22: UI 打磨遍历

**Files:** Modify: 全站。加载骨架屏、空态插画文案、错误 toast 统一(sonner)、键盘可达、favicon/标题、GeneratePage 默认记住上次参数(localStorage)、暗色滚动条、过渡动画(motion 少量)。invoke frontend-design skill 复查视觉一致性。
- [ ] 实现+build+commit `polish: ui refinement pass`。

### Task 23: 文档与收尾

**Files:** Create: `README.md`(中文: 功能截图位、快速开始 pnpm i && pnpm dev、生产 pnpm build && pnpm start、模型配置指南(各协议字段与获取方式)、ComfyUI 模板配置教程、目录结构), `CLAUDE.md`(简版开发约定)。
- [ ] 全量 `pnpm build` + `pnpm -C server test` + smoke 通过；commit `docs: readme + dev guide`。

---

## Self-Review 记录

- 覆盖检查：spec §5.1→Task 12；§5.2→14/15/16；§5.3→17-20；§5.4→13；§5.5→11；§4 队列/SSE→3；适配器→5-8；mock→3；健壮性→executor/queue 各任务内嵌；测试策略→各任务 TDD + Task 21。
- 类型一致性：DTO 全部定义于全局契约节；后续任务引用不改名。
- 无 TBD/占位符。UI 任务以文件级职责+行为验收描述（代码由实现者按设计 tokens 编写），核心算法（续接、拼接、注入、执行器）均给出确切规格。
