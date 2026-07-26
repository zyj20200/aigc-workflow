import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SseTaskEvent } from '@aigc/shared';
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
    return () => {
      closed = true;
      es?.close();
    };
  }, [upsert, qc]);
}
