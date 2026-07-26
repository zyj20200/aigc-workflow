import { NavLink } from 'react-router-dom';
import { Wand2, Workflow, Clapperboard, FolderOpen, Settings, Sun, Moon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTasksStore } from '@/stores/tasks';
import { useThemeStore } from '@/stores/theme';

const items = [
  { to: '/generate', icon: Wand2, label: '生成' },
  { to: '/canvas', icon: Workflow, label: '画布' },
  { to: '/video', icon: Clapperboard, label: '视频' },
  { to: '/assets', icon: FolderOpen, label: '资产' },
  { to: '/settings', icon: Settings, label: '模型' },
];

function ThemeToggle() {
  const theme = useThemeStore((s) => s.theme);
  const toggle = useThemeStore((s) => s.toggle);
  return (
    <button
      onClick={toggle}
      title={theme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
      className="mb-2 flex h-8 w-8 items-center justify-center rounded-[8px] text-fg-muted transition-colors hover:bg-ink-850 hover:text-fg-secondary"
    >
      {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}

/** 左侧导航栏，底部是"任务指示灯"：有任务运行时如钨丝灯呼吸 */
export function Sidebar() {
  const active = useTasksStore((s) =>
    Object.values(s.tasks).filter((t) => t.status === 'queued' || t.status === 'running').length,
  );

  return (
    <nav className="flex w-16 shrink-0 flex-col items-center border-r border-line bg-ink-900 py-3">
      <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-[10px] bg-tungsten-500/15 text-tungsten-400">
        <Clapperboard size={18} />
      </div>
      <div className="flex flex-1 flex-col gap-1">
        {items.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                'flex w-14 flex-col items-center gap-1 rounded-[8px] py-2 text-[11px] transition-colors',
                isActive
                  ? 'bg-ink-800 text-tungsten-400'
                  : 'text-fg-muted hover:bg-ink-850 hover:text-fg-secondary',
              )
            }
          >
            <Icon size={18} />
            {label}
          </NavLink>
        ))}
      </div>
      <ThemeToggle />
      <div
        className="flex flex-col items-center gap-1.5 pb-1"
        title={active > 0 ? `${active} 个任务进行中` : '空闲'}
      >
        <span
          className={cn(
            'block h-2.5 w-2.5 rounded-full transition-colors',
            active > 0 ? 'bg-tungsten-500 lamp-active' : 'bg-ink-700',
          )}
        />
        <span className="meta-mono text-fg-muted">{active > 0 ? active : ''}</span>
      </div>
    </nav>
  );
}
