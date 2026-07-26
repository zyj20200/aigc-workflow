import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Image as ImageIcon, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { useCanvasStore, type ImageFlowNode } from '@/canvas/store';
import { GenPanel } from '@/canvas/GenPanel';
import { WidthResizeHandle } from '@/canvas/WidthResizeHandle';

export function ImageNode({ id, data, selected }: NodeProps<ImageFlowNode>) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const src = data.thumbUrl || data.url;

  return (
    <div
      className={cn(
        'relative w-full rounded-card border bg-ink-900 shadow-lg shadow-black/30 transition-colors',
        selected ? 'border-tungsten-500/60' : 'border-line-strong',
      )}
    >
      {selected && <WidthResizeHandle id={id} />}
      {/* 选中后：libtv 式参数面板悬浮在节点下方 */}
      <GenPanel id={id} kind="image" data={data} />

      <div className="flex items-center justify-between px-3 pt-2 pb-1.5">
        <span className="meta-mono text-fg-muted">
          图片{data.assetId != null ? ` #${data.assetId}` : ''}
        </span>
        <button
          className="nodrag cursor-pointer text-fg-muted transition-colors hover:text-fg-secondary"
          title={data.assetId != null ? '更换图片' : '从资产库选择图片'}
          onClick={() => setPickerOpen(true)}
        >
          {data.assetId != null ? <RefreshCw size={12} /> : <ImageIcon size={12} />}
        </button>
      </div>
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className="block w-full cursor-zoom-in rounded-b-card"
          onClick={() => setLightbox(true)}
        />
      ) : (
        <div
          className={cn(
            'mx-2.5 mb-2.5 flex aspect-video cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[8px]',
            'border border-dashed border-line-strong text-fg-muted transition-colors hover:border-tungsten-500/40',
            data.genStatus === 'running' && 'border-tungsten-500/40',
          )}
        >
          <ImageIcon size={22} className="opacity-60" />
          <span className="text-[11px]">
            {data.genStatus === 'running'
              ? `生成中 ${data.genProgress ?? 0}%`
              : '选中节点，在下方设置并生成'}
          </span>
        </div>
      )}
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />

      <AssetPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        kind="image"
        title="选择图片"
        onSelect={(a) =>
          updateNodeData(id, { assetId: a.id, url: a.url, thumbUrl: a.thumbUrl ?? undefined })
        }
      />

      {lightbox &&
        data.url &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6"
            onClick={() => setLightbox(false)}
          >
            <img src={data.url} alt="" className="max-h-[92vh] max-w-[92vw] rounded-card object-contain" />
          </div>,
          document.body,
        )}
    </div>
  );
}
