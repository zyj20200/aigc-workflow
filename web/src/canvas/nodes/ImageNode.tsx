import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Film, Image as ImageIcon, RefreshCw, Sparkles, Square } from 'lucide-react';
import { toast } from 'sonner';
import type { AssetDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useModelConfigs } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Input';
import { ProgressRing } from '@/components/ui/misc';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { useCanvasStore, type ImageFlowNode, type MediaNodeData, type TextNodeData } from '@/canvas/store';
import { runInplaceGenerate } from '@/canvas/runGenerate';
import { WidthResizeHandle } from '@/canvas/WidthResizeHandle';

export function ImageNode({ id, data, selected }: NodeProps<ImageFlowNode>) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const edges = useCanvasStore((s) => s.edges);
  const nodes = useCanvasStore((s) => s.nodes);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const src = data.thumbUrl || data.url;

  /* 上游连入情况：有图 → 图生图产出位；有文本 → 文生图产出位；有视频 → 可抽尾帧 */
  const upstream = useMemo(() => {
    const sources = edges
      .filter((e) => e.target === id)
      .map((e) => nodes.find((n) => n.id === e.source))
      .filter((n): n is NonNullable<typeof n> => n != null);
    const firstVideo = sources.find(
      (n) => n.type === 'video' && (n.data as MediaNodeData).assetId != null,
    );
    return {
      imageCount: sources.filter((n) => n.type === 'image' && (n.data as MediaNodeData).assetId != null).length,
      hasText: sources.some((n) => n.type === 'text' && (n.data as TextNodeData).text.trim()),
      videoAssetId: firstVideo ? ((firstVideo.data as MediaNodeData).assetId as number) : null,
    };
  }, [edges, nodes, id]);
  const canInplace =
    data.assetId == null &&
    (upstream.imageCount > 0 || upstream.hasText || upstream.videoAssetId != null);
  /* 只连入了视频：生成控件无意义，仅提供抽帧 */
  const videoOnly =
    upstream.videoAssetId != null && upstream.imageCount === 0 && !upstream.hasText;

  const extractLastFrame = async () => {
    if (upstream.videoAssetId == null || extracting) return;
    setExtracting(true);
    try {
      const a = await api.post<AssetDTO>(`/api/assets/${upstream.videoAssetId}/last-frame`);
      updateNodeData(id, { assetId: a.id, url: a.url, thumbUrl: a.thumbUrl ?? undefined });
    } catch (err: any) {
      toast.error(err?.message || '抽取尾帧失败');
    } finally {
      setExtracting(false);
    }
  };

  const { data: imageModels } = useModelConfigs('image');
  const enabledModels = (imageModels ?? []).filter((mm) => mm.enabled);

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
      ) : canInplace ? (
        /* 就地生成面板（libtv 式产出位）：基于连入图片/文本 + 指令，在本节点内生成 */
        <div className="space-y-1.5 px-2.5 pb-2.5 pt-0.5">
          <div className="meta-mono text-fg-muted">
            {videoOnly
              ? '连入视频：可抽取尾帧作为本节点图片'
              : upstream.imageCount > 0
                ? `基于 ${upstream.imageCount} 张连入图片生成`
                : '基于连入文本生成'}
          </div>
          {!videoOnly && (
            <>
              <Textarea
                rows={2}
                value={data.genPrompt ?? ''}
                placeholder={upstream.imageCount > 0 ? '输入指令，如：将背景改为雪夜' : '补充画面细节（可留空）'}
                className="nodrag min-h-[44px] px-2 py-1.5 text-xs"
                onChange={(e) => updateNodeData(id, { genPrompt: e.target.value })}
              />
              <Select
                value={data.genModelId ?? ''}
                placeholder="选择图片模型"
                options={enabledModels.map((mm) => ({ value: mm.id, label: mm.name }))}
                className="nodrag"
                onChange={(e) => updateNodeData(id, { genModelId: Number(e.target.value) || null })}
              />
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
            </>
          )}
          {upstream.videoAssetId != null && (
            <Button
              variant="secondary"
              size="sm"
              className="nodrag w-full"
              disabled={extracting}
              onClick={() => void extractLastFrame()}
            >
              <Film size={13} /> {extracting ? '抽帧中…' : '抽取上游视频尾帧'}
            </Button>
          )}
          <button
            className="nodrag w-full cursor-pointer text-center text-[11px] text-fg-muted transition-colors hover:text-fg-secondary"
            onClick={() => setPickerOpen(true)}
          >
            或从资产库选择图片
          </button>
        </div>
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
