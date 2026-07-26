import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg' | 'icon';

const variants: Record<Variant, string> = {
  primary:
    'bg-tungsten-500 text-ink-950 font-medium hover:bg-tungsten-400 active:bg-tungsten-600 disabled:bg-ink-700 disabled:text-fg-muted',
  secondary:
    'bg-ink-800 text-fg border border-line-strong hover:bg-ink-700 disabled:opacity-50',
  ghost: 'text-fg-secondary hover:bg-ink-800 hover:text-fg disabled:opacity-50',
  danger: 'bg-danger/12 text-danger border border-danger/25 hover:bg-danger/20 disabled:opacity-50',
};

const sizes: Record<Size, string> = {
  sm: 'h-7 px-2.5 text-xs rounded-[6px] gap-1',
  md: 'h-8.5 px-3.5 text-sm rounded-control gap-1.5',
  lg: 'h-10 px-5 text-sm rounded-control gap-2',
  icon: 'h-8 w-8 rounded-[6px] justify-center',
};

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  { variant = 'secondary', size = 'md', loading, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap transition-colors cursor-pointer disabled:cursor-not-allowed select-none',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading && <Loader2 size={14} className="animate-spin" />}
      {children}
    </button>
  );
});
