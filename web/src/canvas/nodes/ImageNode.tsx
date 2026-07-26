import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Image as ImageIcon, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { useCanvasStore, type ImageFlowNode } from '@/canvas/store';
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
      <div className="flex items-center justify-between px-3 pt-2 pb-1.5">
        <span className="meta-mono text-fg-muted">
          图片{data.assetId != null ? ` #${data.assetId}` : ''}
        </span>
        {data.assetId != null ? (
          <button
            className="nodrag cursor-pointer text-fg-muted transition-colors hover:text-fg-secondary"
            title="更换图片"
            onClick={() => setPickerOpen(true)}
          >
            <RefreshCw size={12} />
          </button>
        ) : (
          <ImageIcon size={12} className="text-fg-muted" />
        )}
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
        <div className="flex items-center justify-center px-3 pb-3 pt-1">
          <Button variant="secondary" size="sm" className="nodrag" onClick={() => setPickerOpen(true)}>
            <ImageIcon size={13} /> 选择图片
          </Button>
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
            className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/85 p-6"
            onClick={() => setLightbox(false)}
          >
            <img src={data.url} alt="" className="max-h-[92vh] max-w-[92vw] rounded-card object-contain" />
          </div>,
          document.body,
        )}
    </div>
  );
}
