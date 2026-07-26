# 开发约定

- pnpm monorepo：`server/`（Fastify + Drizzle + better-sqlite3）、`web/`（Vite + React 19 + Tailwind v4）、`shared/`（类型契约，前后端唯一事实源）。
- 设计文档：`docs/superpowers/specs/`；实现计划：`docs/superpowers/plans/`。
- 全部 UI 文案中文；深色"暗房"主题：背景 `ink-*`、唯一强调色 `tungsten-*`、元数据用 `.meta-mono`。
- 服务端相对导入带 `.js` 后缀（ESM）；错误信息中文、面向用户可读。
- 新增生成协议：`server/src/providers/adapters/` 加一个 Declarative/Custom Adapter 文件 + `registry.ts` 注册；禁止在适配器里直接 fetch（用 executor 的 `fetchJson`/`fetchBinaryToFile`）。
- 媒体处理一律走 `server/src/media/ffmpeg.ts` 封装（ffmpeg-static + @ffprobe-installer，勿假设系统装了 ffmpeg）。
- 验证：`pnpm test`（vitest）+ `pnpm smoke`（端到端冒烟）；改动生成链路后两者都要跑。
- 数据目录 `data/` 与 `reference/` 不入库（.gitignore）。
