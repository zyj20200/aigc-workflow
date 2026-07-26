import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { initDb, closeDb, db, schema } from '../src/db/index.js';
import { modelConfigsRoutes } from '../src/routes/model-configs.js';
import { settingsRoutes } from '../src/routes/settings.js';
import { seedIfEmpty } from '../src/seed.js';
import { registerAdapter } from '../src/providers/registry.js';
import type { DeclarativeAdapter } from '../src/providers/types.js';

let tmpDir: string;
let app: FastifyInstance;

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-mc-'));
  initDb(tmpDir);
  app = Fastify();
  await app.register(modelConfigsRoutes);
  await app.register(settingsRoutes);
  await app.ready();
});

afterEach(async () => {
  await app.close();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

async function createConfig(overrides: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/model-configs',
    payload: { kind: 'image', name: '测试模型', protocol: 'mock', ...overrides },
  });
  expect(res.statusCode).toBe(200);
  return res.json();
}

describe('model-configs routes', () => {
  it('masks api keys: long, short and empty', async () => {
    await createConfig({ name: '长密钥', apiKey: 'sk-abcdef1234567890' });
    await createConfig({ name: '短密钥', apiKey: 'abc' });
    await createConfig({ name: '无密钥' });
    const res = await app.inject({ method: 'GET', url: '/api/model-configs' });
    expect(res.statusCode).toBe(200);
    const list = res.json();
    const byName = Object.fromEntries(list.map((r: any) => [r.name, r.apiKey]));
    expect(byName['长密钥']).toBe('sk-***890');
    expect(byName['短密钥']).toBe('***');
    expect(byName['无密钥']).toBe('');
  });

  it('filters by kind and orders by sort,id', async () => {
    await createConfig({ name: 'b', sort: 5 });
    await createConfig({ name: 'a', sort: 1 });
    await createConfig({ name: 'v', kind: 'video', sort: 0 });
    const res = await app.inject({ method: 'GET', url: '/api/model-configs?kind=image' });
    const list = res.json();
    expect(list.map((r: any) => r.name)).toEqual(['a', 'b']);
  });

  it('PATCH with empty/null/missing apiKey preserves the old key', async () => {
    const created = await createConfig({ apiKey: 'sk-original-key-999' });
    for (const payload of [{ apiKey: '' }, { apiKey: null }, { name: '改名' }]) {
      const res = await app.inject({ method: 'PATCH', url: `/api/model-configs/${created.id}`, payload });
      expect(res.statusCode).toBe(200);
      const raw = db().select().from(schema.modelConfigs).where(eq(schema.modelConfigs.id, created.id)).get();
      expect(raw!.apiKey).toBe('sk-original-key-999');
    }
  });

  it('PATCH with a non-empty apiKey replaces it', async () => {
    const created = await createConfig({ apiKey: 'sk-old-key-000000' });
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/model-configs/${created.id}`,
      payload: { apiKey: 'sk-new-key-111111' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().apiKey).toBe('sk-***111');
    const raw = db().select().from(schema.modelConfigs).where(eq(schema.modelConfigs.id, created.id)).get();
    expect(raw!.apiKey).toBe('sk-new-key-111111');
  });

  it('DELETE removes the row, 404 on unknown id', async () => {
    const created = await createConfig();
    const res = await app.inject({ method: 'DELETE', url: `/api/model-configs/${created.id}` });
    expect(res.statusCode).toBe(200);
    expect(db().select().from(schema.modelConfigs).all()).toHaveLength(0);
    const res404 = await app.inject({ method: 'DELETE', url: `/api/model-configs/${created.id}` });
    expect(res404.statusCode).toBe(404);
  });

  it('GET /api/protocols lists protocols per kind including mock', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/protocols' });
    const body = res.json();
    expect(body.image).toContain('mock');
    expect(body.video).toContain('mock');
    expect(Array.isArray(body.text)).toBe(true);
  });

  it('POST /:id/test with mock adapter returns ok:true and latencyMs', async () => {
    const created = await createConfig({ enabled: false }); // 停用的模型也可测试
    const res = await app.inject({ method: 'POST', url: `/api/model-configs/${created.id}/test` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(typeof body.latencyMs).toBe('number');
  });

  it('POST /:id/test with unknown protocol returns ok:false', async () => {
    const created = await createConfig({ protocol: 'no-such-protocol' });
    const res = await app.inject({ method: 'POST', url: `/api/model-configs/${created.id}/test` });
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.message).toContain('未知协议');
  });

  it('POST /:id/test with declarative buildTest performs the HTTP request', async () => {
    const adapter: DeclarativeAdapter = {
      protocol: 'test-declarative',
      kind: 'image',
      buildSubmit: () => ({ url: 'http://x/submit', method: 'POST', headers: {} }),
      parseSubmit: () => ({ outputs: [] }),
      buildTest: (ctx) => ({
        url: `${ctx.model.baseUrl}/v1/models`,
        method: 'GET',
        headers: { authorization: `Bearer ${ctx.model.apiKey}` },
      }),
    };
    registerAdapter(adapter);
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ id: 'm1' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const created = await createConfig({
      protocol: 'test-declarative',
      baseUrl: 'http://example.local',
      apiKey: 'sk-test-abc',
    });
    const res = await app.inject({ method: 'POST', url: `/api/model-configs/${created.id}/test` });
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://example.local/v1/models');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-test-abc');
    expect(init.method).toBe('GET');
  });

  it('POST /list-remote parses OpenAI format, dedupes and sorts, sends Bearer auth', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ id: 'zeta' }, { id: 'alpha' }, { id: 'zeta' }, { id: 'mid' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const res = await app.inject({
      method: 'POST',
      url: '/api/model-configs/list-remote',
      payload: { baseUrl: 'http://example.local/v1/', apiKey: 'sk-list-key' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().models).toEqual(['alpha', 'mid', 'zeta']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://example.local/v1/models'); // 末尾斜杠已剥离
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-list-key');
  });

  it('POST /list-remote accepts a top-level array fallback', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify([{ id: 'b' }, { id: 'a' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/model-configs/list-remote',
      payload: { baseUrl: 'http://example.local/v1' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().models).toEqual(['a', 'b']);
  });

  it('POST /list-remote returns 400 with Chinese message on upstream error status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: 'invalid key' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/model-configs/list-remote',
      payload: { baseUrl: 'http://example.local/v1', apiKey: 'sk-bad' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('获取模型列表失败');
    expect(res.json().error).toContain('401');
  });

  it('POST /bulk creates enabled rows with correct fields and masked keys', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/model-configs/bulk',
      payload: {
        kind: 'image',
        protocol: 'openai-image',
        baseUrl: 'http://example.local/v1',
        apiKey: 'sk-bulk-key-123456',
        models: ['model-b', 'model-a'],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.created).toBe(2);
    expect(body.skipped).toBe(0);
    expect(body.items).toHaveLength(2);
    for (const item of body.items) {
      expect(item.kind).toBe('image');
      expect(item.protocol).toBe('openai-image');
      expect(item.enabled).toBe(true);
      expect(item.sort).toBe(50);
      expect(item.name).toBe(item.model);
      expect(item.apiKey).toBe('sk-***456'); // 脱敏返回
    }
    const raw = db().select().from(schema.modelConfigs).all();
    expect(raw).toHaveLength(2);
    expect(raw.every((r) => r.apiKey === 'sk-bulk-key-123456')).toBe(true);
    expect(raw.map((r) => r.model).sort()).toEqual(['model-a', 'model-b']);
  });

  it('POST /bulk skips models that already exist for the same protocol+model+baseUrl', async () => {
    const payload = {
      kind: 'image',
      protocol: 'openai-image',
      baseUrl: 'http://example.local/v1',
      models: ['model-a', 'model-b'],
    };
    let res = await app.inject({ method: 'POST', url: '/api/model-configs/bulk', payload });
    expect(res.json().created).toBe(2);
    // 第二次导入：其中一个重复，另一个是新的
    res = await app.inject({
      method: 'POST',
      url: '/api/model-configs/bulk',
      payload: { ...payload, models: ['model-a', 'model-c'] },
    });
    expect(res.json()).toMatchObject({ created: 1, skipped: 1 });
    // 不同 baseUrl 不算重复
    res = await app.inject({
      method: 'POST',
      url: '/api/model-configs/bulk',
      payload: { ...payload, baseUrl: 'http://other.local/v1', models: ['model-a'] },
    });
    expect(res.json()).toMatchObject({ created: 1, skipped: 0 });
    expect(db().select().from(schema.modelConfigs).all()).toHaveLength(4);
  });

  it('POST /:id/test reports failure message when the HTTP check fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: 'invalid key' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const created = await createConfig({ protocol: 'test-declarative', baseUrl: 'http://example.local' });
    const res = await app.inject({ method: 'POST', url: `/api/model-configs/${created.id}/test` });
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.message).toContain('401');
  });
});

describe('seed', () => {
  it('is idempotent: running twice keeps the same row count', () => {
    seedIfEmpty();
    const count1 = db().select().from(schema.modelConfigs).all().length;
    expect(count1).toBeGreaterThanOrEqual(12);
    seedIfEmpty();
    const count2 = db().select().from(schema.modelConfigs).all().length;
    expect(count2).toBe(count1);
  });

  it('inserts enabled mocks, disabled examples and default settings pointing at mocks', async () => {
    seedIfEmpty();
    const rows = db().select().from(schema.modelConfigs).all();
    const mocks = rows.filter((r) => r.protocol === 'mock');
    expect(mocks).toHaveLength(3); // 图片 / 视频 / 文本
    expect(mocks.every((r) => r.enabled)).toBe(true);
    expect(rows.filter((r) => r.protocol !== 'mock').every((r) => !r.enabled)).toBe(true);
    const protocols = new Set(rows.map((r) => r.protocol));
    for (const p of [
      'openai-chat', 'openai-image', 'gemini-image', 'openai-video', 'dashscope-video',
      'kling-video', 'minimax-video', 'volcengine-video', 'comfyui-image', 'comfyui-video',
    ]) {
      expect(protocols.has(p)).toBe(true);
    }
    const res = await app.inject({ method: 'GET', url: '/api/settings' });
    const settings = res.json();
    const mockImage = mocks.find((r) => r.kind === 'image')!;
    const mockVideo = mocks.find((r) => r.kind === 'video')!;
    const mockText = mocks.find((r) => r.kind === 'text')!;
    expect(settings.defaultImageModelId).toBe(mockImage.id);
    expect(settings.defaultVideoModelId).toBe(mockVideo.id);
    expect(settings.defaultTextModelId).toBe(mockText.id);
    expect(settings.maxGlobalConcurrency).toBe(4);
  });
});

describe('settings routes', () => {
  it('GET returns defaults when unset', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(res.json()).toEqual({
      defaultTextModelId: null,
      defaultImageModelId: null,
      defaultVideoModelId: null,
      maxGlobalConcurrency: 4,
    });
  });

  it('PATCH merges partial body into stored settings', async () => {
    let res = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { maxGlobalConcurrency: 8 } });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { defaultImageModelId: 42 } });
    expect(res.statusCode).toBe(200);
    const got = (await app.inject({ method: 'GET', url: '/api/settings' })).json();
    expect(got.maxGlobalConcurrency).toBe(8);
    expect(got.defaultImageModelId).toBe(42);
    expect(got.defaultVideoModelId).toBeNull();
  });

  it('PATCH rejects out-of-range concurrency', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { maxGlobalConcurrency: 99 } });
    expect(res.statusCode).toBe(400);
  });
});
