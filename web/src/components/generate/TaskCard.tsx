import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Film, ImageOff, ImagePlus, RefreshCw, RotateCcw, Star, X } from 'lucide-react';
import type { AssetDTO, TaskDTO, TaskStatus } from '@aigc/shared';
import { api } from '@/lib/api';
import { useAsset } from '@/lib/queries';
import { Badge, ProgressRing } from '@/components/ui/misc';
import { Button } from '@/components/ui/Button';
import { cn, formatTime } from '@/lib/utils';

const STATUS: Record<TaskStatus, { label: string; tone: 'default' | 'accent' | 'ok' | 'danger' }> = {
  queued: { label: '排队中', tone: 'accent' },
  running: { label: '生成中', tone: 'accent' },
  succeeded: { label: '已完成', tone: 'ok' },
  failed: { label: '失败', tone: 'danger' },
  canceled: { label: '已取消', tone: 'default' },
};

const TYPE_LABEL: Record<string, string> = {
  t2i: '文生图',
  i2i: '图生图',
  t2v: '文生视频',
  i2v: '图生视频',
  v2v: '视频转视频',
  assemble: '合成',
};

interface CardProps {
  task: TaskDTO;
  onRerun: (task: TaskDTO) => void;
  onUseAsRef: (asset: AssetDTO, mode: 'i2i' | 'i2v') => void;
}

/** 任务卡片：状态、元信息、进度/错误、结果缩略图与快捷操作 */
export function TaskCard({ task, onRerun, onUseAsRef }: CardProps) {
  const qc = useQueryClient();
  const [acting, setActing] = useState(false);
  const status = STATUS[task.status];
  const isVideoTask = task.type === 't2v' || task.type === 'i2v' || task.type === 'v2v';

  const metaParts: string[] = [TYPE_LABEL[task.type] ?? task.type];
  if (task.modelName) metaParts.push(task.modelName);
  if (isVideoTask && task.input.duration) metaParts.push(`${task.input.duration}s`);
  if (task.input.width && task.input.height) metaParts.push(`${task.input.width}×${task.input.height}`);
  if (task.input.seed != null) metaParts.push(`seed ${task.input.seed}`);
  metaParts.push(formatTime(task.createdAt));

  const cancel = async () => {
    setActing(true);
    try {
      await api.post(`/api/tasks/${task.id}/cancel`);
      toast.success('已取消');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '取消失败');
    } finally {
      setActing(false);
    }
  };

  const retry = async () => {
    setActing(true);
    try {
      await api.post(`/api/tasks/${task.id}/retry`);
      toast.success('已重新提交');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重试失败');
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="rounded-card border border-line bg-ink-900 p-3.5">
      <div className="flex items-center gap-2">
        <Badge tone={status.tone}>{status.label}</Badge>
        <span className="meta-mono min-w-0 truncate text-fg-muted">{metaParts.join(' · ')}</span>
        <span className="flex-1" />
        {(task.status === 'queued' || task.status === 'running') && (
          <Button variant="ghost" size="sm" loading={acting} onClick={() => void cancel()}>
            取消
          </Button>
        )}
        {task.status === 'failed' && (
          <Button variant="secondary" size="sm" loading={acting} onClick={() => void retry()}>
            {!acting && <RotateCcw size={13} />}
            重试
          </Button>
        )}
      </div>

      {task.input.prompt && (
        <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-fg-secondary">{task.input.prompt}</p>
      )}

      {task.status === 'running' && (
        <div className="mt-2.5 flex items-center gap-2.5">
          <ProgressRing progress={task.progress} size={28} />
          <span className="meta-mono text-fg-secondary">{Math.round(task.progress)}%</span>
        </div>
      )}

      {task.status === 'failed' && task.error && (
        <p className="mt-2 text-xs leading-relaxed text-danger">{task.error}</p>
      )}

      {task.status === 'succeeded' && task.resultAssetIds.length > 0 && (
        <div className={cn('mt-2.5 grid gap-2', isVideoTask ? 'grid-cols-2' : 'grid-cols-4')}>
          {task.resultAssetIds.map((id) => (
            <ResultThumb key={id} assetId={id} task={task} onRerun={onRerun} onUseAsRef={onUseAsRef} />
          ))}
        </div>
      )}
    </div>
  );
}

function ActionButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      className="cursor-pointer rounded-[6px] p-1.5 text-fg transition-colors hover:bg-white/15"
    >
      {children}
    </button>
  );
}

interface ThumbProps {
  assetId: number;
  task: TaskDTO;
  onRerun: (task: TaskDTO) => void;
  onUseAsRef: (asset: AssetDTO, mode: 'i2i' | 'i2v') => void;
}

/** 单个结果缩略图：悬停快捷操作 + 点击放大 */
function ResultThumb({ assetId, task, onRerun, onUseAsRef }: ThumbProps) {
  const qc = useQueryClient();
  const { data: asset, isLoading, isError } = useAsset(assetId);
  const [lightbox, setLightbox] = useState(false);
  const isVideoTask = task.type === 't2v' || task.type === 'i2v' || task.type === 'v2v';
  const aspect = isVideoTask ? 'aspect-video' : 'aspect-square';

  if (isLoading) {
    return <div className={cn(aspect, 'animate-pulse rounded-[8px] border border-line bg-ink-850')} />;
  }
  if (isError || !asset) {
    return (
      <div className={cn(aspect, 'flex items-center justify-center rounded-[8px] border border-line bg-ink-850 text-fg-muted')}>
        <ImageOff size={16} />
      </div>
    );
  }

  const toggleFavorite = async () => {
    try {
      await api.patch(`/api/assets/${asset.id}`, { favorite: !asset.favorite });
      void qc.invalidateQueries({ queryKey: ['asset', asset.id] });
      void qc.invalidateQueries({ queryKey: ['assets'] });
      toast.success(asset.favorite ? '已取消收藏' : '已收藏');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败');
    }
  };

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={() => setLightbox(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') setLightbox(true);
        }}
        className={cn(
          aspect,
          'group relative cursor-pointer overflow-hidden rounded-[8px] border border-line bg-ink-850 transition-colors hover:border-line-strong',
        )}
      >
        {asset.kind === 'video' ? (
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
        ) : (
          <img src={asset.thumbUrl || asset.url} alt="" loading="lazy" className="h-full w-full object-cover" />
        )}
        {asset.favorite && (
          <Star size={13} className="absolute left-1.5 top-1.5 fill-tungsten-400 text-tungsten-400 drop-shadow" />
        )}
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-0.5 bg-gradient-to-t from-black/85 to-transparent pb-1 pt-6 opacity-0 transition-opacity group-hover:opacity-100">
          <ActionButton title="再次生成" onClick={() => onRerun(task)}>
            <RefreshCw size={14} />
          </ActionButton>
          {asset.kind === 'image' && (
            <>
              <ActionButton title="图生图" onClick={() => onUseAsRef(asset, 'i2i')}>
                <ImagePlus size={14} />
              </ActionButton>
              <ActionButton title="图生视频" onClick={() => onUseAsRef(asset, 'i2v')}>
                <Film size={14} />
              </ActionButton>
            </>
          )}
          <a
            title="下载"
            href={asset.url}
            download
            onClick={(e) => e.stopPropagation()}
            className="cursor-pointer rounded-[6px] p-1.5 text-fg transition-colors hover:bg-white/15"
          >
            <Download size={14} />
          </a>
          <ActionButton title={asset.favorite ? '取消收藏' : '收藏'} onClick={() => void toggleFavorite()}>
            <Star size={14} className={asset.favorite ? 'fill-tungsten-400 text-tungsten-400' : undefined} />
          </ActionButton>
        </div>
      </div>
      {lightbox && <Lightbox asset={asset} onClose={() => setLightbox(false)} />}
    </>
  );
}

/** 简易灯箱：Esc 或点击空白关闭 */
function Lightbox({ asset, onClose }: { asset: AssetDTO; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6" onClick={onClose}>
      {asset.kind === 'video' ? (
        <video
          src={asset.url}
          controls
          autoPlay
          className="max-h-full max-w-full rounded-[8px]"
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <img src={asset.url} alt="" className="max-h-full max-w-full rounded-[8px] object-contain" />
      )}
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
