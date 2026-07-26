import { describe, it, expect } from 'vitest';
import { buildServer } from '../src/index.js';

describe('server skeleton', () => {
  it('responds to health check', async () => {
    const app = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    await app.close();
  });
});
