import { useCallback, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Clapperboard, Play, Plus } from 'lucide-react';
import type { ShotDTO, VideoProjectDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useModelConfigs } from '@/lib/queries';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { EmptyState } from '@/components/ui/misc';
import { ShotCard } from './ShotCard';

interface Props {
  project: VideoProjectDTO;
}

/** 第二步：分镜表编辑与逐镜生成 */
export function StoryboardStep({ project }: Props) {
  const qc = useQueryClient();
  const [batching, setBatching] = useState(false);

  const { data: videoModelData } = useModelConfigs('video');
  const { data: imageModelData } = useModelConfigs('image');
  const videoModels = useMemo(
    () => (videoModelData ?? []).filter((m) => m.enabled).sort((a, b) => a.sort - b.sort),
    [videoModelData],
  );
  const imageModels = useMemo(
    () => (imageModelData ?? []).filter((m) => m.enabled).sort((a, b) => a.sort - b.sort),
    [imageModelData],
  );

  /** 所有分镜修改的唯一出口：整表 PATCH（服务端整体替换 shots 数组） */
  const patchShots = useCallback(
    async (next: ShotDTO[]) => {
      const key = ['video-project', project.id];
      const prev = qc.getQueryData<VideoProjectDTO>(key);
      if (prev) qc.setQueryData(key, { ...prev, shots: next }); // 乐观更新，避免排序/勾选闪烁
      try {
        const row = await api.patch<VideoProjectDTO>(`/api/video-projects/${project.id}`, {
          shots: next,
        });
        qc.setQueryData(key, row);
        void qc.invalidateQueries({ queryKey: ['video-projects'] });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '保存分镜失败');
        void qc.invalidateQueries({ queryKey: key });
      }
    },
    [project.id, qc],
  );

  /** 始终基于最新缓存计算下一份分镜表，降低并发刷新时的覆盖风险 */
  const currentShots = useCallback(
    (): ShotDTO[] => qc.getQueryData<VideoProjectDTO>(['video-project', project.id])?.shots ?? project.shots,
    [project.id, project.shots, qc],
  );

  const updateShot = (id: string, patch: Partial<ShotDTO>) => {
    void patchShots(currentShots().map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const moveShot = (id: string, dir: -1 | 1) => {
    const shots = [...currentShots()];
    const i = shots.findIndex((s) => s.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= shots.length) return;
    [shots[i], shots[j]] = [shots[j], shots[i]];
    void patchShots(shots);
  };

  const removeShot = (id: string) => {
    void patchShots(currentShots().filter((s) => s.id !== id));
  };

  const addShot = () => {
    const shots = currentShots();
    const next: ShotDTO = {
      id: crypto.randomUUID().slice(0, 8),
      prompt: '',
      duration: 5,
      mode: 't2v',
      firstFrameAssetId: null,
      chainTail: shots.length > 0,
      modelConfigId: null,
      taskId: null,
      candidateAssetIds: [],
      selectedAssetId: null,
    };
    void patchShots([...shots, next]);
  };

  const setDefaultVideoModel = async (id: number | null) => {
    try {
      const row = await api.patch<VideoProjectDTO>(`/api/video-projects/${project.id}`, {
        defaultVideoModelId: id,
      });
      qc.setQueryData(['video-project', project.id], row);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    }
  };

  const generateAll = async () => {
    setBatching(true);
    try {
      const res = await api.post<{ started: number[]; skipped: number[] }>(
        `/api/video-projects/${project.id}/generate-all`,
      );
      toast.success(`已启动 ${res.started.length} 个镜头，跳过 ${res.skipped.length} 个`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '启动失败');
    } finally {
      setBatching(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="shrink-0 text-xs text-fg-secondary">默认视频模型</span>
        <Select
          className="w-52"
          options={videoModels.map((m) => ({ value: m.id, label: m.name }))}
          placeholder={videoModels.length ? '选择模型' : '暂无可用视频模型'}
          value={project.defaultVideoModelId ?? ''}
          onChange={(e) => {
            const v = e.target.value;
            void setDefaultVideoModel(v === '' ? null : Number(v));
          }}
        />
        <span className="flex-1" />
        <Button variant="secondary" onClick={addShot}>
          <Plus size={14} /> 添加分镜
        </Button>
        <Button
          variant="primary"
          loading={batching}
          disabled={!project.shots.length}
          onClick={() => void generateAll()}
        >
          {!batching && <Play size={14} />}
          一键生成全部
        </Button>
      </div>

      {project.shots.length === 0 ? (
        <EmptyState
          icon={<Clapperboard size={28} />}
          title="还没有分镜"
          description="回到「剧本」一步用 AI 生成分镜表，或点击上方「添加分镜」手动创建。"
        />
      ) : (
        <div className="flex flex-col gap-3">
          {project.shots.map((shot, i) => (
            <ShotCard
              key={shot.id}
              shot={shot}
              index={i}
              count={project.shots.length}
              projectId={project.id}
              imageModels={imageModels}
              defaultImageModelId={project.defaultImageModelId}
              frameSize={{ width: project.assemble.width, height: project.assemble.height }}
              onPatch={(patch) => updateShot(shot.id, patch)}
              onMove={(dir) => moveShot(shot.id, dir)}
              onDelete={() => removeShot(shot.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
