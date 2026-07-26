import { useState } from 'react';
import { Film, ImagePlus, X } from 'lucide-react';
import type { AssetDTO } from '@aigc/shared';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { cn } from '@/lib/utils';

interface Props {
  kind: 'image' | 'video';
  label: string;
  asset: AssetDTO | null;
  onChange: (asset: AssetDTO | null) => void;
  hint?: string;
}

/** 参考素材选择器：缩略图预览 + 资产库选择/上传 */
export function RefPicker({ kind, label, asset, onChange, hint }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-xs font-medium text-fg-secondary">{label}</span>
        {hint && <span className="text-[11px] text-fg-muted">{hint}</span>}
      </div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={cn(
          'group relative aspect-video w-full cursor-pointer overflow-hidden rounded-control transition-colors',
          asset
            ? 'border border-line bg-ink-850'
            : 'flex flex-col items-center justify-center gap-1.5 border border-dashed border-line-strong text-fg-muted hover:border-tungsten-500/50 hover:text-fg-secondary',
        )}
      >
        {asset ? (
          <>
            {asset.kind === 'video' && !asset.thumbUrl ? (
              <video src={asset.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
            ) : (
              <img src={asset.thumbUrl || asset.url} alt={label} className="h-full w-full object-cover" />
            )}
            {asset.kind === 'video' && (
              <span className="meta-mono absolute bottom-1.5 left-1.5 rounded bg-black/70 px-1 py-0.5 text-[10px] text-fg">
                {asset.duration ? `${asset.duration}s` : '视频'}
              </span>
            )}
            <button
              type="button"
              title="移除"
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
              className="absolute right-1.5 top-1.5 cursor-pointer rounded-[6px] bg-black/60 p-1 text-fg opacity-0 transition-opacity hover:bg-black/85 group-hover:opacity-100"
            >
              <X size={14} />
            </button>
          </>
        ) : (
          <>
            {kind === 'video' ? <Film size={18} /> : <ImagePlus size={18} />}
            <span className="text-xs">点击选择或上传</span>
          </>
        )}
      </div>
      <AssetPickerDialog
        open={open}
        onClose={() => setOpen(false)}
        kind={kind}
        title={`选择${label}`}
        onSelect={(a) => onChange(a)}
      />
    </div>
  );
}
