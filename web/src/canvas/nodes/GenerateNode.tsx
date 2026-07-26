import { useEffect } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { api } from '@/lib/api';
import { useModelConfigs } from '@/lib/queries';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { ProgressRing } from '@/components/ui/misc';
import { useCanvasStore, type GenerateFlowNode, type GenerateTaskType } from '@/canvas/store';
import { runGenerateNode } from '@/canvas/runGenerate';

const TASK_TYPES: { value: GenerateTaskType; label: string }[] = [
  { value: 't2i', label: '文生图' },
  { value: 'i2i', label: '图生图' },
  { value: 't2v', label: '文生视频' },
  { value: 'i2v', label: '图生视频' },
  { value: 'v2v', label: '视频转绘' },
];

const RATIOS = [
  { label: '1:1', w: 1024, h: 1024 },
  { label: '4:3', w: 1152, h: 864 },
  { label: '3:4', w: 864, h: 1152 },
  { label: '16:9', w: 1280, h: 720 },
  { label: '9:16', w: 720, h: 1280 },
];

export function GenerateNode({ id, data, selected }: NodeProps<GenerateFlowNode>) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const isVideo = data.taskType === 't2v' || data.taskType === 'i2v' || data.taskType === 'v2v';
  const kind = isVideo ? 'video' : 'image';
  const { data: configs } = useModelConfigs(kind);
  const enabledConfigs = (configs ?? []).filter((c) => c.enabled);

  // 模型与任务类型不匹配（或未选）时，自动落到该类型下的第一个可用模型
  useEffect(() => {
    if (!configs) return;
    const valid = enabledConfigs.some((c) => c.id === data.modelConfigId);
    const fallback = enabledConfigs[0]?.id ?? null;
    if (!valid && data.modelConfigId !== fallback) {
      updateNodeData(id, { modelConfigId: fallback });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configs, data.taskType, data.modelConfigId]);

  const setParams = (patch: Partial<typeof data.params>) =>
    updateNodeData(id, { params: { ...data.params, ...patch } });

  const cancel = async () => {
    if (data.taskId == null) return;
    try {
      await api.post(`/api/tasks/${data.taskId}/cancel`);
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
      <div className="flex items-center justify-between px-3 pt-2">
        <span className="meta-mono text-fg-muted">生成</span>
        <Sparkles size={12} className={data.status === 'running' ? 'text-tungsten-400' : 'text-fg-muted'} />
      </div>

      <div className="flex flex-col gap-2 p-3 pt-2">
        <Select
          className="nodrag"
          value={data.taskType}
          options={TASK_TYPES}
          onChange={(e) => updateNodeData(id, { taskType: e.target.value as GenerateTaskType })}
        />
        <Select
          className="nodrag"
          value={data.modelConfigId ?? ''}
          placeholder={enabledConfigs.length ? '选择模型' : '暂无可用模型'}
          options={enabledConfigs.map((c) => ({ value: c.id, label: c.name }))}
          onChange={(e) => updateNodeData(id, { modelConfigId: Number(e.target.value) || null })}
        />

        {/* 比例 */}
        <div className="flex items-center gap-1">
          <span className="meta-mono w-7 shrink-0 text-fg-muted">比例</span>
          <div className="flex flex-1 gap-1">
            {RATIOS.map((r) => {
              const active = data.params.width === r.w && data.params.height === r.h;
              return (
                <button
                  key={r.label}
                  className={cn(
                    'nodrag meta-mono flex-1 cursor-pointer rounded-[5px] border py-1 text-center transition-colors',
                    active
                      ? 'border-tungsten-500/50 bg-tungsten-500/12 text-tungsten-400'
                      : 'border-line text-fg-muted hover:border-line-strong hover:text-fg-secondary',
                  )}
                  onClick={() => setParams({ width: r.w, height: r.h })}
                >
                  {r.label}
                </button>
              );
            })}
          </div>
        </div>

        {isVideo ? (
          <div className="flex items-center gap-2">
            <span className="meta-mono w-7 shrink-0 text-fg-muted">时长</span>
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={data.params.duration}
              onChange={(e) => setParams({ duration: Number(e.target.value) })}
              className="nodrag h-1 flex-1 cursor-pointer accent-tungsten-500"
            />
            <span className="meta-mono w-6 text-right text-fg-secondary">{data.params.duration}s</span>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <span className="meta-mono w-7 shrink-0 text-fg-muted">数量</span>
            <div className="flex flex-1 gap-1">
              {[1, 2, 3, 4].map((n) => (
                <button
                  key={n}
                  className={cn(
                    'nodrag meta-mono flex-1 cursor-pointer rounded-[5px] border py-1 text-center transition-colors',
                    data.params.count === n
                      ? 'border-tungsten-500/50 bg-tungsten-500/12 text-tungsten-400'
                      : 'border-line text-fg-muted hover:border-line-strong hover:text-fg-secondary',
                  )}
                  onClick={() => setParams({ count: n })}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 运行区 */}
        {data.status === 'running' ? (
          <div className="flex items-center gap-2 pt-0.5">
            <ProgressRing progress={data.progress ?? 0} size={22} />
            <span className="meta-mono flex-1 text-fg-secondary">{Math.round(data.progress ?? 0)}%</span>
            <Button variant="ghost" size="sm" className="nodrag" onClick={() => void cancel()}>
              <X size={12} /> 取消
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 pt-0.5">
            <Button
              variant="primary"
              size="sm"
              className="nodrag flex-1"
              onClick={() => void runGenerateNode(id)}
            >
              <Sparkles size={12} /> 生成
            </Button>
            {data.status === 'succeeded' && <span className="meta-mono text-ok">已完成</span>}
          </div>
        )}
        {data.status === 'failed' && data.error && (
          <div className="break-all text-[11px] leading-relaxed text-danger">{data.error}</div>
        )}
      </div>

      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
