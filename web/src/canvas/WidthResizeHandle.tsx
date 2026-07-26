import { useReactFlow } from '@xyflow/react';
import { pushHistory, useCanvasStore } from '@/canvas/store';

/**
 * 节点右下角的调宽手柄（选中时可见）。
 * 只调宽度，高度随内容自适应，避免媒体内容被压扁。
 */
export function WidthResizeHandle({ id, min = 130, max = 900 }: { id: string; min?: number; max?: number }) {
  const { getZoom } = useReactFlow();
  const setNodeWidth = useCanvasStore((s) => s.setNodeWidth);

  const onPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    pushHistory();
    const startX = e.clientX;
    const nodeEl = (e.currentTarget as HTMLElement).closest('.react-flow__node') as HTMLElement | null;
    const startW = nodeEl?.offsetWidth ?? 200;
    const zoom = getZoom() || 1;
    const onMove = (ev: PointerEvent) => {
      const w = Math.round(Math.min(max, Math.max(min, startW + (ev.clientX - startX) / zoom)));
      setNodeWidth(id, w);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      onPointerDown={onPointerDown}
      title="拖拽调整宽度"
      className="nodrag absolute -bottom-1.5 -right-1.5 z-10 h-3.5 w-3.5 cursor-se-resize rounded-[4px] border-2 border-tungsten-500 bg-ink-900"
    />
  );
}
