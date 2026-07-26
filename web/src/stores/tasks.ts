import { create } from 'zustand';
import type { TaskDTO } from '@aigc/shared';

interface TasksState {
  /** 实时任务表（SSE 驱动），key = task id */
  tasks: Record<number, TaskDTO>;
  upsert: (task: TaskDTO) => void;
  bulkLoad: (tasks: TaskDTO[]) => void;
  activeCount: () => number;
}

export const useTasksStore = create<TasksState>((set, get) => ({
  tasks: {},
  upsert: (task) => set((s) => ({ tasks: { ...s.tasks, [task.id]: task } })),
  bulkLoad: (tasks) =>
    set((s) => {
      const next = { ...s.tasks };
      for (const t of tasks) next[t.id] = t;
      return { tasks: next };
    }),
  activeCount: () =>
    Object.values(get().tasks).filter((t) => t.status === 'queued' || t.status === 'running').length,
}));
