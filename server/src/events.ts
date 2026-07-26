import { EventEmitter } from 'node:events';
import type { TaskDTO } from '@aigc/shared';

/** 进程内事件总线：queue 广播任务状态，SSE 路由与流水线编排订阅 */
export const bus = new EventEmitter();
bus.setMaxListeners(100);

export function broadcastTask(task: TaskDTO) {
  bus.emit('task.updated', task);
}

export function onTaskUpdated(cb: (task: TaskDTO) => void): () => void {
  bus.on('task.updated', cb);
  return () => bus.off('task.updated', cb);
}
