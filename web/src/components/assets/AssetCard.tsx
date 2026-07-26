import { useRef } from 'react';
import { Check, Music, Star } from 'lucide-react';
import type { AssetDTO } from '@aigc/shared';
import { cn, formatDuration } from '@/lib/utils';

const kindLabel: Record<AssetDTO['kind'], string> = {
  image: '图',
  video: '视频',
  audio: '音频',
};

interface Props {
  asset: AssetDTO;
  selected: boolean;
  /** 已进入多选模式（任意一项被选中） */
  selectionActive: boolean;
  onToggleSelect: (id: number) => void;
  onToggleFavorite: (asset: AssetDTO) => void;
  onOpen: (asset: AssetDTO) => void;
}

/** 资产卡片：方形缩略图 + 类型角标 + 收藏星标 + 悬停多选框；视频悬停静音预览 */
export function AssetCard({ asset, selected, selectionActive, onToggleSelect, onToggleFavorite, onOpen }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);

  const hoverPlay = () => {
    void videoRef.current?.play().catch(() => {});
  };
  const hoverStop = () => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    v.currentTime = 0;
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(asset)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen(asset);
      }}
      onMouseEnter={asset.kind === 'video' ? hoverPlay : undefined}
      onMouseLeave={asset.kind === 'video' ? hoverStop : undefined}
      className={cn(
        'group relative cursor-pointer overflow-hidden rounded-card border bg-ink-900 transition-colors',
        selected ? 'border-tungsten-500/70' : 'border-line hover:border-line-strong',
      )}
    >
      {asset.kind === 'image' && (
        <img
          src={asset.thumbUrl || asset.url}
          alt={(asset.meta.prompt as string) || `资产 #${asset.id}`}
          className="aspect-square w-full object-cover"
          loading="lazy"
        />
      )}
      {asset.kind === 'video' && (
        <video
          ref={videoRef}
          src={asset.url}
          poster={asset.thumbUrl || undefined}
          muted
          loop
          playsInline
          preload="none"
          className="aspect-square w-full object-cover"
        />
      )}
      {asset.kind === 'audio' && (
        <div className="flex aspect-square w-full items-center justify-center bg-ink-850 text-fg-muted">
          <Music size={24} />
        </div>
      )}

      {/* 类型角标（左下） */}
      <span className="meta-mono absolute bottom-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-fg">
        {kindLabel[asset.kind]}
      </span>
      {asset.kind === 'video' && asset.duration != null && (
        <span className="meta-mono absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-fg">
          {formatDuration(asset.duration)}
        </span>
      )}

      {/* 收藏星标（右上） */}
      <button
        aria-label={asset.favorite ? '取消收藏' : '收藏'}
        title={asset.favorite ? '取消收藏' : '收藏'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite(asset);
        }}
        className={cn(
          'absolute right-1.5 top-1.5 cursor-pointer rounded-[6px] bg-black/50 p-1 transition-all',
          asset.favorite
            ? 'text-tungsten-400 opacity-100'
            : 'text-fg opacity-0 hover:text-tungsten-300 group-hover:opacity-100',
        )}
      >
        <Star size={14} fill={asset.favorite ? 'currentColor' : 'none'} />
      </button>

      {/* 多选框（左上）：悬停或已进入多选模式时可见 */}
      <button
        aria-label={selected ? '取消选择' : '选择'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect(asset.id);
        }}
        className={cn(
          'absolute left-1.5 top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-[5px] border transition-opacity',
          selected
            ? 'border-tungsten-500 bg-tungsten-500 text-ink-950'
            : 'border-line-strong bg-black/50 text-transparent',
          selected || selectionActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
        )}
      >
        <Check size={12} strokeWidth={3} />
      </button>
    </div>
  );
}
