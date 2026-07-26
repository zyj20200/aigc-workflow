import { useEffect, useRef, type RefObject } from 'react';
import { Film, Image as ImageIcon, Type } from 'lucide-react';
import type { AppNodeType } from '@/canvas/store';

const ITEMS: { type: AppNodeType; icon: typeof Type; label: string; desc: string }[] = [
  { type: 'text', icon: Type, label: '文本', desc: '提示词输入' },
  { type: 'image', icon: ImageIcon, label: '图片', desc: '从资产库选择' },
  { type: 'video', icon: Film, label: '视频', desc: '从资产库选择' },
];

interface Props {
  /** 相对画布容器的位置 */
  x: number;
  y: number;
  onPick: (type: AppNodeType) => void;
  onClose: () => void;
}

/** 点击菜单外部 / 按 Escape 时关闭 */
function useDismiss(ref: RefObject<HTMLDivElement | null>, onClose: () => void) {
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, onClose]);
}

/** 双击空白处弹出的快捷添加菜单 */
export function QuickAddMenu({ x, y, onPick, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);

  return (
    <div
      ref={ref}
      className="absolute z-20 w-44 rounded-card border border-line-strong bg-ink-900 p-1 shadow-2xl shadow-black/50"
      style={{ left: x, top: y }}
    >
      <div className="meta-mono px-2 pb-1 pt-1.5 text-fg-muted">添加节点</div>
      {ITEMS.map(({ type, icon: Icon, label, desc }) => (
        <button
          key={type}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left transition-colors hover:bg-ink-800"
          onClick={() => onPick(type)}
        >
          <Icon size={14} className="shrink-0 text-fg-muted" />
          <span className="flex-1 text-xs text-fg">{label}</span>
          <span className="text-[10px] text-fg-muted">{desc}</span>
        </button>
      ))}
    </div>
  );
}

/** 拖出连线落在空白处的菜单：新建节点并自动与来源节点连线 */
export function ConnectMenu({ x, y, onPick, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);

  return (
    <div
      ref={ref}
      className="absolute z-20 w-44 rounded-card border border-line-strong bg-ink-900 p-1 shadow-2xl shadow-black/50"
      style={{ left: x, top: y }}
    >
      <div className="meta-mono px-2 pb-1 pt-1.5 text-fg-muted">引用该节点生成</div>
      {ITEMS.map(({ type, icon: Icon, label }) => (
        <button
          key={type}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left transition-colors hover:bg-ink-800"
          onClick={() => onPick(type)}
        >
          <Icon size={14} className="shrink-0 text-fg-muted" />
          <span className="flex-1 text-xs text-fg">{label}</span>
        </button>
      ))}
    </div>
  );
}
