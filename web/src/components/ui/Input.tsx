import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const base =
  'w-full bg-ink-900 border border-line-strong rounded-control px-3 text-sm text-fg placeholder:text-fg-muted focus:border-tungsten-500/60 focus-visible:outline-none transition-colors disabled:opacity-50';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) {
    return <input ref={ref} className={cn(base, 'h-8.5', className)} {...rest} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={cn(base, 'py-2 resize-none leading-relaxed', className)} {...rest} />;
  },
);

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-xs font-medium text-fg-secondary">{label}</span>
        {hint && <span className="text-[11px] text-fg-muted">{hint}</span>}
      </div>
      {children}
    </label>
  );
}
