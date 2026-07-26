import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('animate-spin text-fg-muted', className)} size={18} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      {icon && <div className="mb-1 text-fg-muted">{icon}</div>}
      <div className="text-sm font-medium text-fg-secondary">{title}</div>
      {description && <div className="max-w-sm text-xs leading-relaxed text-fg-muted">{description}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Badge({
  children,
  tone = 'default',
  className,
}: {
  children: ReactNode;
  tone?: 'default' | 'accent' | 'ok' | 'danger';
  className?: string;
}) {
  const tones = {
    default: 'bg-ink-800 text-fg-secondary border-line-strong',
    accent: 'bg-tungsten-500/12 text-tungsten-400 border-tungsten-500/25',
    ok: 'bg-ok/10 text-ok border-ok/25',
    danger: 'bg-danger/10 text-danger border-danger/25',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-4',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** 场记板风格进度环 */
export function ProgressRing({ progress, size = 36 }: { progress: number; size?: number }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-ink-700)" strokeWidth={3} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--color-tungsten-500)"
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0.02, progress / 100))}
        className="transition-[stroke-dashoffset] duration-500"
      />
    </svg>
  );
}
