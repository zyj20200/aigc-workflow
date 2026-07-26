import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { desc, eq, and, type SQL } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { cancelTask, enqueueTask, getTask, taskToDTO } from '../queue.js';

const generateSchema = z.object({
  type: z.enum(['t2i', 'i2i', 't2v', 'i2v', 'v2v']),
  modelConfigId: z.number().int().positive(),
  input: z
    .object({
      prompt: z.string().max(8000).optional(),
      negativePrompt: z.string().max(4000).optional(),
      width: z.number().int().min(64).max(4096).optional(),
      height: z.number().int().min(64).max(4096).optional(),
      aspectRatio: z.string().max(16).optional(),
      duration: z.number().min(1).max(15).optional(),
      seed: z.number().int().optional(),
      count: z.number().int().min(1).max(4).optional(),
      refAssetIds: z.array(z.number().int()).max(8).optional(),
      tailAssetId: z.number().int().optional(),
      extra: z.record(z.string(), z.unknown()).optional(),
    })
    .default({}),
  origin: z.enum(['workbench', 'canvas', 'pipeline']).optional(),
  originRef: z.string().max(200).optional(),
});

export async function tasksRoutes(app: FastifyInstance) {
  app.post('/api/generate', async (req, reply) => {
    const parsed = generateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? '参数错误' });
    }
    const p = parsed.data;
    // 引用资产必须存在
    for (const id of [...(p.input.refAssetIds ?? []), ...(p.input.tailAssetId ? [p.input.tailAssetId] : [])]) {
      const found = db().select({ id: schema.assets.id }).from(schema.assets).where(eq(schema.assets.id, id)).get();
      if (!found) return reply.code(400).send({ error: `引用的资产不存在: ${id}` });
    }
    try {
      return enqueueTask(p);
    } catch (err: any) {
      return reply.code(400).send({ error: String(err?.message ?? err) });
    }
  });

  app.get('/api/tasks', async (req) => {
    const q = req.query as Record<string, string>;
    const limit = Math.min(500, Number(q.limit) || 100);
    const conds: SQL[] = [];
    if (q.status) conds.push(eq(schema.tasks.status, q.status as any));
    if (q.origin) conds.push(eq(schema.tasks.origin, q.origin as any));
    const rows = db()
      .select()
      .from(schema.tasks)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.tasks.id))
      .limit(limit)
      .all();
    return rows.map(taskToDTO);
  });

  app.get('/api/tasks/:id', async (req, reply) => {
    const task = getTask(Number((req.params as any).id));
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    return task;
  });

  app.post('/api/tasks/:id/cancel', async (req, reply) => {
    const task = cancelTask(Number((req.params as any).id));
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    return task;
  });

  app.post('/api/tasks/:id/retry', async (req, reply) => {
    const id = Number((req.params as any).id);
    const row = db().select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
    if (!row) return reply.code(404).send({ error: '任务不存在' });
    if (row.status === 'queued' || row.status === 'running') {
      return reply.code(400).send({ error: '任务尚未结束，无法重试' });
    }
    return enqueueTask({
      type: row.type,
      modelConfigId: row.modelConfigId,
      input: row.input,
      origin: row.origin,
      originRef: row.originRef,
      parentId: row.parentId,
    });
  });
}
