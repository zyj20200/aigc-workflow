import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Upload, Film, Music } from 'lucide-react';
import type { AssetDTO } from '@aigc/shared';
import { useAssets } from '@/lib/queries';
import { api } from '@/lib/api';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { EmptyState, Spinner } from '@/components/ui/misc';
import { cn } from '@/lib/utils';

interface Props {
  open: boolean;
  onClose: () => void;
  /** 限定可选的资产类型 */
  kind?: 'image' | 'video' | 'audio';
  onSelect: (asset: AssetDTO) => void;
  title?: string;
}

/** 资产选择器：网格浏览 + 搜索 + 就地上传 */
export function AssetPickerDialog({ open, onClose, kind, onSelect, title = '选择资产' }: Props) {
  const [q, setQ] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { data, isLoading, refetch } = useAssets({ kind, q: q || undefined, limit: 60 });

  const pick = (asset: AssetDTO) => {
    onSelect(asset);
    onClose();
  };

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const asset = await api.upload<AssetDTO>('/api/assets/upload', file);
      await refetch();
      pick(asset);
    } catch (err: any) {
      toast.error(err?.message || '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const accept =
    kind === 'image' ? 'image/*' : kind === 'video' ? 'video/*' : kind === 'audio' ? 'audio/*' : 'image/*,video/*,audio/*';

  return (
    <Dialog open={open} onClose={onClose} title={title} width="max-w-3xl">
      <div className="mb-3 flex items-center gap-2">
        <Input placeholder="搜索提示词…" value={q} onChange={(e) => setQ(e.target.value)} className="flex-1" />
        <Button
          variant="secondary"
          loading={uploading}
          onClick={() => fileRef.current?.click()}
        >
          <Upload size={14} /> 上传
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = '';
          }}
        />
      </div>
      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : !data?.items.length ? (
        <EmptyState
          title="没有可用资产"
          description="先在生成工作台创建一些内容，或点击右上角上传本地文件。"
        />
      ) : (
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-5 md:grid-cols-6">
          {data.items.map((a) => (
            <button
              key={a.id}
              onClick={() => pick(a)}
              className={cn(
                'group relative aspect-square overflow-hidden rounded-[8px] border border-line bg-ink-850',
                'transition-all hover:border-tungsten-500/60 focus-visible:border-tungsten-500',
              )}
              title={(a.meta.prompt as string) || `#${a.id}`}
            >
              {a.thumbUrl ? (
                <img src={a.thumbUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
              ) : (
                <div className="flex h-full items-center justify-center text-fg-muted">
                  {a.kind === 'video' ? <Film size={20} /> : <Music size={20} />}
                </div>
              )}
              {a.kind === 'video' && (
                <span className="meta-mono absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px] text-fg">
                  {a.duration ? `${a.duration}s` : '视频'}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </Dialog>
  );
}
