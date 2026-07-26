import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq, asc } from 'drizzle-orm';
import type { ModelConfigDTO } from '@aigc/shared';
import { db, schema } from '../db/index.js';
import { getAdapter, listProtocols } from '../providers/registry.js';
import { makeAdapterCtx } from '../queue.js';
import { fetchJson } from '../providers/executor.js';
import type { ResolvedModelConfig } from '../providers/types.js';

/** 密钥脱敏：空→''，短密钥→'***'，其余保留前 3 后 3 位 */
function mask(k: string): string {
  if (!k) return '';
  return k.length <= 6 ? '***' : k.slice(0, 3) + '***' + k.slice(-3);
}

type Row = typeof schema.modelConfigs.$inferSelect;

function toDTO(row: Row): ModelConfigDTO {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    protocol: row.protocol,
    baseUrl: row.baseUrl,
    apiKey: mask(row.apiKey),
    model: row.model,
    params: row.params,
    comfyTemplate: row.comfyTemplate ?? null,
    enabled: row.enabled,
    sort: row.sort,
  };
}

const comfyTemplateSchema = z
  .object({
    workflow: z.record(z.string(), z.any()),
    inputs: z.array(z.object({ key: z.string(), nodeId: z.string(), field: z.string() })),
    outputNodeId: z.string().optional(),
  })
  .nullable();

const createSchema = z.object({
  kind: z.enum(['text', 'image', 'video']),
  name: z.string().min(1).max(120),
  protocol: z.string().min(1).max(60),
  baseUrl: z.string().max(500).optional(),
  apiKey: z.string().max(500).optional(),
  model: z.string().max(200).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  comfyTemplate: comfyTemplateSchema.optional(),
  enabled: z.boolean().optional(),
  sort: z.number().int().optional(),
});

const patchSchema = z.object({
  kind: z.enum(['text', 'image', 'video']).optional(),
  name: z.string().min(1).max(120).optional(),
  protocol: z.string().min(1).max(60).optional(),
  baseUrl: z.string().max(500).optional(),
  // 空串/null 表示「保持原密钥不变」，非空才替换
  apiKey: z.string().max(500).nullable().optional(),
  model: z.string().max(200).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  comfyTemplate: comfyTemplateSchema.optional(),
  enabled: z.boolean().optional(),
  sort: z.number().int().optional(),
});

const listRemoteSchema = z.object({
  baseUrl: z.string().min(1).max(500),
  apiKey: z.string().max(500).optional(),
});

const bulkSchema = z.object({
  kind: z.enum(['text', 'image', 'video']),
  protocol: z.string().min(1).max(60),
  baseUrl: z.string().max(500),
  apiKey: z.string().max(500).optional().default(''),
  models: z.array(z.string().min(1).max(200)).min(1).max(200),
  params: z.record(z.string(), z.unknown()).optional(),
});

function getRow(id: number): Row | undefined {
  return db().select().from(schema.modelConfigs).where(eq(schema.modelConfigs.id, id)).get();
}

export async function modelConfigsRoutes(app: FastifyInstance) {
  app.get('/api/protocols', async () => ({
    text: listProtocols('text'),
    image: listProtocols('image'),
    video: listProtocols('video'),
  }));

  app.get('/api/model-configs', async (req) => {
    const q = req.query as Record<string, string>;
    const base = db().select().from(schema.modelConfigs);
    const rows = (q.kind
      ? base.where(eq(schema.modelConfigs.kind, q.kind as Row['kind']))
      : base
    )
      .orderBy(asc(schema.modelConfigs.sort), asc(schema.modelConfigs.id))
      .all();
    return rows.map(toDTO);
  });

  app.post('/api/model-configs', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? '参数错误' });
    }
    const p = parsed.data;
    const row = db()
      .insert(schema.modelConfigs)
      .values({
        kind: p.kind,
        name: p.name,
        protocol: p.protocol,
        baseUrl: p.baseUrl ?? '',
        apiKey: p.apiKey ?? '',
        model: p.model ?? '',
        params: p.params ?? {},
        comfyTemplate: p.comfyTemplate ?? null,
        enabled: p.enabled ?? true,
        sort: p.sort ?? 0,
      })
      .returning()
      .get();
    return toDTO(row);
  });

  app.patch('/api/model-configs/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const existing = getRow(id);
    if (!existing) return reply.code(404).send({ error: '模型配置不存在' });
    const parsed = patchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? '参数错误' });
    }
    const p = parsed.data;
    const patch: Partial<typeof schema.modelConfigs.$inferInsert> = {};
    if (p.kind !== undefined) patch.kind = p.kind;
    if (p.name !== undefined) patch.name = p.name;
    if (p.protocol !== undefined) patch.protocol = p.protocol;
    if (p.baseUrl !== undefined) patch.baseUrl = p.baseUrl;
    // 关键：apiKey 为空串/null/未传时保持原密钥，绝不清空
    if (typeof p.apiKey === 'string' && p.apiKey !== '') patch.apiKey = p.apiKey;
    if (p.model !== undefined) patch.model = p.model;
    if (p.params !== undefined) patch.params = p.params;
    if (p.comfyTemplate !== undefined) patch.comfyTemplate = p.comfyTemplate;
    if (p.enabled !== undefined) patch.enabled = p.enabled;
    if (p.sort !== undefined) patch.sort = p.sort;
    if (Object.keys(patch).length === 0) return toDTO(existing);
    const row = db()
      .update(schema.modelConfigs)
      .set(patch)
      .where(eq(schema.modelConfigs.id, id))
      .returning()
      .get();
    return toDTO(row);
  });

  app.delete('/api/model-configs/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const existing = getRow(id);
    if (!existing) return reply.code(404).send({ error: '模型配置不存在' });
    db().delete(schema.modelConfigs).where(eq(schema.modelConfigs.id, id)).run();
    return { ok: true };
  });

  app.post('/api/model-configs/list-remote', async (req, reply) => {
    const parsed = listRemoteSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? '参数错误' });
    }
    const baseUrl = parsed.data.baseUrl.trim().replace(/\/+$/, '');
    const headers: Record<string, string> = {};
    if (parsed.data.apiKey) headers.authorization = `Bearer ${parsed.data.apiKey}`;
    try {
      const json = await fetchJson(
        { url: `${baseUrl}/models`, method: 'GET', headers, timeoutMs: 20_000 },
        new AbortController().signal,
      );
      // OpenAI 格式 {data:[{id}]}；兼容顶层数组
      const raw: unknown[] | null = Array.isArray(json)
        ? json
        : Array.isArray((json as any)?.data)
          ? (json as any).data
          : null;
      if (!raw) {
        return reply.code(400).send({ error: '获取模型列表失败：响应格式无法识别（缺少 data 数组）' });
      }
      const ids = raw
        .map((m: any) => (typeof m === 'string' ? m : m?.id))
        .filter((s: unknown): s is string => typeof s === 'string' && s.length > 0);
      return { models: [...new Set(ids)].sort() };
    } catch (err: any) {
      return reply.code(400).send({ error: '获取模型列表失败：' + String(err?.message ?? err) });
    }
  });

  app.post('/api/model-configs/bulk', async (req, reply) => {
    const parsed = bulkSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? '参数错误' });
    }
    const p = parsed.data;
    // 同 (protocol, model, baseUrl) 组合已存在则跳过
    const existing = new Set(
      db()
        .select()
        .from(schema.modelConfigs)
        .where(eq(schema.modelConfigs.protocol, p.protocol))
        .all()
        .filter((r) => r.baseUrl === p.baseUrl)
        .map((r) => r.model),
    );
    const items: ModelConfigDTO[] = [];
    let skipped = 0;
    for (const model of p.models) {
      if (existing.has(model)) {
        skipped++;
        continue;
      }
      existing.add(model);
      const row = db()
        .insert(schema.modelConfigs)
        .values({
          kind: p.kind,
          name: model,
          protocol: p.protocol,
          baseUrl: p.baseUrl,
          apiKey: p.apiKey,
          model,
          params: p.params ?? {},
          comfyTemplate: null,
          enabled: true,
          sort: 50,
        })
        .returning()
        .get();
      items.push(toDTO(row));
    }
    return { created: items.length, skipped, items };
  });

  app.post('/api/model-configs/:id/test', async (req, reply) => {
    const id = Number((req.params as any).id);
    const row = getRow(id);
    if (!row) return reply.code(404).send({ error: '模型配置不存在' });
    // 直接使用原始行（允许测试已停用的模型），不经过 resolveModelConfig
    const model: ResolvedModelConfig = {
      id: row.id,
      kind: row.kind,
      name: row.name,
      protocol: row.protocol,
      baseUrl: row.baseUrl,
      apiKey: row.apiKey,
      model: row.model,
      params: row.params,
      comfyTemplate: row.comfyTemplate,
    };
    const started = Date.now();
    try {
      const adapter = getAdapter(row.kind, row.protocol);
      const ctx = makeAdapterCtx(model);
      if ('custom' in adapter && adapter.custom) {
        if (adapter.test) {
          const r = await adapter.test(ctx);
          return { ...r, latencyMs: Date.now() - started };
        }
        return { ok: true, message: '该协议不支持预检，将在首次生成时验证', latencyMs: Date.now() - started };
      }
      if (adapter.buildTest) {
        await fetchJson(adapter.buildTest(ctx), AbortSignal.timeout(30_000));
        return { ok: true, message: '连接成功', latencyMs: Date.now() - started };
      }
      return { ok: true, message: '该协议不支持预检，将在首次生成时验证', latencyMs: Date.now() - started };
    } catch (err: any) {
      return { ok: false, message: String(err?.message ?? err), latencyMs: Date.now() - started };
    }
  });
}
