import type { FastifyInstance } from 'fastify';
import { and, desc, eq, like, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { assetToDTO, deleteAssetFiles, saveOutputs } from '../assets.js';
import { extractLastFrame } from '../media/frames.js';

export async function assetsRoutes(app: FastifyInstance) {
  app.get('/api/assets', async (req) => {
    const q = req.query as Record<string, string>;
    const limit = Math.min(200, Number(q.limit) || 60);
    const offset = Math.max(0, Number(q.offset) || 0);
    const conds: SQL[] = [];
    if (q.kind) conds.push(eq(schema.assets.kind, q.kind as any));
    if (q.favorite === '1') conds.push(eq(schema.assets.favorite, true));
    if (q.q) {
      const kw = `%${q.q}%`;
      conds.push(or(like(schema.assets.meta, kw), like(schema.assets.path, kw))!);
    }
    const where = conds.length ? and(...conds) : undefined;
    const items = db()
      .select()
      .from(schema.assets)
      .where(where)
      .orderBy(desc(schema.assets.id))
      .limit(limit)
      .offset(offset)
      .all();
    const total = db()
      .select({ n: sql<number>`count(*)` })
      .from(schema.assets)
      .where(where)
      .get()!.n;
    return { items: items.map(assetToDTO), total };
  });

  app.get('/api/assets/:id', async (req, reply) => {
    const row = db().select().from(schema.assets).where(eq(schema.assets.id, Number((req.params as any).id))).get();
    if (!row) return reply.code(404).send({ error: '资产不存在' });
    return assetToDTO(row);
  });

  app.patch('/api/assets/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = (req.body ?? {}) as { favorite?: boolean };
    const row = db()
      .update(schema.assets)
      .set({ ...(body.favorite !== undefined ? { favorite: !!body.favorite } : {}) })
      .where(eq(schema.assets.id, id))
      .returning()
      .get();
    if (!row) return reply.code(404).send({ error: '资产不存在' });
    return assetToDTO(row);
  });

  app.delete('/api/assets/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const row = db().select().from(schema.assets).where(eq(schema.assets.id, id)).get();
    if (!row) return reply.code(404).send({ error: '资产不存在' });
    deleteAssetFiles(row);
    db().delete(schema.assets).where(eq(schema.assets.id, id)).run();
    return { ok: true };
  });

  /** 抽取视频最后一帧为图片资产（画布续接创作用） */
  app.post('/api/assets/:id/last-frame', async (req, reply) => {
    const id = Number((req.params as any).id);
    const row = db().select().from(schema.assets).where(eq(schema.assets.id, id)).get();
    if (!row) return reply.code(404).send({ error: '资产不存在' });
    if (row.kind !== 'video') return reply.code(400).send({ error: '只有视频资产可以抽帧' });
    try {
      const frameId = await extractLastFrame(id);
      const frame = db().select().from(schema.assets).where(eq(schema.assets.id, frameId)).get()!;
      return assetToDTO(frame);
    } catch (err: any) {
      return reply.code(500).send({ error: `抽帧失败：${err?.message ?? err}` });
    }
  });

  app.post('/api/assets/upload', async (req, reply) => {
    const file = await (req as any).file({ limits: { fileSize: 500 * 1024 * 1024 } });
    if (!file) return reply.code(400).send({ error: '没有上传文件' });
    const buffer = await file.toBuffer();
    const mime: string = file.mimetype || '';
    const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : null;
    if (!kind) return reply.code(400).send({ error: `不支持的文件类型: ${mime}` });
    const ids = await saveOutputs(null, { uploaded: true, filename: file.filename }, [
      { kind: kind === 'audio' ? ('video' as any) : kind, data: { base64: buffer.toString('base64'), mime } },
    ]);
    const row = db().select().from(schema.assets).where(eq(schema.assets.id, ids[0])).get()!;
    return assetToDTO(row);
  });
}
