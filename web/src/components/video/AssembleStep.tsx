import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Clapperboard, Download, Music, X } from 'lucide-react';
import type { TaskDTO, VideoProjectDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useAsset } from '@/lib/queries';
import { useTasksStore } from '@/stores/tasks';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { ProgressRing, Spinner } from '@/components/ui/misc';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { formatDuration } from '@/lib/utils';

interface Props {
  project: VideoProjectDTO;
}

const TRANSITIONS = [
  { value: 'cut', label: '硬切' },
  { value: 'xfade', label: '交叉淡化' },
  { value: 'fadeblack', label: '黑场过渡' },
];

const RESOLUTIONS = [
  { value: '1280x720', label: '1280×720 横屏', width: 1280, height: 720 },
  { value: '1920x1080', label: '1920×1080 横屏', width: 1920, height: 1080 },
  { value: '720x1280', label: '720×1280 竖屏', width: 720, height: 1280 },
  { value: '1080x1920', label: '1080×1920 竖屏', width: 1080, height: 1920 },
];

function stageHint(progress: number): string {
  if (progress < 40) return '归一化片段';
  if (progress < 75) return '拼接转场';
  return '即将完成';
}

/** 第三步：转场/分辨率/音乐设置 + 合成成片 */
export function AssembleStep({ project }: Props) {
  const qc = useQueryClient();
  const [musicOpen, setMusicOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [tdDraft, setTdDraft] = useState(String(project.assemble.transitionDuration));
  const tdFocused = useRef(false);

  useEffect(() => {
    if (!tdFocused.current) setTdDraft(String(project.assemble.transitionDuration));
  }, [project.assemble.transitionDuration]);

  const assemble = project.assemble;
  const { data: music } = useAsset(assemble.musicAssetId ?? null);
  const { data: finalAsset } = useAsset(project.finalAssetId ?? null);

  const originRef = `assemble:${project.id}`;
  const assembleTask = useTasksStore((s) => {
    let latest: TaskDTO | undefined;
    for (const t of Object.values(s.tasks)) {
      if (t.originRef === originRef && (latest === undefined || t.id > latest.id)) latest = t;
    }
    return latest;
  });
  const assembling =
    assembleTask != null && (assembleTask.status === 'queued' || assembleTask.status === 'running');

  /** 合成设置的唯一出口：整对象 PATCH */
  const saveAssemble = async (patch: Partial<VideoProjectDTO['assemble']>) => {
    try {
      const row = await api.patch<VideoProjectDTO>(`/api/video-projects/${project.id}`, {
        assemble: { ...assemble, ...patch },
      });
      qc.setQueryData(['video-project', project.id], row);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    }
  };

  const commitTransitionDuration = () => {
    tdFocused.current = false;
    const n = Number(tdDraft);
    const clamped =
      Number.isFinite(n) && tdDraft.trim() !== ''
        ? Math.round(Math.min(2, Math.max(0.1, n)) * 10) / 10
        : assemble.transitionDuration;
    setTdDraft(String(clamped));
    if (clamped !== assemble.transitionDuration) void saveAssemble({ transitionDuration: clamped });
  };

  const submit = async () => {
    setSubmitting(true);
    try {
      const task = await api.post<TaskDTO>(`/api/video-projects/${project.id}/assemble`);
      useTasksStore.getState().upsert(task);
      toast.success('合成已开始');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '合成失败');
    } finally {
      setSubmitting(false);
    }
  };

  const shots = project.shots;
  const readyCount = shots.filter((s) => s.selectedAssetId != null).length;
  const missing = shots
    .map((s, i) => (s.selectedAssetId == null ? i + 1 : null))
    .filter((n): n is number => n != null);
  const resValue = `${assemble.width}x${assemble.height}`;
  const resOptions = RESOLUTIONS.some((r) => r.value === resValue)
    ? RESOLUTIONS
    : [...RESOLUTIONS, { value: resValue, label: `${assemble.width}×${assemble.height}`, width: assemble.width, height: assemble.height }];

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {/* 合成设置 */}
      <div className="space-y-4 rounded-card border border-line bg-ink-900 p-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="转场">
            <Select
              options={TRANSITIONS}
              value={assemble.transition}
              onChange={(e) =>
                void saveAssemble({ transition: e.target.value as VideoProjectDTO['assemble']['transition'] })
              }
            />
          </Field>
          <Field label="过渡时长" hint="0.1-2s">
            <div className="relative">
              <Input
                type="number"
                min={0.1}
                max={2}
                step={0.1}
                disabled={assemble.transition === 'cut'}
                value={tdDraft}
                onFocus={() => {
                  tdFocused.current = true;
                }}
                onChange={(e) => setTdDraft(e.target.value)}
                onBlur={commitTransitionDuration}
                className="pr-7"
              />
              <span className="meta-mono absolute right-3 top-1/2 -translate-y-1/2 text-fg-muted">s</span>
            </div>
          </Field>
          <Field label="分辨率">
            <Select
              options={resOptions.map((r) => ({ value: r.value, label: r.label }))}
              value={resValue}
              onChange={(e) => {
                const r = resOptions.find((x) => x.value === e.target.value);
                if (r) void saveAssemble({ width: r.width, height: r.height });
              }}
            />
          </Field>
          <Field label="帧率">
            <Select
              options={[
                { value: 24, label: '24 fps' },
                { value: 30, label: '30 fps' },
              ]}
              value={assemble.fps}
              onChange={(e) => void saveAssemble({ fps: Number(e.target.value) })}
            />
          </Field>
        </div>

        <div>
          <div className="mb-1.5 flex items-baseline justify-between">
            <span className="text-xs font-medium text-fg-secondary">背景音乐</span>
            <span className="text-[11px] text-fg-muted">音乐会循环并压低音量混入</span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setMusicOpen(true)}>
              <Music size={13} />
              {assemble.musicAssetId != null ? '更换音乐' : '选择音乐'}
            </Button>
            {assemble.musicAssetId != null && (
              <>
                <span className="meta-mono text-fg-secondary">
                  #{assemble.musicAssetId}
                  {music?.duration != null ? ` · ${formatDuration(music.duration)}` : ''}
                </span>
                <button
                  type="button"
                  title="清除音乐"
                  onClick={() => void saveAssemble({ musicAssetId: null })}
                  className="cursor-pointer rounded p-1 text-fg-muted transition-colors hover:text-fg"
                >
                  <X size={13} />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 就绪状态 + 合成 */}
      <div className="space-y-3 rounded-card border border-line bg-ink-900 p-4">
        <div className="meta-mono text-fg-secondary">
          {readyCount}/{shots.length} 镜就绪
        </div>
        {missing.length > 0 && (
          <p className="text-xs leading-relaxed text-danger">
            缺少已选片段：{missing.map((n) => `镜 ${n}`).join('、')}
          </p>
        )}
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          loading={submitting || assembling}
          disabled={!shots.length}
          onClick={() => void submit()}
        >
          {!(submitting || assembling) && <Clapperboard size={16} />}
          合成成片
        </Button>
        {assembling && assembleTask && (
          <div className="flex items-center gap-3">
            <ProgressRing progress={assembleTask.progress} size={32} />
            <div>
              <div className="text-xs text-fg-secondary">{stageHint(assembleTask.progress)}</div>
              <div className="meta-mono mt-0.5 text-fg-muted">
                归一化 → 拼接 → 完成 · {Math.round(assembleTask.progress)}%
              </div>
            </div>
          </div>
        )}
        {!assembling && assembleTask?.status === 'failed' && (
          <p className="text-xs leading-relaxed text-danger">
            上次合成失败：{assembleTask.error || '未知错误'}
          </p>
        )}
      </div>

      {/* 成片 */}
      {project.finalAssetId != null && (
        <div className="overflow-hidden rounded-card border border-line bg-ink-900">
          <div className="border-b border-line px-4 py-2.5 text-xs font-medium text-fg-secondary">成片</div>
          {finalAsset ? (
            <video
              src={finalAsset.url}
              poster={finalAsset.thumbUrl ?? undefined}
              controls
              className="aspect-video w-full bg-black"
            />
          ) : (
            <div className="flex aspect-video w-full items-center justify-center bg-ink-850">
              <Spinner />
            </div>
          )}
          <div className="flex items-center gap-3 border-t border-line px-4 py-3">
            <span className="meta-mono text-fg-muted">
              {finalAsset?.duration != null ? `${finalAsset.duration}s` : ''}
              {finalAsset?.width && finalAsset?.height ? ` · ${finalAsset.width}×${finalAsset.height}` : ''}
            </span>
            <span className="flex-1 text-right text-[11px] text-fg-muted">成片已保存到资产库</span>
            {finalAsset && (
              <a
                href={finalAsset.url}
                download
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] border border-line-strong bg-ink-800 px-2.5 text-xs text-fg transition-colors hover:bg-ink-700"
              >
                <Download size={13} /> 下载成片
              </a>
            )}
          </div>
        </div>
      )}

      <AssetPickerDialog
        open={musicOpen}
        onClose={() => setMusicOpen(false)}
        kind="audio"
        title="选择背景音乐"
        onSelect={(a) => void saveAssemble({ musicAssetId: a.id })}
      />
    </div>
  );
}
