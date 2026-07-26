import { useMemo, useState } from 'react';
import { NodeToolbar, Position } from '@xyflow/react';
import { toast } from 'sonner';
import { Languages, Loader2, ScanSearch, Sparkles, Wand2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useModelConfigs } from '@/lib/queries';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Input';
import { useCanvasStore, type MediaNodeData, type TextNodeData } from '@/canvas/store';

/**
 * 文本生成参数面板（libtv 式）：悬浮在选中的文本节点下方。
 * 生成/润色/翻译/反推的结果统一写回本节点的 text。
 */
export function TextGenPanel({ id, data }: { id: string; data: TextNodeData }) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const edges = useCanvasStore((s) => s.edges);
  const nodes = useCanvasStore((s) => s.nodes);
  const dragging = useCanvasStore((s) => s.dragging);
  const [busy, setBusy] = useState<string | null>(null);

  /* 上游连入情况：有文本 → 可润色/翻译/按指令处理；有图片 → 可反推提示词 */
  const upstream = useMemo(() => {
    const sources = edges
      .filter((e) => e.target === id)
      .map((e) => nodes.find((n) => n.id === e.source))
      .filter((n): n is NonNullable<typeof n> => n != null);
    const texts = sources
      .filter((n) => n.type === 'text')
      .map((n) => (n.data as TextNodeData).text.trim())
      .filter(Boolean);
    const imageNode = sources.find(
      (n) => n.type === 'image' && (n.data as MediaNodeData).assetId != null,
    );
    return {
      text: texts.join('\n\n'),
      imageId: imageNode ? ((imageNode.data as MediaNodeData).assetId as number) : null,
    };
  }, [edges, nodes, id]);

  const { data: models } = useModelConfigs('text');
  const enabledModels = (models ?? []).filter((m) => m.enabled);
  const instruction = (data.genInstruction ?? '').trim();
  const modelConfigId = data.genModelId ?? undefined;

  const runOp = async (key: string, fn: () => Promise<{ text: string }>) => {
    setBusy(key);
    try {
      const res = await fn();
      updateNodeData(id, { text: res.text });
    } catch (err: any) {
      toast.error(err?.message || '处理失败');
    } finally {
      setBusy(null);
    }
  };

  const runGenerate = () => {
    if (!instruction) {
      toast.error('先输入指令');
      return;
    }
    void runOp('generate', () =>
      api.post<{ text: string }>('/api/llm/expand', {
        text: instruction,
        mode: 'expand',
        modelConfigId,
      }),
    );
  };

  const runExpand = (mode: 'expand' | 'translate') =>
    void runOp(mode, () =>
      api.post<{ text: string }>('/api/llm/expand', { text: upstream.text, mode, modelConfigId }),
    );

  const runCustom = () =>
    void runOp('custom', () =>
      api.post<{ text: string }>('/api/llm/expand', {
        text: upstream.text,
        mode: 'custom',
        instruction,
        modelConfigId,
      }),
    );

  const runDescribe = () =>
    void runOp('describe', () =>
      api.post<{ text: string }>('/api/llm/describe', { assetId: upstream.imageId, modelConfigId }),
    );

  const icon = (key: string, fallback: React.ReactNode) =>
    busy === key ? <Loader2 size={12} className="animate-spin" /> : fallback;

  return (
    <NodeToolbar
      position={Position.Bottom}
      offset={12}
      isVisible={dragging ? false : undefined}
      className="w-[340px] space-y-2 rounded-[12px] border border-line-strong bg-ink-900/95 p-3 shadow-xl backdrop-blur"
    >
      <div className="flex items-center justify-between">
        <span className="meta-mono text-fg-muted">文本生成</span>
        <span className="meta-mono text-fg-muted">结果写入本节点</span>
      </div>
      <Textarea
        rows={2}
        value={data.genInstruction ?? ''}
        placeholder="想写什么？例：写一段赛博朋克城市的画面描述"
        className="nodrag min-h-[48px] px-2.5 py-2 text-xs"
        onChange={(e) => updateNodeData(id, { genInstruction: e.target.value })}
      />
      <Select
        value={data.genModelId ?? ''}
        options={[
          { value: '', label: '默认文本模型' },
          ...enabledModels.map((m) => ({ value: m.id, label: m.name })),
        ]}
        className="nodrag"
        onChange={(e) => updateNodeData(id, { genModelId: Number(e.target.value) || null })}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="primary"
          size="sm"
          className="nodrag"
          disabled={busy != null}
          onClick={runGenerate}
        >
          {icon('generate', <Sparkles size={12} />)} 生成内容
        </Button>
        {upstream.text && (
          <>
            <Button
              variant="secondary"
              size="sm"
              className="nodrag"
              disabled={busy != null}
              title="扩写润色上游文本"
              onClick={() => runExpand('expand')}
            >
              {icon('expand', <Sparkles size={12} />)} AI 润色
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="nodrag"
              disabled={busy != null}
              title="将上游文本翻译成英文提示词"
              onClick={() => runExpand('translate')}
            >
              {icon('translate', <Languages size={12} />)} 译为英文
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="nodrag"
              disabled={busy != null || !instruction}
              title={instruction ? '按上方指令处理上游文本' : '先在上方输入指令，例如：改写成悬疑风格'}
              onClick={runCustom}
            >
              {icon('custom', <Wand2 size={12} />)} 执行指令
            </Button>
          </>
        )}
        {upstream.imageId != null && (
          <Button
            variant="secondary"
            size="sm"
            className="nodrag"
            disabled={busy != null}
            title="用多模态模型识别上游图片，反推生成提示词"
            onClick={runDescribe}
          >
            {icon('describe', <ScanSearch size={12} />)} 反推提示词
          </Button>
        )}
      </div>
    </NodeToolbar>
  );
}
