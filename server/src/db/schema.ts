import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import type {
  ComfyTemplate,
  GenerateInput,
  ShotDTO,
  TaskOrigin,
  TaskStatus,
  TaskType,
  VideoProjectDTO,
} from '@aigc/shared';

export const modelConfigs = sqliteTable('model_configs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind').$type<'text' | 'image' | 'video'>().notNull(),
  name: text('name').notNull(),
  protocol: text('protocol').notNull(),
  baseUrl: text('base_url').notNull().default(''),
  apiKey: text('api_key').notNull().default(''),
  model: text('model').notNull().default(''),
  params: text('params', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
  comfyTemplate: text('comfy_template', { mode: 'json' }).$type<ComfyTemplate | null>(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  sort: integer('sort').notNull().default(0),
});

export const tasks = sqliteTable(
  'tasks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    type: text('type').$type<TaskType>().notNull(),
    status: text('status').$type<TaskStatus>().notNull().default('queued'),
    origin: text('origin').$type<TaskOrigin>().notNull().default('workbench'),
    originRef: text('origin_ref'),
    parentId: integer('parent_id'),
    modelConfigId: integer('model_config_id'),
    modelName: text('model_name'),
    input: text('input', { mode: 'json' }).$type<GenerateInput>().notNull().default({}),
    progress: integer('progress').notNull().default(0),
    error: text('error'),
    resultAssetIds: text('result_asset_ids', { mode: 'json' }).$type<number[]>().notNull().default([]),
    createdAt: integer('created_at').notNull(),
    startedAt: integer('started_at'),
    finishedAt: integer('finished_at'),
  },
  (t) => [index('idx_tasks_status').on(t.status), index('idx_tasks_parent').on(t.parentId)],
);

export const assets = sqliteTable(
  'assets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind').$type<'image' | 'video' | 'audio'>().notNull(),
    path: text('path').notNull(),
    thumbPath: text('thumb_path'),
    width: integer('width'),
    height: integer('height'),
    duration: integer('duration'),
    size: integer('size').notNull().default(0),
    sourceTaskId: integer('source_task_id'),
    favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
    meta: text('meta', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_assets_created').on(t.createdAt), index('idx_assets_task').on(t.sourceTaskId)],
);

export const canvases = sqliteTable('canvases', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  doc: text('doc', { mode: 'json' })
    .$type<{ nodes: any[]; edges: any[] }>()
    .notNull()
    .default({ nodes: [], edges: [] }),
  updatedAt: integer('updated_at').notNull(),
});

export const videoProjects = sqliteTable('video_projects', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  idea: text('idea').notNull().default(''),
  style: text('style').notNull().default(''),
  targetDuration: integer('target_duration').notNull().default(30),
  script: text('script').notNull().default(''),
  shots: text('shots', { mode: 'json' }).$type<ShotDTO[]>().notNull().default([]),
  assemble: text('assemble', { mode: 'json' })
    .$type<VideoProjectDTO['assemble']>()
    .notNull()
    .default({ transition: 'cut', transitionDuration: 0.5, width: 1280, height: 720, fps: 24 }),
  defaultVideoModelId: integer('default_video_model_id'),
  defaultImageModelId: integer('default_image_model_id'),
  finalAssetId: integer('final_asset_id'),
  updatedAt: integer('updated_at').notNull(),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>(),
});
