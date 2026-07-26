import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Type } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Textarea } from '@/components/ui/Input';
import { useCanvasStore, type TextFlowNode } from '@/canvas/store';

export function TextNode({ id, data, selected }: NodeProps<TextFlowNode>) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);

  return (
    <div
      className={cn(
        'w-[220px] rounded-card border bg-ink-900 shadow-lg shadow-black/30 transition-colors',
        selected ? 'border-tungsten-500/60' : 'border-line-strong',
      )}
    >
      <div className="flex items-center justify-between px-3 pt-2">
        <span className="meta-mono text-fg-muted">文本</span>
        <Type size={12} className="text-fg-muted" />
      </div>
      <div className="p-2">
        <Textarea
          rows={3}
          value={data.text}
          placeholder="输入提示词…"
          className="nodrag min-h-[64px] overflow-hidden px-2.5 text-xs"
          onChange={(e) => {
            updateNodeData(id, { text: e.target.value });
            const el = e.currentTarget;
            el.style.height = 'auto';
            el.style.height = `${el.scrollHeight}px`;
          }}
        />
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
