import type { FastifyInstance } from 'fastify';
import type { TaskDTO } from '@aigc/shared';
import { onTaskUpdated } from '../events.js';

export async function eventsRoutes(app: FastifyInstance) {
  app.get('/api/events', (req, reply) => {
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'access-control-allow-origin': '*',
    });
    reply.raw.write(': connected\n\n');

    const off = onTaskUpdated((task: TaskDTO) => {
      reply.raw.write(`data: ${JSON.stringify({ type: 'task.updated', task })}\n\n`);
    });
    const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), 25_000);

    req.raw.on('close', () => {
      clearInterval(heartbeat);
      off();
    });
  });
}
