import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initDb, closeDb, markInterruptedTasks, schema, db } from '../src/db/index.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-db-'));
  initDb(tmpDir);
});

afterEach(() => {
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('db layer', () => {
  it('inserts and reads back a model config with json params', () => {
    const inserted = db()
      .insert(schema.modelConfigs)
      .values({
        kind: 'image',
        name: '测试模型',
        protocol: 'mock',
        params: { concurrency: 3, sizes: ['1024x1024'] },
      })
      .returning()
      .get();
    expect(inserted.id).toBeGreaterThan(0);
    const row = db().select().from(schema.modelConfigs).all()[0];
    expect(row.name).toBe('测试模型');
    expect(row.params).toEqual({ concurrency: 3, sizes: ['1024x1024'] });
    expect(row.enabled).toBe(true);
  });

  it('marks interrupted queued/running tasks as failed on boot', () => {
    db().insert(schema.tasks).values({ type: 't2i', status: 'running', createdAt: Date.now() }).run();
    db().insert(schema.tasks).values({ type: 't2v', status: 'queued', createdAt: Date.now() }).run();
    db().insert(schema.tasks).values({ type: 'i2i', status: 'succeeded', createdAt: Date.now() }).run();
    const changed = markInterruptedTasks();
    expect(changed).toBe(2);
    const rows = db().select().from(schema.tasks).all();
    expect(rows.filter((r) => r.status === 'failed' && r.error === 'interrupted')).toHaveLength(2);
    expect(rows.find((r) => r.status === 'succeeded')).toBeTruthy();
  });
});
