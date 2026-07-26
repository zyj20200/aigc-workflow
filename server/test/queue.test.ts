import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 队列测试需要隔离 data 目录：先设 env 再动态 import
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-queue-'));
process.env.DATA_DIR = tmpDir;

const { initDb, closeDb, schema, db } = await import('../src/db/index.js');
const { enqueueTask, cancelTask, getTask } = await import('../src/queue.js');
const { ensureDirs } = await import('../src/config.js');

async function waitFor(cond: () => boolean, timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 100));
  }
}

let imageModelId: number;
let videoModelId: number;

beforeAll(() => {
  ensureDirs();
  initDb(tmpDir);
  imageModelId = db()
    .insert(schema.modelConfigs)
    .values({ kind: 'image', name: 'Mock 图片', protocol: 'mock', params: { concurrency: 2 } })
    .returning()
    .get().id;
  videoModelId = db()
    .insert(schema.modelConfigs)
    .values({ kind: 'video', name: 'Mock 视频', protocol: 'mock', params: { concurrency: 1 } })
    .returning()
    .get().id;
});

afterAll(() => {
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('task queue with mock providers', () => {
  it('runs a t2i task end-to-end and saves assets', async () => {
    const task = enqueueTask({
      type: 't2i',
      modelConfigId: imageModelId,
      input: { prompt: '一只赛博朋克风格的猫', count: 2, width: 256, height: 256 },
    });
    expect(task.status).toBe('queued');
    await waitFor(() => getTask(task.id)!.status === 'succeeded');
    const done = getTask(task.id)!;
    expect(done.resultAssetIds).toHaveLength(2);
    for (const assetId of done.resultAssetIds) {
      const asset = db().select().from(schema.assets).all().find((a) => a.id === assetId)!;
      expect(fs.existsSync(path.join(tmpDir, asset.path))).toBe(true);
      expect(asset.kind).toBe('image');
      expect(asset.width).toBe(256);
      expect((asset.meta as any).prompt).toContain('猫');
    }
  }, 60_000);

  it('runs a t2v mock task producing a real mp4 with duration', async () => {
    const task = enqueueTask({
      type: 't2v',
      modelConfigId: videoModelId,
      input: { prompt: '海边日落', duration: 2, width: 320, height: 180 },
    });
    await waitFor(() => ['succeeded', 'failed'].includes(getTask(task.id)!.status), 120_000);
    const done = getTask(task.id)!;
    expect(done.error ?? '').toBe('');
    expect(done.status).toBe('succeeded');
    const asset = db().select().from(schema.assets).all().find((a) => a.id === done.resultAssetIds[0])!;
    expect(asset.kind).toBe('video');
    expect(asset.duration).toBeGreaterThanOrEqual(1);
    expect(asset.thumbPath).toBeTruthy();
  }, 120_000);

  it('cancels a queued task', async () => {
    // 用并发 1 的视频模型占住槽位，再入队第二个并取消
    const blocker = enqueueTask({
      type: 't2v',
      modelConfigId: videoModelId,
      input: { prompt: 'blocker', duration: 2, width: 320, height: 180 },
    });
    const victim = enqueueTask({
      type: 't2v',
      modelConfigId: videoModelId,
      input: { prompt: 'victim', duration: 2, width: 320, height: 180 },
    });
    const canceled = cancelTask(victim.id)!;
    expect(canceled.status).toBe('canceled');
    await waitFor(() => ['succeeded', 'failed'].includes(getTask(blocker.id)!.status), 120_000);
  }, 120_000);
});
