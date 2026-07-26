import { useEffect, useMemo, useRef, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Languages, Loader2, ScanSearch, Sparkles, Type, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Textarea } from '@/components/ui/Input';
import {
  useCanvasStore,
  type MediaNodeData,
  type TextFlowNode,
  type TextNodeData,
} from '@/canvas/store';
import { WidthResizeHandle } from '@/canvas/WidthResizeHandle';

/** 就地操作按钮：小尺寸 ghost，适配 200px 节点宽度 */
function OpButton({
  icon,
  label,
  onClick,
  busy,
  disabled,
  title,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      className={cn(
        'nodrag flex h-6 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[11px] transition-colors',
        'text-fg-secondary hover:bg-ink-800 hover:text-fg',
        (busy || disabled) && 'cursor-default opacity-50 hover:bg-transparent hover:text-fg-secondary',
      )}
      disabled={busy || disabled}
      title={title ?? label}
      onClick={onClick}
    >
      {busy ? <Loader2 size={11} className="animate-spin" /> : icon}
      {label}
    </button>
  );
}

export function TextNode({ id, data, selected }: NodeProps<TextFlowNode>) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const edges = useCanvasStore((s) => s.edges);
  const nodes = useCanvasStore((s) => s.nodes);
  const [busy, setBusy] = useState<string | null>(null);

  /* 本地文本状态：输入框的值同步更新，避免绕 store→ReactFlow 一圈导致光标跳到末尾；
     聚焦期间以本地为准，外部变更（撤销/AI 操作写回）在未聚焦时同步进来 */
  const [localText, setLocalText] = useState(data.text);
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) setLocalText(data.text);
  }, [data.text]);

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

  const runExpand = (mode: 'expand' | 'translate') =>
    runOp(mode, () => api.post<{ text: string }>('/api/llm/expand', { text: upstream.text, mode }));

  const runCustom = () =>
    runOp('custom', () =>
      api.post<{ text: string }>('/api/llm/expand', {
        text: upstream.text,
        mode: 'custom',
        instruction: data.text.trim(),
      }),
    );

  const runDescribe = () =>
    runOp('describe', () =>
      api.post<{ text: string }>('/api/llm/describe', { assetId: upstream.imageId }),
    );

  const hasUpstream = Boolean(upstream.text) || upstream.imageId != null;

  return (
    <div
      className={cn(
        'relative w-full rounded-card border bg-ink-900 shadow-lg shadow-black/30 transition-colors',
        selected ? 'border-tungsten-500/60' : 'border-line-strong',
      )}
    >
      {selected && <WidthResizeHandle id={id} />}
      <div className="flex items-center justify-between px-3 pt-2">
        <span className="meta-mono text-fg-muted">文本</span>
        <Type size={12} className="text-fg-muted" />
      </div>
      <div className="p-2">
        <Textarea
          rows={2}
          value={localText}
          placeholder="输入提示词…"
          className="nodrag min-h-[48px] overflow-hidden px-2.5 text-xs"
          onFocus={() => {
            focusedRef.current = true;
          }}
          onBlur={() => {
            focusedRef.current = false;
          }}
          onChange={(e) => {
            setLocalText(e.target.value);
            updateNodeData(id, { text: e.target.value });
            const el = e.currentTarget;
            el.style.height = 'auto';
            el.style.height = `${el.scrollHeight}px`;
          }}
        />
      </div>
      {hasUpstream && (
        /* 就地操作面板：基于上游连入的文本/图片处理，结果写回本节点 */
        <div className="flex flex-wrap items-center gap-1 border-t border-line px-2 py-1.5">
          <span className="meta-mono text-fg-muted">基于上游内容生成</span>
          {upstream.text && (
            <>
              <OpButton
                icon={<Sparkles size={11} />}
                label="AI 润色"
                busy={busy === 'expand'}
                disabled={busy != null}
                onClick={() => void runExpand('expand')}
              />
              <OpButton
                icon={<Languages size={11} />}
                label="译为英文"
                busy={busy === 'translate'}
                disabled={busy != null}
                onClick={() => void runExpand('translate')}
              />
              <OpButton
                icon={<Wand2 size={11} />}
                label="执行指令"
                busy={busy === 'custom'}
                disabled={busy != null || !data.text.trim()}
                title={
                  data.text.trim()
                    ? '按本节点文本作为指令处理上游文本'
                    : '在上方输入指令，例如：改写成悬疑风格'
                }
                onClick={() => void runCustom()}
              />
            </>
          )}
          {upstream.imageId != null && (
            <OpButton
              icon={<ScanSearch size={11} />}
              label="反推提示词"
              busy={busy === 'describe'}
              disabled={busy != null}
              title="用多模态模型识别上游图片，反推生成提示词"
              onClick={() => void runDescribe()}
            />
          )}
        </div>
      )}
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
