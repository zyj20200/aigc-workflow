# AIGC 创作工作台

单用户、本地自部署的 AI 图片/视频生成平台。把公开生成 API（OpenAI 兼容、Gemini、可灵、海螺、阿里万相、火山即梦…）和自部署 ComfyUI 汇聚到一个工作台里：从单张图片到 2 分钟成片，一站式完成。

## 功能

- **五大基础生成**：文生图 · 图生图 · 文生视频 · 图生视频 · 视频生视频，实时进度、失败重试、种子复现
- **无限画布**：双击放置文本/图片/视频/生成节点，连线即数据流，结果自动落回画布继续衍生（参考 liblib / tapnow 交互）
- **视频工作流**：创意 → AI 剧本分镜 → 逐镜生成（**尾帧续接**保证镜头连贯）→ 转场拼接 + 配乐 → 成片。单镜 ≤15s，长视频（如 2 分钟）自动分镜拼接
- **资产库**：所有生成/上传内容统一入库，搜索、收藏、查看参数、一键复用
- **自定义模型配置**：文本/图片/视频三类模型自由添加，Base URL、API Key、默认参数、并发上限均可配；ComfyUI 支持粘贴 workflow JSON + 可视化注入点映射
- **开箱即用**：内置 mock 模型，不配任何 API Key 也能完整体验全部流程
- **明暗双主题**：侧边栏一键切换暗色"暗房"/亮色"日光工作室"模式，偏好自动记忆

## 快速开始

### 方式一：Docker Compose（推荐）

要求：Docker ≥ 20 与 Docker Compose v2。

```bash
mkdir -p data        # 首次运行：先建数据目录，确保文件归属当前用户
docker compose up -d --build
```

打开 http://localhost:8787 即可使用。说明：

- 数据（SQLite 数据库 + 生成的媒体文件）持久化在宿主机 `./data` 目录，备份/迁移拷走该目录即可；
- 升级：拉取新代码后 `docker compose up -d --build` 重建；
- 查看日志：`docker compose logs -f`；停止：`docker compose down`（数据保留）；
- **连接宿主机上的 ComfyUI**：容器内无法用 `127.0.0.1` 访问宿主机，模型配置里 Base URL 填 `http://host.docker.internal:8188`；
- 换端口：修改 `docker-compose.yml` 的 `ports`（如 `'9000:8787'`）。

### 方式二：本机运行

要求：Node.js ≥ 20、pnpm ≥ 9（ffmpeg 无需安装，内置静态版）。

```bash
pnpm install
pnpm dev          # 开发：server :8787 + web :5173，打开 http://localhost:5173
```

生产部署：

```bash
pnpm build
pnpm start        # 单进程托管 API + 前端，打开 http://localhost:8787
```

数据（SQLite + 媒体文件）存放在 `data/` 目录，备份/迁移拷走整个目录即可。

## 模型配置指南

进入「模型」页添加模型，各协议要点：

| 协议 | Base URL 示例 | 说明 |
|---|---|---|
| OpenAI 兼容对话 | `https://api.openai.com/v1` 或任意聚合站 | 用于提示词润色、AI 剧本分镜 |
| OpenAI 兼容绘图 | 同上 | `images/generations`，模型名如 `gpt-image-1` |
| Gemini 绘图 | `https://generativelanguage.googleapis.com` | 支持参考图（图生图） |
| Sora 风格视频 | `https://api.openai.com/v1` | `/videos` 异步任务 + 内容下载 |
| 阿里百炼·万相 | `https://dashscope.aliyuncs.com` | 模型名如 `wan2.2-t2v-plus` |
| 可灵 Kling | `https://api-beijing.klingai.com` | API Key 填 `AccessKey:SecretKey` |
| 海螺 MiniMax | `https://api.minimaxi.com` | 首帧图生视频 |
| 火山方舟·即梦 | `https://ark.cn-beijing.volces.com` | Seedance 系列 |
| ComfyUI | `http://127.0.0.1:8188` | 见下方模板配置 |

保存后点「测试连接」验证连通性。在顶部「默认模型」选择常用模型（文本模型必选，剧本/润色依赖它）。

> 同步生图接口（OpenAI 兼容/Gemini）默认超时 10 分钟；如你的服务更慢，在该模型的「默认参数」里加 `{"timeoutMs": 900000}` 即可。超时不会自动重试，避免重复扣费。

### ComfyUI 模板配置

1. 在 ComfyUI 里调好工作流，用「导出 (API Format)」得到 JSON；
2. 新建模型（协议选 ComfyUI 图片/视频），粘贴 JSON 到模板框；
3. 在注入点表格里声明参数如何写入图：如 `prompt → 节点 6 的 text 字段`、`seed → 节点 3 的 seed`、`image → 节点 10 的 image`（会自动上传参考图并填文件名）；
4. 生成时平台自动注入参数、提交 `/prompt`、轮询取回输出。

## 长视频是怎么拼出来的

1. AI 或手写分镜表，每镜 ≤15 秒；
2. 开启「尾帧续接」的镜头会等上一镜完成后，抽取其最后一帧作为本镜首帧（图生视频），保证画面连贯；无续接关系的镜头并行生成；
3. 每镜可生成多个候选并选片；
4. 合成阶段：各镜头按目标分辨率/帧率归一化（仅必要时转码）→ 硬切用 concat 一次成片 / 交叉淡化用 xfade 链 → 可选背景音乐循环混入 → 成片入资产库。

## 目录结构

```
server/   Fastify + Drizzle + better-sqlite3；任务队列、SSE、Provider 适配器、ffmpeg 流水线
web/      Vite + React 19 + Tailwind v4；生成工作台、无限画布(React Flow)、视频工作流、资产库、模型配置
shared/   前后端共享的 TypeScript 类型契约
scripts/  smoke.mjs 端到端冒烟（mock 模型全链路）
```

## 常用命令

```bash
pnpm test      # 服务端单测/集成测试（vitest）
pnpm smoke     # 端到端冒烟：5 种生成 + 3 镜续接 + 合成
```

## 扩展一个新的生成协议

在 `server/src/providers/adapters/` 新增一个文件，实现 `DeclarativeAdapter`（声明如何构建提交/轮询请求、解析响应）或 `CustomAdapter`（完全自定义流程），再到 `registry.ts` 注册一行即可。HTTP、重试、轮询节奏、取消、进度上报由共享执行器统一处理。
