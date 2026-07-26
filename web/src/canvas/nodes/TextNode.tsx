import { useEffect, useRef, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Type } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Textarea } from '@/components/ui/Input';
import { useCanvasStore, type TextFlowNode } from '@/canvas/store';
import { WidthResizeHandle } from '@/canvas/WidthResizeHandle';
import { TextGenPanel } from '@/canvas/TextGenPanel';

export function TextNode({ id, data, selected }: NodeProps<TextFlowNode>) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);

  /* 本地文本状态：输入框的值同步更新，避免绕 store→ReactFlow 一圈导致光标跳到末尾；
     聚焦期间以本地为准，外部变更（撤销/AI 操作写回）在未聚焦时同步进来 */
  const [localText, setLocalText] = useState(data.text);
  const focusedRef = useRef(false);
  const resizeStartH = useRef(0);
  useEffect(() => {
    if (!focusedRef.current) setLocalText(data.text);
  }, [data.text]);

  return (
    <div
      className={cn(
        'relative w-full rounded-card border bg-ink-900 shadow-lg shadow-black/30 transition-colors',
        selected ? 'border-tungsten-500/60' : 'border-line-strong',
      )}
    >
      {selected && <WidthResizeHandle id={id} />}
      <TextGenPanel id={id} data={data} />
      <div className="flex items-center justify-between px-3 pt-2">
        <span className="meta-mono text-fg-muted">文本</span>
        <Type size={12} className="text-fg-muted" />
      </div>
      <div className="p-2">
        <Textarea
          rows={2}
          value={localText}
          placeholder="输入提示词…"
          className="nodrag min-h-[48px] !resize-y overflow-y-auto px-2.5 text-xs"
          style={data.textH ? { height: data.textH } : undefined}
          onFocus={() => {
            focusedRef.current = true;
          }}
          onBlur={() => {
            focusedRef.current = false;
          }}
          onChange={(e) => {
            setLocalText(e.target.value);
            updateNodeData(id, { text: e.target.value });
            // 未手动拉伸时随内容自动增高；手动拉伸后尊重用户设定的高度
            if (!data.textH) {
              const el = e.currentTarget;
              el.style.height = 'auto';
              el.style.height = `${el.scrollHeight}px`;
            }
          }}
          onPointerDown={(e) => {
            resizeStartH.current = (e.currentTarget as HTMLTextAreaElement).offsetHeight;
          }}
          onPointerUp={(e) => {
            // 仅当本次按下-抬起期间高度真的变了（= 用户拖了 resize 手柄）才持久化
            const h = Math.round((e.currentTarget as HTMLTextAreaElement).offsetHeight);
            if (Math.abs(h - resizeStartH.current) > 3 && h >= 48) {
              updateNodeData(id, { textH: h });
            }
          }}
        />
      </div>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
