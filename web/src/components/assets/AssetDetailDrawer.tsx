import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Clapperboard, Download, RotateCcw, Star, Trash2, Workflow, X } from 'lucide-react';
import type { AssetDTO, TaskType } from '@aigc/shared';
import { Button } from '@/components/ui/Button';
import { cn, formatBytes, formatDuration, formatTime } from '@/lib/utils';

interface Props {
  /** null 表示关闭 */
  asset: AssetDTO | null;
  onClose: () => void;
  onToggleFavorite: (asset: AssetDTO) => void;
  /** 父级负责调接口并在成功后关闭抽屉 */
  onDelete: (asset: AssetDTO) => void;
}

const kindLabel: Record<AssetDTO['kind'], string> = {
  image: '图片',
  video: '视频',
  audio: '音频',
};

/** 生成任务类型 → 工作台模式 */
const modeMap: Partial<Record<TaskType, string>> = {
  t2i: 't2i',
  i2i: 'i2i',
  t2v: 't2v',
  i2v: 'i2v',
  v2v: 'v2v',
};

function MetaRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className="shrink-0 text-xs text-fg-muted">{label}</span>
      <span className="meta-mono truncate text-fg-secondary">{value}</span>
    </div>
  );
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('已复制');
    } catch {
      toast.error('复制失败');
    }
  };
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-fg-secondary">{label}</div>
      <button
        onClick={copy}
        title="点击复制"
        className="w-full cursor-pointer rounded-control border border-line bg-ink-850 px-3 py-2 text-left text-xs leading-relaxed text-fg-secondary transition-colors hover:border-line-strong hover:text-fg"
      >
        {text}
      </button>
    </div>
  );
}

/** 资产详情右侧抽屉：预览 + 元信息 + 提示词复制 + 复用/流转操作 */
export function AssetDetailDrawer({ asset, onClose, onToggleFavorite, onDelete }: Props) {
  const navigate = useNavigate();
  // 关闭动画期间保留最后一次展示的资产
  const [shown, setShown] = useState<AssetDTO | null>(null);
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (asset) setShown(asset);
  }, [asset]);

  const open = asset != null;

  // 关闭时立即暂停播放中的媒体，动画结束后卸载内容彻底停止
  useEffect(() => {
    if (open) return;
    asideRef.current
      ?.querySelectorAll<HTMLMediaElement>('video, audio')
      .forEach((el) => el.pause());
    const t = setTimeout(() => setShown(null), 200);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const a = asset ?? shown;
  if (!a) return null;

  const reuseParams = () => {
    const mode = (a.meta.taskType && modeMap[a.meta.taskType]) || (a.kind === 'video' ? 't2v' : 't2i');
    localStorage.setItem(
      'generate-prefill',
      JSON.stringify({
        mode,
        prompt: a.meta.prompt,
        negativePrompt: a.meta.negativePrompt,
        seed: a.meta.seed,
        width: a.width,
        height: a.height,
        duration: a.duration,
      }),
    );
    toast.success('参数已带入生成工作台');
    navigate('/generate');
  };

  return createPortal(
    <>
      {open && <div className="fixed inset-0 z-30 bg-black/40" onClick={onClose} />}
      <aside
        ref={asideRef}
        aria-label="资产详情"
        className={cn(
          'fixed right-0 top-0 z-40 flex h-full w-[420px] max-w-full flex-col border-l border-line-strong bg-ink-900 shadow-2xl transition-transform duration-200',
          open ? 'translate-x-0' : 'translate-x-full',
        )}
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
          <h2 className="text-sm font-semibold">资产详情</h2>
          <span className="meta-mono text-fg-muted">#{a.id}</span>
          <Button variant="ghost" size="icon" className="ml-auto" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* 预览 */}
          {a.kind === 'image' && (
            <img src={a.url} alt={a.meta.prompt || `资产 #${a.id}`} className="w-full rounded-card border border-line" />
          )}
          {a.kind === 'video' && (
            <video src={a.url} poster={a.thumbUrl || undefined} controls className="w-full rounded-card border border-line" />
          )}
          {a.kind === 'audio' && <audio src={a.url} controls className="w-full" />}

          {/* 元信息 */}
          <div className="rounded-card border border-line bg-ink-850/60 px-4 py-2 divide-y divide-line">
            <MetaRow label="类型" value={kindLabel[a.kind]} />
            {a.width != null && a.height != null && <MetaRow label="尺寸" value={`${a.width}×${a.height}`} />}
            {a.duration != null && <MetaRow label="时长" value={formatDuration(a.duration)} />}
            <MetaRow label="大小" value={formatBytes(a.size)} />
            <MetaRow label="创建时间" value={formatTime(a.createdAt)} />
            {a.meta.modelName && <MetaRow label="模型" value={a.meta.modelName} />}
            {a.meta.protocol && <MetaRow label="协议" value={a.meta.protocol} />}
            {a.meta.seed != null && <MetaRow label="种子" value={String(a.meta.seed)} />}
          </div>

          {/* 提示词 */}
          {a.meta.prompt ? (
            <CopyBlock label="提示词" text={a.meta.prompt} />
          ) : (
            <div className="text-xs text-fg-muted">该资产没有提示词记录。</div>
          )}
          {a.meta.negativePrompt && <CopyBlock label="负向提示词" text={a.meta.negativePrompt} />}

          {/* 操作 */}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="primary" className="col-span-2" onClick={reuseParams}>
              <RotateCcw size={14} /> 复用参数
            </Button>
            {a.kind === 'image' && (
              <Button variant="secondary" onClick={() => navigate(`/video?firstFrame=${a.id}`)}>
                <Clapperboard size={14} /> 设为首帧生成视频
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate(`/canvas?addAsset=${a.id}`)}>
              <Workflow size={14} /> 发送到画布
            </Button>
            <Button variant="secondary" onClick={() => onToggleFavorite(a)}>
              <Star size={14} fill={a.favorite ? 'currentColor' : 'none'} className={a.favorite ? 'text-tungsten-400' : undefined} />
              {a.favorite ? '取消收藏' : '收藏'}
            </Button>
            <a
              href={a.url}
              download
              className="inline-flex h-8.5 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-control border border-line-strong bg-ink-800 px-3.5 text-sm text-fg transition-colors hover:bg-ink-700"
            >
              <Download size={14} /> 下载
            </a>
            <Button
              variant="danger"
              className={a.kind === 'image' ? 'col-span-2' : undefined}
              onClick={() => {
                if (window.confirm('确定删除该资产？此操作不可恢复。')) onDelete(a);
              }}
            >
              <Trash2 size={14} /> 删除
            </Button>
          </div>
        </div>
      </aside>
    </>,
    document.body,
  );
}
