import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  ImagePlus,
  Paintbrush,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AssetDTO, ModelConfigDTO, ShotDTO, TaskDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useAsset } from '@/lib/queries';
import { useTasksStore } from '@/stores/tasks';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Badge, ProgressRing } from '@/components/ui/misc';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { cn } from '@/lib/utils';

interface Props {
  shot: ShotDTO;
  index: number;
  count: number;
  projectId: number;
  imageModels: ModelConfigDTO[];
  defaultImageModelId?: number | null;
  /** 画首帧的输出尺寸（跟随成片分辨率） */
  frameSize: { width: number; height: number };
  onPatch: (patch: Partial<ShotDTO>) => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}

/** 单个分镜卡片：状态/预览 + 提示词与参数 + 生成与候选片段 */
export function ShotCard({
  shot,
  index,
  count,
  projectId,
  imageModels,
  defaultImageModelId,
  frameSize,
  onPatch,
  onMove,
  onDelete,
}: Props) {
  const [prompt, setPrompt] = useState(shot.prompt);
  const [durationDraft, setDurationDraft] = useState(String(shot.duration));
  const promptFocused = useRef(false);
  const durationFocused = useRef(false);
  const [starting, setStarting] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [paintOpen, setPaintOpen] = useState(false);

  /* 服务端数据刷新时同步未聚焦的字段，避免覆盖正在输入的内容 */
  useEffect(() => {
    if (!promptFocused.current) setPrompt(shot.prompt);
  }, [shot.prompt]);
  useEffect(() => {
    if (!durationFocused.current) setDurationDraft(String(shot.duration));
  }, [shot.duration]);

  const originRef = `shot:${projectId}:${shot.id}`;
  const liveTask = useTasksStore((s) => {
    let latest: TaskDTO | undefined;
    for (const t of Object.values(s.tasks)) {
      if (t.originRef === originRef && (latest === undefined || t.id > latest.id)) latest = t;
    }
    return latest;
  });
  const isActive = liveTask != null && (liveTask.status === 'queued' || liveTask.status === 'running');
  const failedError =
    !isActive && shot.selectedAssetId == null && liveTask?.status === 'failed'
      ? liveTask.error || '生成失败'
      : null;

  const { data: frameAsset } = useAsset(shot.firstFrameAssetId ?? null);

  const commitPrompt = () => {
    promptFocused.current = false;
    if (prompt !== shot.prompt) onPatch({ prompt });
  };

  const [optimizing, setOptimizing] = useState(false);
  /** 全局视角优化：服务端会带上剧本与全部前后分镜 */
  const optimizePrompt = async () => {
    // 先落盘当前编辑，保证优化基于最新文本
    if (prompt !== shot.prompt) onPatch({ prompt });
    setOptimizing(true);
    try {
      const res = await api.post<{ prompt: string }>(
        `/api/video-projects/${projectId}/shots/${shot.id}/optimize`,
      );
      setPrompt(res.prompt);
      toast.success('已优化本镜描述');
    } catch (err: any) {
      toast.error(err?.message || '优化失败');
    } finally {
      setOptimizing(false);
    }
  };

  const commitDuration = () => {
    durationFocused.current = false;
    const n = Math.round(Number(durationDraft));
    const clamped = Number.isFinite(n) && durationDraft.trim() !== '' ? Math.min(15, Math.max(1, n)) : shot.duration;
    setDurationDraft(String(clamped));
    if (clamped !== shot.duration) onPatch({ duration: clamped });
  };

  const generate = async () => {
    setStarting(true);
    try {
      const task = await api.post<TaskDTO>(
        `/api/video-projects/${projectId}/shots/${shot.id}/generate`,
      );
      useTasksStore.getState().upsert(task);
      toast.success(`镜 ${index + 1} 已开始生成`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '启动生成失败');
    } finally {
      setStarting(false);
    }
  };

  const hasCandidates = shot.candidateAssetIds.length > 0;

  return (
    <div className="flex gap-4 rounded-card border border-line bg-ink-900 p-3.5">
      {/* 左列：序号 + 状态 + 已选片段预览 */}
      <div className="flex w-40 shrink-0 flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="meta-mono rounded-[6px] border border-line-strong bg-ink-800 px-1.5 py-0.5 text-fg-secondary">
            镜 {index + 1}
          </span>
          {isActive && liveTask ? (
            <span className="flex items-center gap-1.5">
              <ProgressRing progress={liveTask.progress} size={22} />
              <span className="meta-mono text-tungsten-400">
                {liveTask.status === 'queued' ? '排队中' : `${Math.round(liveTask.progress)}%`}
              </span>
            </span>
          ) : shot.selectedAssetId != null ? (
            <Badge tone="ok">已完成</Badge>
          ) : failedError ? (
            <Badge tone="danger">失败</Badge>
          ) : (
            <Badge>待生成</Badge>
          )}
        </div>
        {shot.selectedAssetId != null ? (
          <SelectedPreview assetId={shot.selectedAssetId} />
        ) : (
          <div className="flex aspect-video w-40 flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-line text-fg-muted">
            <Clapperboard size={16} />
            <span className="text-[11px]">{isActive ? '生成中…' : '暂无片段'}</span>
          </div>
        )}
        {failedError && (
          <p className="line-clamp-3 text-[11px] leading-relaxed text-danger" title={failedError}>
            {failedError}
          </p>
        )}
      </div>

      {/* 中列：提示词 + 参数 */}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="relative">
          <Textarea
            rows={2}
            value={prompt}
            placeholder="该镜头的画面描述（具体、视觉化、含镜头语言）"
            className="pr-20"
            onFocus={() => {
              promptFocused.current = true;
            }}
            onChange={(e) => setPrompt(e.target.value)}
            onBlur={commitPrompt}
          />
          <button
            className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11px] text-tungsten-400 transition-colors hover:bg-tungsten-500/12 disabled:opacity-50"
            title="结合剧本与前后镜头，全局视角优化本镜描述"
            disabled={optimizing}
            onClick={() => void optimizePrompt()}
          >
            <Sparkles size={12} className={cn(optimizing && 'animate-pulse')} />
            {optimizing ? '优化中' : 'AI 优化'}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
            时长
            <span className="relative">
              <Input
                type="number"
                min={1}
                max={15}
                value={durationDraft}
                onFocus={() => {
                  durationFocused.current = true;
                }}
                onChange={(e) => setDurationDraft(e.target.value)}
                onBlur={commitDuration}
                className="h-7 w-16 pl-2 pr-5 text-xs"
              />
              <span className="meta-mono absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted">s</span>
            </span>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
            模式
            <Select
              className="w-28"
              options={[
                { value: 't2v', label: '文生视频' },
                { value: 'i2v', label: '图生视频' },
              ]}
              value={shot.mode}
              onChange={(e) => onPatch({ mode: e.target.value as ShotDTO['mode'] })}
            />
          </label>
          {index > 0 && (
            <label
              className="flex cursor-pointer items-center gap-1.5 text-xs text-fg-secondary"
              title="使用上一镜结尾画面作为本镜开头"
            >
              <input
                type="checkbox"
                checked={shot.chainTail}
                onChange={(e) => onPatch({ chainTail: e.target.checked })}
                className="h-3.5 w-3.5 cursor-pointer accent-tungsten-500"
              />
              尾帧续接
            </label>
          )}
          <span className="flex items-center gap-1.5">
            <span className="text-xs text-fg-secondary">首帧</span>
            <button
              type="button"
              title={shot.firstFrameAssetId != null ? '更换首帧（选择或上传图片）' : '从资产库选择或上传首帧图片'}
              onClick={() => setPickerOpen(true)}
              className={cn(
                'flex h-14 cursor-pointer items-center justify-center overflow-hidden rounded-[8px] border transition-colors',
                shot.firstFrameAssetId != null
                  ? 'w-24 border-line bg-ink-850 hover:border-tungsten-500/50'
                  : 'gap-1.5 border-dashed border-line-strong px-3 text-xs text-fg-muted hover:border-tungsten-500/50 hover:text-fg-secondary',
              )}
            >
              {shot.firstFrameAssetId != null && frameAsset ? (
                <img
                  src={frameAsset.thumbUrl || frameAsset.url}
                  alt="首帧"
                  className="h-full w-full object-cover"
                />
              ) : (
                <>
                  <ImagePlus size={14} /> 选择/上传首帧
                </>
              )}
            </button>
            {shot.firstFrameAssetId != null && (
              <button
                type="button"
                title="清除首帧"
                onClick={() => onPatch({ firstFrameAssetId: null })}
                className="cursor-pointer rounded p-0.5 text-fg-muted transition-colors hover:text-fg"
              >
                <X size={13} />
              </button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setPaintOpen(true)}>
              <Paintbrush size={13} /> 画首帧
            </Button>
          </span>
        </div>
      </div>

      {/* 右列：操作 + 候选片段 */}
      <div className="flex w-44 shrink-0 flex-col gap-2">
        <div className="flex items-center justify-end gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="上移"
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp size={14} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="下移"
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown size={14} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 hover:text-danger"
            title="删除分镜"
            onClick={() => {
              if (window.confirm(`删除镜 ${index + 1}？`)) onDelete();
            }}
          >
            <Trash2 size={14} />
          </Button>
        </div>
        <Button
          variant="primary"
          size="sm"
          loading={starting}
          disabled={isActive}
          onClick={() => void generate()}
        >
          {!starting && (hasCandidates ? <RefreshCw size={13} /> : <Clapperboard size={13} />)}
          {hasCandidates ? '重新生成' : '生成本镜'}
        </Button>
        {hasCandidates && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {shot.candidateAssetIds.map((id) => (
              <CandidateThumb
                key={id}
                assetId={id}
                selected={id === shot.selectedAssetId}
                onSelect={() => {
                  if (id !== shot.selectedAssetId) onPatch({ selectedAssetId: id });
                }}
              />
            ))}
          </div>
        )}
      </div>

      <AssetPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        kind="image"
        title="选择首帧图片（可在弹窗中上传本地图片）"
        onSelect={(a) => onPatch({ firstFrameAssetId: a.id, mode: 'i2v' })}
      />
      <PaintFrameDialog
        open={paintOpen}
        onClose={() => setPaintOpen(false)}
        initialPrompt={prompt}
        imageModels={imageModels}
        defaultModelId={defaultImageModelId}
        frameSize={frameSize}
        onDone={(assetId) => onPatch({ firstFrameAssetId: assetId, mode: 'i2v' })}
      />
    </div>
  );
}

/** 已选片段预览：悬停播放 + 点击放大 */
function SelectedPreview({ assetId }: { assetId: number }) {
  const { data: asset } = useAsset(assetId);
  const [lightbox, setLightbox] = useState(false);

  if (!asset) {
    return <div className="aspect-video w-40 animate-pulse rounded-[8px] border border-line bg-ink-850" />;
  }
  return (
    <>
      <div
        role="button"
        tabIndex={0}
        title="点击放大预览"
        onClick={() => setLightbox(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') setLightbox(true);
        }}
        className="relative aspect-video w-40 cursor-pointer overflow-hidden rounded-[8px] border border-line bg-ink-850 transition-colors hover:border-line-strong"
      >
        <video
          src={asset.url}
          poster={asset.thumbUrl ?? undefined}
          muted
          loop
          playsInline
          preload="metadata"
          onMouseEnter={(e) => {
            void e.currentTarget.play().catch(() => {});
          }}
          onMouseLeave={(e) => {
            e.currentTarget.pause();
            e.currentTarget.currentTime = 0;
          }}
          className="h-full w-full object-cover"
        />
        {asset.duration != null && (
          <span className="meta-mono absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px] text-fg">
            {asset.duration}s
          </span>
        )}
      </div>
      {lightbox && <ClipLightbox asset={asset} onClose={() => setLightbox(false)} />}
    </>
  );
}

/** 候选片段缩略图：点击选用 */
function CandidateThumb({
  assetId,
  selected,
  onSelect,
}: {
  assetId: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const { data: asset } = useAsset(assetId);
  return (
    <button
      type="button"
      title={selected ? '当前选用的片段' : '选用该片段'}
      onClick={onSelect}
      className={cn(
        'aspect-video h-14 shrink-0 cursor-pointer overflow-hidden rounded-[6px] border bg-ink-850 transition-all',
        selected ? 'border-transparent ring-2 ring-tungsten-500' : 'border-line hover:border-tungsten-500/50',
      )}
    >
      {asset ? (
        asset.thumbUrl ? (
          <img src={asset.thumbUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <video src={asset.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
        )
      ) : (
        <span className="block h-full w-full animate-pulse" />
      )}
    </button>
  );
}

/** 简易灯箱：Esc 或点击空白关闭 */
function ClipLightbox({ asset, onClose }: { asset: AssetDTO; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6" onClick={onClose}>
      <video
        src={asset.url}
        controls
        autoPlay
        className="max-h-full max-w-full rounded-[8px]"
        onClick={(e) => e.stopPropagation()}
      />
      <button
        type="button"
        title="关闭"
        onClick={onClose}
        className="absolute right-4 top-4 cursor-pointer rounded-[8px] bg-black/50 p-2 text-fg transition-colors hover:bg-black/80"
      >
        <X size={18} />
      </button>
    </div>,
    document.body,
  );
}

interface PaintProps {
  open: boolean;
  onClose: () => void;
  initialPrompt: string;
  imageModels: ModelConfigDTO[];
  defaultModelId?: number | null;
  frameSize: { width: number; height: number };
  onDone: (assetId: number) => void;
}

/** 画首帧：用图片模型按提示词生成一张首帧图，完成后自动设为本镜首帧 */
function PaintFrameDialog({
  open,
  onClose,
  initialPrompt,
  imageModels,
  defaultModelId,
  frameSize,
  onDone,
}: PaintProps) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [modelId, setModelId] = useState<number | ''>('');
  const [submitting, setSubmitting] = useState(false);
  const [taskId, setTaskId] = useState<number | null>(null);
  const task = useTasksStore((s) => (taskId != null ? s.tasks[taskId] : undefined));

  /* 每次打开时用镜头提示词预填 */
  useEffect(() => {
    if (open) setPrompt(initialPrompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /* 默认选中项目默认图片模型，否则第一个可用模型 */
  useEffect(() => {
    if (!imageModels.length) return;
    setModelId((prev) => {
      if (prev !== '' && imageModels.some((m) => m.id === prev)) return prev;
      if (defaultModelId != null && imageModels.some((m) => m.id === defaultModelId)) return defaultModelId;
      return imageModels[0].id;
    });
  }, [imageModels, defaultModelId]);

  /* 关注生成任务：成功则设首帧，失败则提示（对话框关闭后仍继续生效） */
  useEffect(() => {
    if (!task) return;
    if (task.status === 'succeeded') {
      setTaskId(null);
      const assetId = task.resultAssetIds[0];
      if (assetId != null) {
        onDone(assetId);
        toast.success('首帧已生成并设为本镜首帧');
      } else {
        toast.error('生成完成但没有产出图片');
      }
      onClose();
    } else if (task.status === 'failed' || task.status === 'canceled') {
      setTaskId(null);
      toast.error(task.error || '首帧生成失败');
    }
  }, [task, onClose, onDone]);

  const generating = taskId != null;

  const submit = async () => {
    if (modelId === '') {
      toast.error('请先在设置中添加并启用图片模型');
      return;
    }
    if (!prompt.trim()) {
      toast.error('请输入首帧提示词');
      return;
    }
    setSubmitting(true);
    try {
      const t = await api.post<TaskDTO>('/api/generate', {
        type: 't2i',
        modelConfigId: modelId,
        input: { prompt: prompt.trim(), width: frameSize.width, height: frameSize.height },
        origin: 'pipeline',
      });
      useTasksStore.getState().upsert(t);
      setTaskId(t.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="画首帧" width="max-w-md">
      <div className="space-y-3">
        <Field label="首帧提示词">
          <Textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </Field>
        <Field label="图片模型">
          <Select
            options={imageModels.map((m) => ({ value: m.id, label: m.name }))}
            placeholder={imageModels.length ? '选择模型' : '暂无可用图片模型'}
            value={modelId}
            onChange={(e) => setModelId(Number(e.target.value))}
          />
        </Field>
        <div className="flex items-center gap-2">
          <span className="meta-mono text-fg-muted">
            输出尺寸 {frameSize.width}×{frameSize.height}
          </span>
          <span className="flex-1" />
          {generating && (
            <span className="flex items-center gap-1.5">
              <ProgressRing progress={task?.progress ?? 0} size={20} />
              <span className="meta-mono text-tungsten-400">
                {task?.status === 'running' ? `${Math.round(task.progress)}%` : '排队中'}
              </span>
            </span>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={submitting || generating} onClick={() => void submit()}>
            生成
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
