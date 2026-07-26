import { eq } from 'drizzle-orm';
import type { GenerateInput, TaskDTO, TaskOrigin, TaskType } from '@aigc/shared';
import { db, schema } from './db/index.js';
import { broadcastTask } from './events.js';
import { saveOutputs, getAssetAbsPath } from './assets.js';
import { getAdapter } from './providers/registry.js';
import { runAdapter } from './providers/executor.js';
import type { AdapterCtx, ResolvedModelConfig } from './providers/types.js';
import fs from 'node:fs';

export interface EnqueueParams {
  type: TaskType;
  modelConfigId?: number | null;
  input: GenerateInput;
  origin?: TaskOrigin;
  originRef?: string | null;
  parentId?: number | null;
}

/** 任务执行器：返回资产 id 列表。assemble 等特殊类型由外部注册 */
export type TaskRunner = (
  task: typeof schema.tasks.$inferSelect,
  ctx: { signal: AbortSignal; onProgress: (p: number) => void },
) => Promise<number[]>;

const runners = new Map<string, TaskRunner>();
const abortControllers = new Map<number, AbortController>();
const runningByModel = new Map<number, number>();
let runningGlobal = 0;
let scheduling = false;

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
};

export function registerRunner(type: string, runner: TaskRunner) {
  runners.set(type, runner);
}

export function taskToDTO(row: typeof schema.tasks.$inferSelect): TaskDTO {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    origin: row.origin,
    originRef: row.originRef,
    parentId: row.parentId,
    modelConfigId: row.modelConfigId,
    modelName: row.modelName ?? undefined,
    input: row.input,
    progress: row.progress,
    error: row.error,
    resultAssetIds: row.resultAssetIds,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

function updateTask(id: number, patch: Partial<typeof schema.tasks.$inferInsert>): TaskDTO {
  const row = db().update(schema.tasks).set(patch).where(eq(schema.tasks.id, id)).returning().get();
  const dto = taskToDTO(row);
  broadcastTask(dto);
  return dto;
}

export function resolveModelConfig(id: number): ResolvedModelConfig {
  const row = db().select().from(schema.modelConfigs).where(eq(schema.modelConfigs.id, id)).get();
  if (!row) throw new Error(`模型配置不存在: ${id}`);
  if (!row.enabled) throw new Error(`模型「${row.name}」已停用`);
  return {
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
}

export function makeAdapterCtx(model: ResolvedModelConfig): AdapterCtx {
  return {
    model,
    async loadAssetAsBase64(id: number) {
      const abs = getAssetAbsPath(id);
      const ext = abs.split('.').pop()!.toLowerCase();
      return { base64: fs.readFileSync(abs).toString('base64'), mime: MIME_BY_EXT[ext] ?? 'application/octet-stream' };
    },
    async loadAssetAsPath(id: number) {
      return getAssetAbsPath(id);
    },
  };
}

/** 默认生成执行器：t2i/i2i/t2v/i2v/v2v */
const generationRunner: TaskRunner = async (task, { signal, onProgress }) => {
  if (!task.modelConfigId) throw new Error('缺少模型配置');
  const model = resolveModelConfig(task.modelConfigId);
  const adapter = getAdapter(model.kind, model.protocol);
  const ctx = makeAdapterCtx(model);
  const tProvider = Date.now();
  const outputs = await runAdapter(adapter, task.input, ctx, signal, onProgress);
  const tSave = Date.now();
  const ids = await saveOutputs(task.id, {
    prompt: task.input.prompt,
    negativePrompt: task.input.negativePrompt,
    seed: task.input.seed,
    modelName: model.name,
    protocol: model.protocol,
    taskType: task.type,
  }, outputs, signal);
  // 阶段耗时日志：定位"上游已完成但迟迟不显示"这类问题
  console.log(
    `[任务#${task.id}] ${task.type} [${model.name}] 提供方 ${((tSave - tProvider) / 1000).toFixed(1)}s · 落库 ${((Date.now() - tSave) / 1000).toFixed(1)}s · ${ids.length} 个结果`,
  );
  return ids;
};

function modelConcurrency(modelConfigId: number | null): number {
  if (!modelConfigId) return 2;
  try {
    const model = db().select().from(schema.modelConfigs).where(eq(schema.modelConfigs.id, modelConfigId)).get();
    const c = Number(model?.params?.concurrency);
    return Number.isFinite(c) && c > 0 ? c : 2;
  } catch {
    return 2;
  }
}

function globalConcurrency(): number {
  const row = db().select().from(schema.settings).where(eq(schema.settings.key, 'app')).get();
  const c = Number((row?.value as any)?.maxGlobalConcurrency);
  return Number.isFinite(c) && c > 0 ? c : 4;
}

async function runTask(row: typeof schema.tasks.$inferSelect) {
  const ac = new AbortController();
  abortControllers.set(row.id, ac);
  runningGlobal++;
  if (row.modelConfigId) {
    runningByModel.set(row.modelConfigId, (runningByModel.get(row.modelConfigId) ?? 0) + 1);
  }
  updateTask(row.id, { status: 'running', startedAt: Date.now(), progress: 1 });

  let lastProgressAt = 0;
  const onProgress = (p: number) => {
    const now = Date.now();
    if (now - lastProgressAt < 400 && p < 100) return;
    lastProgressAt = now;
    try {
      updateTask(row.id, { progress: Math.max(0, Math.min(100, Math.round(p))) });
    } catch {
      /* db 竞争忽略 */
    }
  };

  try {
    const runner = runners.get(row.type) ?? generationRunner;
    const assetIds = await runner(row, { signal: ac.signal, onProgress });
    if (ac.signal.aborted) {
      // 取消信号来迟、结果已落库：保留资产关联，任务与资产库保持一致
      updateTask(row.id, { status: 'canceled', resultAssetIds: assetIds, finishedAt: Date.now() });
    } else {
      updateTask(row.id, {
        status: 'succeeded',
        progress: 100,
        resultAssetIds: assetIds,
        finishedAt: Date.now(),
      });
    }
  } catch (err: any) {
    const canceled = ac.signal.aborted || err?.message === 'canceled';
    updateTask(row.id, {
      status: canceled ? 'canceled' : 'failed',
      error: canceled ? null : String(err?.message ?? err).slice(0, 1000),
      finishedAt: Date.now(),
    });
  } finally {
    abortControllers.delete(row.id);
    runningGlobal--;
    if (row.modelConfigId) {
      const n = (runningByModel.get(row.modelConfigId) ?? 1) - 1;
      if (n <= 0) runningByModel.delete(row.modelConfigId);
      else runningByModel.set(row.modelConfigId, n);
    }
    schedule();
  }
}

export function schedule() {
  if (scheduling) return;
  scheduling = true;
  try {
    const globalMax = globalConcurrency();
    if (runningGlobal >= globalMax) return;
    const queued = db()
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.status, 'queued'))
      .orderBy(schema.tasks.id)
      .all();
    for (const row of queued) {
      if (runningGlobal >= globalMax) break;
      if (row.modelConfigId) {
        const used = runningByModel.get(row.modelConfigId) ?? 0;
        if (used >= modelConcurrency(row.modelConfigId)) continue;
      }
      void runTask(row);
    }
  } finally {
    scheduling = false;
  }
}

export function enqueueTask(params: EnqueueParams): TaskDTO {
  const row = db()
    .insert(schema.tasks)
    .values({
      type: params.type,
      status: 'queued',
      origin: params.origin ?? 'workbench',
      originRef: params.originRef ?? null,
      parentId: params.parentId ?? null,
      modelConfigId: params.modelConfigId ?? null,
      modelName: params.modelConfigId
        ? db().select().from(schema.modelConfigs).where(eq(schema.modelConfigs.id, params.modelConfigId)).get()?.name
        : null,
      input: params.input,
      createdAt: Date.now(),
    })
    .returning()
    .get();
  const dto = taskToDTO(row);
  broadcastTask(dto);
  queueMicrotask(schedule);
  return dto;
}

export function cancelTask(id: number): TaskDTO | null {
  const row = db().select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
  if (!row) return null;
  // 级联取消子任务
  const children = db().select().from(schema.tasks).where(eq(schema.tasks.parentId, id)).all();
  for (const child of children) {
    if (child.status === 'queued' || child.status === 'running') cancelTask(child.id);
  }
  if (row.status === 'queued') {
    return updateTask(id, { status: 'canceled', finishedAt: Date.now() });
  }
  if (row.status === 'running') {
    abortControllers.get(id)?.abort();
    return taskToDTO(row); // 状态由 runTask 收尾
  }
  return taskToDTO(row);
}

export function getTask(id: number): TaskDTO | null {
  const row = db().select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
  return row ? taskToDTO(row) : null;
}
