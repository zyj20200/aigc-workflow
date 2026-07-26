import { useReactFlow } from '@xyflow/react';
import { pushHistory, useCanvasStore } from '@/canvas/store';

interface HeightControl {
  /** 拖动开始时的当前高度 */
  start: () => number;
  /** 拖动过程中应用新高度 */
  apply: (h: number) => void;
  min?: number;
  max?: number;
}

/**
 * 节点右下角的调整手柄（选中时可见）。
 * 默认只调宽度（高度随内容自适应）；传入 height 控制器后可同时上下左右拖拽调整。
 */
export function WidthResizeHandle({
  id,
  min = 130,
  max = 900,
  height,
}: {
  id: string;
  min?: number;
  max?: number;
  height?: HeightControl;
}) {
  const { getZoom } = useReactFlow();
  const setNodeWidth = useCanvasStore((s) => s.setNodeWidth);

  const onPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    pushHistory();
    const startX = e.clientX;
    const startY = e.clientY;
    const nodeEl = (e.currentTarget as HTMLElement).closest('.react-flow__node') as HTMLElement | null;
    const startW = nodeEl?.offsetWidth ?? 200;
    const startH = height?.start() ?? 0;
    const zoom = getZoom() || 1;
    const onMove = (ev: PointerEvent) => {
      const w = Math.round(Math.min(max, Math.max(min, startW + (ev.clientX - startX) / zoom)));
      setNodeWidth(id, w);
      if (height) {
        const h = Math.round(
          Math.min(height.max ?? 1200, Math.max(height.min ?? 48, startH + (ev.clientY - startY) / zoom)),
        );
        height.apply(h);
      }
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
      title={height ? '拖拽调整大小' : '拖拽调整宽度'}
      className="nodrag absolute -bottom-1.5 -right-1.5 z-10 h-3.5 w-3.5 cursor-se-resize rounded-[4px] border-2 border-tungsten-500 bg-ink-900"
    />
  );
}
