import type { TaskType } from '@aigc/shared';
import { cn } from '@/lib/utils';

/** 工作台可用的生成模式（不含 assemble） */
export type WorkMode = Exclude<TaskType, 'assemble'>;

export const MODES: { value: WorkMode; label: string }[] = [
  { value: 't2i', label: '文生图' },
  { value: 'i2i', label: '图生图' },
  { value: 't2v', label: '文生视频' },
  { value: 'i2v', label: '图生视频' },
  { value: 'v2v', label: '视频转视频' },
];

interface Props {
  value: WorkMode;
  onChange: (mode: WorkMode) => void;
}

/** 五模式分段控件：驱动整个工作台的表单形态 */
export function ModeSwitcher({ value, onChange }: Props) {
  return (
    <div className="grid grid-cols-5 gap-0.5 rounded-control border border-line bg-ink-950 p-0.5">
      {MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          onClick={() => onChange(m.value)}
          className={cn(
            'cursor-pointer whitespace-nowrap rounded-[6px] px-0.5 py-1.5 text-[11px] transition-colors',
            value === m.value
              ? 'bg-ink-700 font-medium text-tungsten-400'
              : 'text-fg-muted hover:bg-ink-850 hover:text-fg-secondary',
          )}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}
