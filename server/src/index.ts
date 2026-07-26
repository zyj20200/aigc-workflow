import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import fs from 'node:fs';
import { DATA_DIR, PORT, WEB_DIST, ensureDirs, sweepTmp } from './config.js';
import { initDb, markInterruptedTasks } from './db/index.js';
import { seedIfEmpty } from './seed.js';
import { eventsRoutes } from './routes/events.js';
import { tasksRoutes } from './routes/tasks.js';
import { assetsRoutes } from './routes/assets.js';
import { llmRoutes } from './routes/llm.js';
import { modelConfigsRoutes } from './routes/model-configs.js';
import { settingsRoutes } from './routes/settings.js';
import { canvasesRoutes } from './routes/canvases.js';
import { videoProjectsRoutes } from './routes/video-projects.js';
import { initPipelineSubscriber } from './pipeline/shots.js';
import { initAssembleRunner } from './pipeline/assemble.js';

export async function buildServer(opts: { dataDir?: string } = {}) {
  ensureDirs();
  initDb(opts.dataDir ?? DATA_DIR);
  const interrupted = markInterruptedTasks();
  seedIfEmpty();

  const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' }, bodyLimit: 50 * 1024 * 1024 });
  if (interrupted > 0) app.log.warn(`启动恢复：${interrupted} 个中断任务已标记失败`);

  await app.register(cors, { origin: true });
  await app.register(multipart);

  app.get('/api/health', async () => ({ ok: true, version: '0.1.0' }));
  await app.register(eventsRoutes);
  await app.register(tasksRoutes);
  await app.register(assetsRoutes);
  await app.register(llmRoutes);
  await app.register(modelConfigsRoutes);
  await app.register(settingsRoutes);
  await app.register(canvasesRoutes);
  await app.register(videoProjectsRoutes);
  initPipelineSubscriber();
  initAssembleRunner();

  // 生成资产静态服务（仅暴露 assets/thumbs，绝不暴露 app.db / tmp）
  await app.register(fastifyStatic, {
    root: DATA_DIR,
    prefix: '/files/',
    decorateReply: false,
    cacheControl: true,
    maxAge: '7d',
    allowedPath: (pathName) => pathName.startsWith('/assets/') || pathName.startsWith('/thumbs/'),
  });

  // 生产模式：托管前端构建产物
  if (fs.existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, { root: WEB_DIST, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.raw.url?.startsWith('/api/') || req.raw.url?.startsWith('/files/')) {
        reply.code(404).send({ error: 'Not Found' });
      } else {
        reply.sendFile('index.html');
      }
    });
  }

  return app;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!);
if (isMain) {
  const app = await buildServer();
  sweepTmp(); // 启动全清孤儿临时文件
  setInterval(() => sweepTmp(60 * 60 * 1000), 60 * 60 * 1000).unref();
  app.listen({ port: PORT, host: '0.0.0.0' }).catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
}
