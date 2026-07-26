import { useMemo, useState } from 'react';
import { NodeToolbar, Position } from '@xyflow/react';
import { toast } from 'sonner';
import { Film, Sparkles, Square } from 'lucide-react';
import type { AssetDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useModelConfigs } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Input, Textarea } from '@/components/ui/Input';
import { ProgressRing } from '@/components/ui/misc';
import { useCanvasStore, type MediaNodeData, type TextNodeData } from '@/canvas/store';
import { runInplaceGenerate } from '@/canvas/runGenerate';

const RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16'];

/**
 * 生成参数面板（libtv 式）：悬浮在选中的图片/视频节点下方。
 * 空节点 → 首个结果填充自身；已有内容 → 结果落到新节点（不覆盖）。
 */
export function GenPanel({ id, kind, data }: { id: string; kind: 'image' | 'video'; data: MediaNodeData }) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const edges = useCanvasStore((s) => s.edges);
  const nodes = useCanvasStore((s) => s.nodes);
  const dragging = useCanvasStore((s) => s.dragging);
  const [extracting, setExtracting] = useState(false);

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
      videoCount: sources.filter((n) => n.type === 'video' && (n.data as MediaNodeData).assetId != null).length,
      hasText: sources.some((n) => n.type === 'text' && (n.data as TextNodeData).text.trim()),
      videoAssetId: firstVideo ? ((firstVideo.data as MediaNodeData).assetId as number) : null,
    };
  }, [edges, nodes, id]);

  const { data: models } = useModelConfigs(kind);
  const enabledModels = (models ?? []).filter((m) => m.enabled);

  const modeHint =
    kind === 'video'
      ? upstream.videoCount > 0
        ? '视频转绘'
        : upstream.imageCount > 0
          ? '图生视频（连入图片作首帧）'
          : '文生视频'
      : upstream.imageCount > 0
        ? `图生图（${upstream.imageCount} 张参考）`
        : '文生图';
  const filled = data.assetId != null;

  const cancel = async () => {
    if (!data.genTaskId) return;
    try {
      await api.post(`/api/tasks/${data.genTaskId}/cancel`);
    } catch (err: any) {
      toast.error(err?.message || '取消失败');
    }
  };

  const extractTail = async () => {
    if (upstream.videoAssetId == null || extracting) return;
    setExtracting(true);
    try {
      const a = await api.post<AssetDTO>(`/api/assets/${upstream.videoAssetId}/last-frame`);
      updateNodeData(id, { assetId: a.id, url: a.url, thumbUrl: a.thumbUrl ?? undefined });
      toast.success('已抽取尾帧填充本节点');
    } catch (err: any) {
      toast.error(err?.message || '抽取尾帧失败');
    } finally {
      setExtracting(false);
    }
  };

  return (
    <NodeToolbar
      position={Position.Bottom}
      offset={12}
      isVisible={dragging ? false : undefined}
      className="w-[340px] space-y-2 rounded-[12px] border border-line-strong bg-ink-900/95 p-3 shadow-xl backdrop-blur"
    >
      <div className="flex items-center justify-between">
        <span className="meta-mono text-fg-muted">{modeHint}</span>
        {filled && <span className="meta-mono text-fg-muted">再次生成将产出新节点</span>}
      </div>
      <Textarea
        rows={2}
        value={data.genPrompt ?? ''}
        placeholder={
          upstream.hasText
            ? '补充指令（上游文本会自动并入）'
            : kind === 'image' && upstream.imageCount > 0
              ? '输入指令，如：将背景改为雪夜'
              : '描述你想生成的画面…'
        }
        className="nodrag min-h-[48px] px-2.5 py-2 text-xs"
        onChange={(e) => updateNodeData(id, { genPrompt: e.target.value })}
      />
      <div className="flex items-center gap-2">
        <Select
          value={data.genModelId ?? ''}
          placeholder={kind === 'video' ? '选择视频模型' : '选择图片模型'}
          options={enabledModels.map((m) => ({ value: m.id, label: m.name }))}
          className="nodrag flex-1"
          onChange={(e) => updateNodeData(id, { genModelId: Number(e.target.value) || null })}
        />
        {kind === 'video' && (
          <label className="flex shrink-0 items-center gap-1">
            <Input
              type="number"
              min={1}
              max={15}
              value={data.genDuration ?? 5}
              className="nodrag h-8.5 w-14 px-2 text-xs"
              onChange={(e) => {
                const v = Number(e.target.value);
                updateNodeData(id, {
                  genDuration: Number.isFinite(v) ? Math.min(15, Math.max(1, Math.round(v))) : 5,
                });
              }}
            />
            <span className="meta-mono text-fg-muted">s</span>
          </label>
        )}
      </div>
      {kind === 'image' && (
        <div className="flex items-center gap-1.5">
          <div className="flex gap-1">
            {RATIOS.map((r) => (
              <button
                key={r}
                className={cn(
                  'nodrag meta-mono cursor-pointer rounded-[6px] border px-1.5 py-1 transition-colors',
                  (data.genRatio ?? '1:1') === r
                    ? 'border-tungsten-500/60 bg-tungsten-500/12 text-tungsten-400'
                    : 'border-line-strong text-fg-secondary hover:bg-ink-800',
                )}
                onClick={() => updateNodeData(id, { genRatio: r })}
              >
                {r}
              </button>
            ))}
          </div>
          <span className="flex-1" />
          <div className="flex gap-1">
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                title={`一次生成 ${n} 张`}
                className={cn(
                  'nodrag meta-mono h-6 w-6 cursor-pointer rounded-[6px] border transition-colors',
                  (data.genCount ?? 1) === n
                    ? 'border-tungsten-500/60 bg-tungsten-500/12 text-tungsten-400'
                    : 'border-line-strong text-fg-secondary hover:bg-ink-800',
                )}
                onClick={() => updateNodeData(id, { genCount: n })}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      )}
      {data.genStatus === 'running' ? (
        <div className="flex items-center justify-between px-0.5">
          <span className="flex items-center gap-2">
            <ProgressRing progress={data.genProgress ?? 0} size={22} />
            <span className="meta-mono text-fg-muted">{data.genProgress ?? 0}%</span>
          </span>
          <Button variant="ghost" size="sm" className="nodrag" onClick={() => void cancel()}>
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
          <Sparkles size={13} /> {filled ? '再次生成（新节点）' : '生成'}
        </Button>
      )}
      {data.genStatus === 'failed' && data.genError && (
        <p className="text-[11px] leading-snug text-danger">{data.genError}</p>
      )}
      {kind === 'image' && upstream.videoAssetId != null && !filled && (
        <Button
          variant="secondary"
          size="sm"
          className="nodrag w-full"
          disabled={extracting}
          onClick={() => void extractTail()}
        >
          <Film size={13} /> {extracting ? '抽帧中…' : '抽取上游视频尾帧'}
        </Button>
      )}
    </NodeToolbar>
  );
}
