import { eq, and, inArray, like } from 'drizzle-orm';
import type { ShotDTO, TaskDTO } from '@aigc/shared';
import { db, schema } from '../db/index.js';
import { enqueueTask } from '../queue.js';
import { onTaskUpdated } from '../events.js';
import { extractLastFrame } from '../media/frames.js';

type ProjectRow = typeof schema.videoProjects.$inferSelect;

/** generate-all 触发的自动链式推进：projectId 集合（进程内状态，重启后需重新触发） */
const autoChainProjects = new Set<number>();

export function getProject(id: number): ProjectRow {
  const row = db().select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id)).get();
  if (!row) throw new Error(`视频项目不存在: ${id}`);
  return row;
}

function saveShots(projectId: number, shots: ShotDTO[]) {
  db()
    .update(schema.videoProjects)
    .set({ shots, updatedAt: Date.now() })
    .where(eq(schema.videoProjects.id, projectId))
    .run();
}

function resolveShotModelId(project: ProjectRow, shot: ShotDTO): number {
  const id = shot.modelConfigId ?? project.defaultVideoModelId;
  if (!id) throw new Error('请先为项目或该分镜选择视频模型');
  return id;
}

/**
 * 生成单个分镜。
 * i2v + chainTail 且无显式首帧时：取上一镜已选片的尾帧作为首帧（续接）。
 */
export async function generateShot(projectId: number, shotId: string): Promise<TaskDTO> {
  const project = getProject(projectId);
  const shots = project.shots;
  const idx = shots.findIndex((s) => s.id === shotId);
  if (idx < 0) throw new Error(`分镜不存在: ${shotId}`);
  const shot = shots[idx];

  let refAssetIds: number[] | undefined;
  let mode: 't2v' | 'i2v' = shot.mode;

  if (shot.mode === 'i2v' || (shot.chainTail && idx > 0)) {
    let firstFrame = shot.firstFrameAssetId ?? null;
    if (!firstFrame && shot.chainTail && idx > 0) {
      const prev = shots[idx - 1];
      if (!prev.selectedAssetId) {
        throw new Error(`第 ${idx} 镜还没有生成结果，无法续接（请先生成上一镜或关闭续接）`);
      }
      firstFrame = await extractLastFrame(prev.selectedAssetId);
    }
    if (firstFrame) {
      refAssetIds = [firstFrame];
      mode = 'i2v';
    } else if (shot.mode === 'i2v') {
      throw new Error(`第 ${idx + 1} 镜是图生视频，但没有首帧图（选择首帧或开启续接）`);
    }
  }

  const task = enqueueTask({
    type: mode,
    modelConfigId: resolveShotModelId(project, shot),
    input: {
      prompt: shot.prompt,
      duration: Math.min(15, Math.max(1, shot.duration)),
      refAssetIds,
    },
    origin: 'pipeline',
    originRef: `shot:${projectId}:${shotId}`,
    parentId: null,
  });

  // 写回必须用新读的行：extractLastFrame 挂起期间其他链的完成事件可能已改写 shots
  const fresh = getProject(projectId).shots;
  const freshShot = fresh.find((s) => s.id === shotId);
  if (freshShot) {
    freshShot.taskId = task.id;
    saveShots(projectId, fresh);
  }
  return task;
}

/**
 * 整片生成：把分镜按"续接链"分组 —— chainTail=true 的镜头跟随前一镜成链；
 * 链内串行（尾帧依赖），链间并行。已有选片的镜头跳过。
 */
export async function generateAll(projectId: number): Promise<{ started: number[]; skipped: number[] }> {
  const project = getProject(projectId);
  const shots = project.shots;
  if (!shots.length) throw new Error('还没有分镜，先生成或添加分镜');

  autoChainProjects.add(projectId);
  const started: number[] = [];
  const skipped: number[] = [];

  // 找每条链的链头：第 0 镜，以及所有 chainTail=false 的镜
  for (let i = 0; i < shots.length; i++) {
    const isChainHead = i === 0 || !shots[i].chainTail;
    if (!isChainHead) continue;
    // 链头开始找第一个未完成的镜；链内遇到已完成的继续向后
    let j = i;
    while (j < shots.length && (j === i || shots[j].chainTail)) {
      if (!shots[j].selectedAssetId) break;
      skipped.push(j);
      j++;
    }
    if (j < shots.length && (j === i || shots[j].chainTail)) {
      // 只要该镜可生成（不是别的链的链头），启动它；后续由完成事件推进
      const task = await generateShot(projectId, shots[j].id);
      started.push(task.id);
    }
  }
  return { started, skipped };
}

/** 订阅任务完成事件：写回候选、自动续链 */
export function initPipelineSubscriber() {
  onTaskUpdated((task) => {
    if (task.origin !== 'pipeline' || !task.originRef?.startsWith('shot:')) return;
    if (task.status !== 'succeeded' && task.status !== 'failed' && task.status !== 'canceled') return;

    const [, pidStr, shotId] = task.originRef.split(':');
    const projectId = Number(pidStr);
    let project: ProjectRow;
    try {
      project = getProject(projectId);
    } catch {
      return;
    }
    const shots = project.shots;
    const idx = shots.findIndex((s) => s.id === shotId);
    if (idx < 0) return;
    const shot = shots[idx];

    if (task.status === 'succeeded' && task.resultAssetIds.length) {
      shot.candidateAssetIds = [...new Set([...shot.candidateAssetIds, ...task.resultAssetIds])];
      shot.selectedAssetId = shot.selectedAssetId ?? task.resultAssetIds[0];
      saveShots(projectId, shots);

      // 自动续链：跳过链内已完成的镜头，推进到第一个未完成的
      if (autoChainProjects.has(projectId)) {
        let k = idx + 1;
        while (k < shots.length && shots[k].chainTail && shots[k].selectedAssetId) k++;
        const next = shots[k];
        if (next && next.chainTail && !next.selectedAssetId) {
          generateShot(projectId, next.id).catch(() => {
            /* 续链失败：停在当前位置，用户可手动重试 */
          });
        } else {
          // 本链走完：若项目已无排队/运行中的分镜任务，撤下自动续链标记
          const pending = db()
            .select({ id: schema.tasks.id })
            .from(schema.tasks)
            .where(
              and(
                inArray(schema.tasks.status, ['queued', 'running']),
                like(schema.tasks.originRef, `shot:${projectId}:%`),
              ),
            )
            .all();
          if (!pending.length) autoChainProjects.delete(projectId);
        }
      }
    } else {
      // 失败/取消即中断该项目的自动推进，避免此后单镜生成意外触发全链
      autoChainProjects.delete(projectId);
    }
  });
}
