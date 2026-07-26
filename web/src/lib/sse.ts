import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SseTaskEvent, TaskDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useTasksStore } from '@/stores/tasks';

/** 挂在 App 根：订阅任务事件，驱动 store 与查询失效 */
export function useSSE() {
  const upsert = useTasksStore((s) => s.upsert);
  const qc = useQueryClient();

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      es = new EventSource('/api/events');
      es.onopen = () => {
        // 断线期间可能漏掉终态事件，重连后重新拉取任务列表兜底
        qc.invalidateQueries({ queryKey: ['tasks'] });
      };
      es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data) as SseTaskEvent;
          if (data.type === 'task.updated') {
            upsert(data.task);
            if (data.task.status === 'succeeded') {
              qc.invalidateQueries({ queryKey: ['assets'] });
              qc.invalidateQueries({ queryKey: ['video-project'] });
            }
          }
        } catch {
          /* 心跳等非 JSON 行忽略 */
        }
      };
      es.onerror = () => {
        es?.close();
        // EventSource 自带重连，但服务重启后可能进入死循环失败态；手动指数兜底
        if (!closed) setTimeout(connect, 3000);
      };
    };
    connect();

    // 轮询兜底：SSE 事件可能在服务重启/断线窗口丢失，
    // 只要 store 里还有进行中的任务，就每 5s 对账一次真实状态
    const reconcile = setInterval(() => {
      const { tasks, bulkLoad } = useTasksStore.getState();
      const hasActive = Object.values(tasks).some(
        (t) => t.status === 'queued' || t.status === 'running',
      );
      if (!hasActive) return;
      void api
        .get<TaskDTO[]>('/api/tasks?limit=50')
        .then((rows) => {
          bulkLoad(rows);
          if (rows.some((r) => r.status === 'succeeded' && tasks[r.id]?.status !== 'succeeded')) {
            qc.invalidateQueries({ queryKey: ['assets'] });
            qc.invalidateQueries({ queryKey: ['video-project'] });
          }
        })
        .catch(() => {
          /* 服务暂不可达时静默，下轮再试 */
        });
    }, 5000);

    return () => {
      closed = true;
      clearInterval(reconcile);
      es?.close();
    };
  }, [upsert, qc]);
}
