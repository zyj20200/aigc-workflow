import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import type { TaskDTO } from '@aigc/shared';
import { db, schema } from '../db/index.js';
import { enqueueTask, registerRunner } from '../queue.js';
import { getAssetAbsPath, saveOutputs } from '../assets.js';
import { stitchClips } from '../media/stitch.js';
import { getProject } from './shots.js';

/** 提交合成任务 */
export function enqueueAssemble(projectId: number): TaskDTO {
  const project = getProject(projectId);
  const missing = project.shots
    .map((s, i) => (s.selectedAssetId ? null : i + 1))
    .filter((v): v is number => v !== null);
  if (!project.shots.length) throw new Error('还没有分镜');
  if (missing.length) throw new Error(`第 ${missing.join('、')} 镜还没有可用片段，请先生成`);

  return enqueueTask({
    type: 'assemble',
    modelConfigId: null,
    input: { extra: { projectId } },
    origin: 'pipeline',
    originRef: `assemble:${projectId}`,
  });
}

/** 注册 assemble 任务执行器 */
export function initAssembleRunner() {
  registerRunner('assemble', async (task, { signal, onProgress }) => {
    const projectId = Number((task.input.extra as any)?.projectId);
    const project = getProject(projectId);

    // 排队期间项目可能被改动，运行时再校验一次
    if (!project.shots.length) throw new Error('分镜已被清空，请重新提交合成');
    const nowMissing = project.shots
      .map((s, i) => (s.selectedAssetId ? null : i + 1))
      .filter((v): v is number => v !== null);
    if (nowMissing.length) {
      throw new Error(`第 ${nowMissing.join('、')} 镜缺少已选片段（项目在排队期间被修改），请重新生成后再合成`);
    }
    const clips = project.shots.map((s) => getAssetAbsPath(s.selectedAssetId!));
    const musicPath = project.assemble.musicAssetId ? getAssetAbsPath(project.assemble.musicAssetId) : undefined;

    const finalPath = await stitchClips({
      clips,
      transition: project.assemble.transition,
      transitionDuration: project.assemble.transitionDuration,
      width: project.assemble.width,
      height: project.assemble.height,
      fps: project.assemble.fps,
      musicPath,
      signal,
      onProgress,
    });

    try {
      const ids = await saveOutputs(
        task.id,
        { projectId, projectName: project.name, role: 'final-video', taskType: 'assemble' },
        [{ kind: 'video', data: { path: finalPath } }],
      );
      db()
        .update(schema.videoProjects)
        .set({ finalAssetId: ids[0], updatedAt: Date.now() })
        .where(eq(schema.videoProjects.id, projectId))
        .run();
      return ids;
    } finally {
      fs.rmSync(finalPath, { force: true });
    }
  });
}
