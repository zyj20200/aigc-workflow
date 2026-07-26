import { useMemo } from 'react';
import { Wand2 } from 'lucide-react';
import type { AssetDTO, TaskDTO } from '@aigc/shared';
import { useTasks } from '@/lib/queries';
import { useTasksStore } from '@/stores/tasks';
import { EmptyState, Spinner } from '@/components/ui/misc';
import { TaskCard } from './TaskCard';

interface Props {
  onRerun: (task: TaskDTO) => void;
  onUseAsRef: (asset: AssetDTO, mode: 'i2i' | 'i2v') => void;
}

/** 结果流：历史任务 + SSE 实时任务合并（实时数据优先），最新在前 */
export function ResultFeed({ onRerun, onUseAsRef }: Props) {
  const { data, isLoading } = useTasks({ origin: 'workbench', limit: 50 });
  const live = useTasksStore((s) => s.tasks);

  const tasks = useMemo(() => {
    const isTerminal = (s: TaskDTO['status']) =>
      s === 'succeeded' || s === 'failed' || s === 'canceled';
    const map = new Map<number, TaskDTO>();
    for (const t of data ?? []) map.set(t.id, t);
    for (const t of Object.values(live)) {
      if (t.origin !== 'workbench') continue;
      const row = map.get(t.id);
      // 不让过期的非终态实时条目覆盖查询返回的终态行
      if (!row || isTerminal(t.status) || !isTerminal(row.status)) map.set(t.id, t);
    }
    return [...map.values()].sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
  }, [data, live]);

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (!tasks.length) {
    return (
      <EmptyState
        icon={<Wand2 size={28} />}
        title="还没有生成任务"
        description="在左侧选择模式、输入提示词，点击「开始生成」，结果会实时出现在这里。"
      />
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      {tasks.map((t) => (
        <TaskCard key={t.id} task={t} onRerun={onRerun} onUseAsRef={onUseAsRef} />
      ))}
    </div>
  );
}
