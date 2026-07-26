import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Props {
  value: string;
  options: string[];
  placeholder?: string;
  onChange: (v: string) => void;
  /** 失焦或选择后触发（用于落库） */
  onCommit?: (v: string) => void;
  onFocus?: () => void;
  className?: string;
}

/** 可输入 + 可下拉选择的组合框（自绘面板，与设计系统一致） */
export function ComboBox({ value, options, placeholder, onChange, onCommit, onFocus, className }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDocDown);
    return () => document.removeEventListener('pointerdown', onDocDown);
  }, [open]);

  useEffect(() => {
    if (open && active >= 0) {
      listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
    }
  }, [active, open]);

  const pick = (v: string) => {
    onChange(v);
    onCommit?.(v);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && open && active >= 0) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          if (!open) setOpen(true);
        }}
        onFocus={() => {
          onFocus?.();
          setOpen(true);
          setActive(-1);
        }}
        onBlur={() => onCommit?.(value)}
        onKeyDown={onKeyDown}
        className="h-8.5 w-full rounded-control border border-line-strong bg-ink-900 pl-3 pr-8 text-sm text-fg placeholder:text-fg-muted transition-colors focus:border-tungsten-500/60 focus-visible:outline-none"
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="展开选项"
        className="absolute right-0 top-0 flex h-full w-8 cursor-pointer items-center justify-center text-fg-muted transition-colors hover:text-fg-secondary"
        onPointerDown={(e) => {
          e.preventDefault();
          setOpen((o) => !o);
        }}
      >
        <ChevronDown size={14} className={cn('transition-transform', open && 'rotate-180')} />
      </button>

      {open && options.length > 0 && (
        <div
          ref={listRef}
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-[10px] border border-line-strong bg-ink-900 py-1 shadow-xl"
        >
          {options.map((opt, i) => {
            const selected = opt === value;
            return (
              <button
                key={opt}
                type="button"
                className={cn(
                  'flex w-full items-center justify-between px-3 py-1.5 text-left text-sm transition-colors',
                  i === active ? 'bg-ink-800 text-fg' : 'text-fg-secondary hover:bg-ink-850 hover:text-fg',
                  selected && 'text-tungsten-400',
                )}
                onMouseEnter={() => setActive(i)}
                onPointerDown={(e) => {
                  // 抢在 input blur 之前完成选择
                  e.preventDefault();
                  pick(opt);
                }}
              >
                {opt}
                {selected && <Check size={13} className="text-tungsten-400" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
