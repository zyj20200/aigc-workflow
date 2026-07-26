import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Film, RefreshCw, Sparkles, Square } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useModelConfigs } from '@/lib/queries';
import { cn, formatDuration } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Input, Textarea } from '@/components/ui/Input';
import { ProgressRing } from '@/components/ui/misc';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { useCanvasStore, type MediaNodeData, type TextNodeData, type VideoFlowNode } from '@/canvas/store';
import { runInplaceGenerate } from '@/canvas/runGenerate';
import { WidthResizeHandle } from '@/canvas/WidthResizeHandle';

export function VideoNode({ id, data, selected }: NodeProps<VideoFlowNode>) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const edges = useCanvasStore((s) => s.edges);
  const nodes = useCanvasStore((s) => s.nodes);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  /* 上游连入情况：视频 → 视频转绘产出位；图片 → 图生视频产出位；文本 → 文生视频产出位 */
  const upstream = useMemo(() => {
    const sources = edges
      .filter((e) => e.target === id)
      .map((e) => nodes.find((n) => n.id === e.source))
      .filter((n): n is NonNullable<typeof n> => n != null);
    return {
      videoCount: sources.filter((n) => n.type === 'video' && (n.data as MediaNodeData).assetId != null).length,
      imageCount: sources.filter((n) => n.type === 'image' && (n.data as MediaNodeData).assetId != null).length,
      hasText: sources.some((n) => n.type === 'text' && (n.data as TextNodeData).text.trim()),
    };
  }, [edges, nodes, id]);
  const canInplace =
    data.assetId == null && (upstream.videoCount > 0 || upstream.imageCount > 0 || upstream.hasText);

  const { data: videoModels } = useModelConfigs('video');
  const enabledModels = (videoModels ?? []).filter((mm) => mm.enabled);

  const cancelInplace = async () => {
    if (!data.genTaskId) return;
    try {
      await api.post(`/api/tasks/${data.genTaskId}/cancel`);
    } catch (err: any) {
      toast.error(err?.message || '取消失败');
    }
  };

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
      ) : canInplace ? (
        /* 就地生成面板（libtv 式产出位）：基于连入视频/图片/文本 + 指令，在本节点内生成 */
        <div className="space-y-1.5 px-2.5 pb-2.5 pt-0.5">
          <div className="meta-mono text-fg-muted">
            {upstream.videoCount > 0
              ? '基于连入视频转绘'
              : upstream.imageCount > 0
                ? '以连入图片为首帧生成'
                : '基于连入文本生成'}
          </div>
          <Textarea
            rows={2}
            value={data.genPrompt ?? ''}
            placeholder={
              upstream.videoCount > 0 || upstream.imageCount > 0
                ? '输入指令，如：镜头缓慢推近（可留空）'
                : '补充画面细节（可留空）'
            }
            className="nodrag min-h-[44px] px-2 py-1.5 text-xs"
            onChange={(e) => updateNodeData(id, { genPrompt: e.target.value })}
          />
          <Select
            value={data.genModelId ?? ''}
            placeholder="选择视频模型"
            options={enabledModels.map((mm) => ({ value: mm.id, label: mm.name }))}
            className="nodrag"
            onChange={(e) => updateNodeData(id, { genModelId: Number(e.target.value) || null })}
          />
          <label className="flex items-center gap-2">
            <span className="meta-mono text-fg-muted">时长</span>
            <Input
              type="number"
              min={1}
              max={15}
              value={data.genDuration ?? 5}
              className="nodrag h-7 w-16 px-2 text-xs"
              onChange={(e) => {
                const v = Number(e.target.value);
                updateNodeData(id, {
                  genDuration: Number.isFinite(v) ? Math.min(15, Math.max(1, Math.round(v))) : 5,
                });
              }}
            />
            <span className="meta-mono text-fg-muted">s</span>
          </label>
          {data.genStatus === 'running' ? (
            <div className="flex items-center justify-between px-0.5">
              <span className="flex items-center gap-2">
                <ProgressRing progress={data.genProgress ?? 0} size={22} />
                <span className="meta-mono text-fg-muted">{data.genProgress ?? 0}%</span>
              </span>
              <Button variant="ghost" size="sm" className="nodrag" onClick={() => void cancelInplace()}>
                <Square size={12} /> 取消
              </Button>
            </div>
          ) : (
            <Button
              variant="primary"
              size="sm"
              className="nodrag w-full"
              onClick={() => void runInplaceGenerate(id)}
            >
              <Sparkles size={13} /> 生成到本节点
            </Button>
          )}
          {data.genStatus === 'failed' && data.genError && (
            <p className="text-[11px] leading-snug text-danger">{data.genError}</p>
          )}
          <button
            className="nodrag w-full cursor-pointer text-center text-[11px] text-fg-muted transition-colors hover:text-fg-secondary"
            onClick={() => setPickerOpen(true)}
          >
            或从资产库选择视频
          </button>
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
