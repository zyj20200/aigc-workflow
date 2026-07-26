import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ShotDTO } from '@aigc/shared';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-pipe-'));
process.env.DATA_DIR = tmpDir;

const { initDb, closeDb, schema, db } = await import('../src/db/index.js');
const { ensureDirs } = await import('../src/config.js');
const { generateAll, initPipelineSubscriber, getProject } = await import('../src/pipeline/shots.js');
const { enqueueAssemble, initAssembleRunner } = await import('../src/pipeline/assemble.js');
const { getTask } = await import('../src/queue.js');

async function waitFor(cond: () => boolean, timeoutMs = 180_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 150));
  }
}

function makeShot(overrides: Partial<ShotDTO>): ShotDTO {
  return {
    id: Math.random().toString(36).slice(2, 10),
    prompt: '测试镜头',
    duration: 1,
    mode: 't2v',
    firstFrameAssetId: null,
    chainTail: false,
    modelConfigId: null,
    taskId: null,
    candidateAssetIds: [],
    selectedAssetId: null,
    ...overrides,
  };
}

let videoModelId: number;
let projectId: number;

beforeAll(() => {
  ensureDirs();
  initDb(tmpDir);
  initPipelineSubscriber();
  initAssembleRunner();
  videoModelId = db()
    .insert(schema.modelConfigs)
    .values({ kind: 'video', name: 'Mock 视频', protocol: 'mock', params: { concurrency: 2 } })
    .returning()
    .get().id;
  projectId = db()
    .insert(schema.videoProjects)
    .values({
      name: '续接测试',
      shots: [
        makeShot({ prompt: '第一镜', chainTail: false }),
        makeShot({ prompt: '第二镜', chainTail: true }),
        makeShot({ prompt: '第三镜', chainTail: true }),
      ],
      assemble: { transition: 'cut', transitionDuration: 0.5, width: 320, height: 180, fps: 24 },
      defaultVideoModelId: null,
      updatedAt: Date.now(),
    })
    .returning()
    .get().id;
});

afterAll(() => {
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('shot pipeline with tail-frame chaining', () => {
  it('generates a 3-shot chain sequentially, chaining last frames', async () => {
    // 设定默认模型（beforeAll 里的兜底写法不可靠，这里直接 update）
    const { eq } = await import('drizzle-orm');
    db()
      .update(schema.videoProjects)
      .set({ defaultVideoModelId: videoModelId })
      .where(eq(schema.videoProjects.id, projectId))
      .run();

    const { started } = await generateAll(projectId);
    expect(started).toHaveLength(1); // 只有链头先启动

    await waitFor(() => {
      const p = getProject(projectId);
      return p.shots.every((s) => s.selectedAssetId != null);
    });

    const p = getProject(projectId);
    // 第 2、3 镜的任务应是 i2v 且引用了前镜尾帧
    for (const i of [1, 2]) {
      const task = getTask(p.shots[i].taskId!)!;
      expect(task.type).toBe('i2v');
      expect(task.input.refAssetIds).toHaveLength(1);
      const frameAsset = db().select().from(schema.assets).all().find((a) => a.id === task.input.refAssetIds![0])!;
      expect(frameAsset.kind).toBe('image');
      expect((frameAsset.meta as any).role).toBe('last-frame');
      expect((frameAsset.meta as any).derivedFrom).toBe(p.shots[i - 1].selectedAssetId);
    }
  }, 180_000);

  it('assembles selected clips into a final video of expected duration', async () => {
    const task = enqueueAssemble(projectId);
    await waitFor(() => ['succeeded', 'failed'].includes(getTask(task.id)!.status));
    const done = getTask(task.id)!;
    expect(done.error ?? '').toBe('');
    expect(done.status).toBe('succeeded');

    const p = getProject(projectId);
    expect(p.finalAssetId).toBe(done.resultAssetIds[0]);
    const finalAsset = db().select().from(schema.assets).all().find((a) => a.id === p.finalAssetId)!;
    expect(finalAsset.kind).toBe('video');
    // 3 段 1s mock 视频硬切 ≈ 3s（编码取整允许 ±1s）
    expect(finalAsset.duration).toBeGreaterThanOrEqual(2);
    expect(finalAsset.duration).toBeLessThanOrEqual(4);
    expect(finalAsset.width).toBe(320);
  }, 180_000);
});
