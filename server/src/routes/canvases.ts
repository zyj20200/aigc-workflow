import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db/index.js';

const docSchema = z.object({ nodes: z.array(z.any()), edges: z.array(z.any()) });

export async function canvasesRoutes(app: FastifyInstance) {
  // 列表不带 doc（doc 可能很大）
  app.get('/api/canvases', async () => {
    const rows = db()
      .select({ id: schema.canvases.id, name: schema.canvases.name, updatedAt: schema.canvases.updatedAt })
      .from(schema.canvases)
      .orderBy(desc(schema.canvases.updatedAt))
      .all();
    return rows;
  });

  app.get('/api/canvases/:id', async (req, reply) => {
    const row = db().select().from(schema.canvases).where(eq(schema.canvases.id, Number((req.params as any).id))).get();
    if (!row) return reply.code(404).send({ error: '画布不存在' });
    return row;
  });

  app.post('/api/canvases', async (req) => {
    const body = (req.body ?? {}) as { name?: string };
    return db()
      .insert(schema.canvases)
      .values({ name: body.name?.trim() || '未命名画布', doc: { nodes: [], edges: [] }, updatedAt: Date.now() })
      .returning()
      .get();
  });

  app.patch('/api/canvases/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = (req.body ?? {}) as { name?: string; doc?: unknown };
    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (body.name !== undefined) patch.name = String(body.name).trim() || '未命名画布';
    if (body.doc !== undefined) {
      const parsed = docSchema.safeParse(body.doc);
      if (!parsed.success) return reply.code(400).send({ error: '画布数据格式错误' });
      patch.doc = parsed.data;
    }
    const row = db().update(schema.canvases).set(patch).where(eq(schema.canvases.id, id)).returning().get();
    if (!row) return reply.code(404).send({ error: '画布不存在' });
    return row;
  });

  app.delete('/api/canvases/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const row = db().delete(schema.canvases).where(eq(schema.canvases.id, id)).returning().get();
    if (!row) return reply.code(404).send({ error: '画布不存在' });
    return { ok: true };
  });
}
