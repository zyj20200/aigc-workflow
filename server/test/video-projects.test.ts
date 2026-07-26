import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-vp-'));
process.env.DATA_DIR = tmpDir;

vi.mock('../src/llm.js', () => ({
  chatOnce: vi.fn(async () =>
    '```json\n{"script":"完整剧本","shots":[{"prompt":"开场镜头","duration":6,"mode":"t2v"},{"prompt":"结尾镜头","duration":99,"mode":"t2v"}]}\n```',
  ),
}));

const { initDb, closeDb, schema, db } = await import('../src/db/index.js');
const { ensureDirs } = await import('../src/config.js');
const { videoProjectsRoutes } = await import('../src/routes/video-projects.js');

let app: ReturnType<typeof Fastify>;
let projectId: number;

beforeAll(async () => {
  ensureDirs();
  initDb(tmpDir);
  app = Fastify();
  await app.register(videoProjectsRoutes);
  const res = await app.inject({ method: 'POST', url: '/api/video-projects', payload: { name: '测试项目' } });
  projectId = res.json().id;
});

afterAll(async () => {
  await app.close();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('video projects routes', () => {
  it('generates script + shots via LLM, clamping durations and defaulting chainTail', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/video-projects/${projectId}/script`,
      payload: { idea: '一只猫的一天', targetDuration: 20 },
    });
    expect(res.statusCode).toBe(200);
    const p = res.json();
    expect(p.script).toBe('完整剧本');
    expect(p.shots).toHaveLength(2);
    expect(p.shots[0].chainTail).toBe(false);
    expect(p.shots[1].chainTail).toBe(true);
    expect(p.shots[1].duration).toBe(15); // 99 被 clamp 到 15
  });

  it('PATCH shots preserves server-owned fields (candidates/selection) against stale client arrays', async () => {
    // 模拟流水线写回：服务端已有候选与选片
    const cur = db().select().from(schema.videoProjects).all().find((r) => r.id === projectId)!;
    const shots = cur.shots;
    shots[0].taskId = 42;
    shots[0].candidateAssetIds = [7, 8];
    shots[0].selectedAssetId = 7;
    db().update(schema.videoProjects).set({ shots }).where((await import('drizzle-orm')).eq(schema.videoProjects.id, projectId)).run();

    // 客户端用陈旧快照 PATCH（不含候选/选片），只是改了提示词
    const stale = shots.map((s) => ({ ...s, taskId: null, candidateAssetIds: [], selectedAssetId: null }));
    stale[0].prompt = '用户改过的提示词';
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/video-projects/${projectId}`,
      payload: { shots: stale },
    });
    expect(res.statusCode).toBe(200);
    const merged = res.json().shots[0];
    expect(merged.prompt).toBe('用户改过的提示词'); // 客户端编辑生效
    expect(merged.taskId).toBe(42); // 服务端字段保留
    expect(merged.candidateAssetIds).toEqual([7, 8]);
    expect(merged.selectedAssetId).toBe(7);
  });

  it('optimizes a shot prompt with global context and writes it back', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/video-projects/${projectId}/shots/${db().select().from(schema.videoProjects).all().find((r) => r.id === projectId)!.shots[0].id}/optimize`,
    });
    expect(res.statusCode).toBe(200);
    const optimized = res.json().prompt;
    expect(typeof optimized).toBe('string');
    expect(optimized.length).toBeGreaterThan(0);
    const row = db().select().from(schema.videoProjects).all().find((r) => r.id === projectId)!;
    expect(row.shots[0].prompt).toBe(optimized);
  });

  it('honors explicit client selection among known candidates', async () => {
    const cur = db().select().from(schema.videoProjects).all().find((r) => r.id === projectId)!;
    const next = cur.shots.map((s) => ({ ...s }));
    next[0].selectedAssetId = 8; // 用户改选另一个候选
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/video-projects/${projectId}`,
      payload: { shots: next },
    });
    expect(res.json().shots[0].selectedAssetId).toBe(8);
  });
});
