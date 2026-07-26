import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Film, RefreshCw } from 'lucide-react';
import { cn, formatDuration } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { useCanvasStore, type VideoFlowNode } from '@/canvas/store';
import { WidthResizeHandle } from '@/canvas/WidthResizeHandle';

export function VideoNode({ id, data, selected }: NodeProps<VideoFlowNode>) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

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
          视频{data.assetId != null ? ` #${data.assetId}` : ''}
        </span>
        {data.assetId != null ? (
          <button
            className="nodrag cursor-pointer text-fg-muted transition-colors hover:text-fg-secondary"
            title="更换视频"
            onClick={() => setPickerOpen(true)}
          >
            <RefreshCw size={12} />
          </button>
        ) : (
          <Film size={12} className="text-fg-muted" />
        )}
      </div>
      {data.url ? (
        <div className="relative">
          <video
            ref={videoRef}
            src={data.url}
            poster={data.thumbUrl}
            muted
            loop
            playsInline
            preload="metadata"
            className="block max-h-[240px] w-full cursor-zoom-in rounded-b-card object-cover"
            onMouseEnter={() => void videoRef.current?.play().catch(() => {})}
            onMouseLeave={() => {
              const el = videoRef.current;
              if (el) {
                el.pause();
                el.currentTime = 0;
              }
            }}
            onClick={() => setLightbox(true)}
          />
          {data.duration != null && (
            <span className="meta-mono pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-fg">
              {formatDuration(data.duration)}
            </span>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-center px-3 pb-3 pt-1">
          <Button variant="secondary" size="sm" className="nodrag" onClick={() => setPickerOpen(true)}>
            <Film size={13} /> 选择视频
          </Button>
        </div>
      )}
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />

      <AssetPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        kind="video"
        title="选择视频"
        onSelect={(a) =>
          updateNodeData(id, {
            assetId: a.id,
            url: a.url,
            thumbUrl: a.thumbUrl ?? undefined,
            duration: a.duration ?? undefined,
          })
        }
      />

      {lightbox &&
        data.url &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6"
            onClick={() => setLightbox(false)}
          >
            <video
              src={data.url}
              controls
              autoPlay
              className="max-h-[92vh] max-w-[92vw] rounded-card"
              onClick={(e) => e.stopPropagation()}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
