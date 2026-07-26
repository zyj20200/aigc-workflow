import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { inArray } from 'drizzle-orm';
import path from 'node:path';
import fs from 'node:fs';
import * as schema from './schema.js';

export { schema };

export type Db = BetterSQLite3Database<typeof schema>;

let _db: Db | null = null;
let _sqlite: Database.Database | null = null;

/** 代码即 schema：启动时幂等建表（单用户本地应用，无需外部迁移工具链） */
const DDL = `
CREATE TABLE IF NOT EXISTS model_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL,
  base_url TEXT NOT NULL DEFAULT '',
  api_key TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '{}',
  comfy_template TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  origin TEXT NOT NULL DEFAULT 'workbench',
  origin_ref TEXT,
  parent_id INTEGER,
  model_config_id INTEGER,
  model_name TEXT,
  input TEXT NOT NULL DEFAULT '{}',
  progress INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  result_asset_ids TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id);
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  thumb_path TEXT,
  width INTEGER,
  height INTEGER,
  duration INTEGER,
  size INTEGER NOT NULL DEFAULT 0,
  source_task_id INTEGER,
  favorite INTEGER NOT NULL DEFAULT 0,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_created ON assets(created_at);
CREATE INDEX IF NOT EXISTS idx_assets_task ON assets(source_task_id);
CREATE TABLE IF NOT EXISTS canvases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  doc TEXT NOT NULL DEFAULT '{"nodes":[],"edges":[]}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS video_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  idea TEXT NOT NULL DEFAULT '',
  style TEXT NOT NULL DEFAULT '',
  target_duration INTEGER NOT NULL DEFAULT 30,
  script TEXT NOT NULL DEFAULT '',
  shots TEXT NOT NULL DEFAULT '[]',
  assemble TEXT NOT NULL DEFAULT '{"transition":"cut","transitionDuration":0.5,"width":1280,"height":720,"fps":24}',
  default_video_model_id INTEGER,
  default_image_model_id INTEGER,
  final_asset_id INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

export function initDb(dataDir: string): Db {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'app.db');
  _sqlite = new Database(file);
  _sqlite.pragma('journal_mode = WAL');
  _sqlite.pragma('foreign_keys = ON');
  _sqlite.exec(DDL);
  _db = drizzle(_sqlite, { schema });
  return _db;
}

export function db(): Db {
  if (!_db) throw new Error('db not initialized — call initDb() first');
  return _db;
}

export function closeDb() {
  _sqlite?.close();
  _sqlite = null;
  _db = null;
}

/** 进程重启时把中断的任务标记为失败 */
export function markInterruptedTasks(): number {
  const res = db()
    .update(schema.tasks)
    .set({ status: 'failed', error: 'interrupted', finishedAt: Date.now() })
    .where(inArray(schema.tasks.status, ['queued', 'running']))
    .run();
  return res.changes;
}
