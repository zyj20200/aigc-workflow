import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { SettingsDTO } from '@aigc/shared';
import { db, schema } from '../db/index.js';

const DEFAULT_SETTINGS: SettingsDTO = {
  defaultTextModelId: null,
  defaultImageModelId: null,
  defaultVideoModelId: null,
  maxGlobalConcurrency: 4,
};

const patchSchema = z.object({
  defaultTextModelId: z.number().int().nullable().optional(),
  defaultImageModelId: z.number().int().nullable().optional(),
  defaultVideoModelId: z.number().int().nullable().optional(),
  maxGlobalConcurrency: z.number().int().min(1).max(16).optional(),
});

function readStored(): Record<string, unknown> {
  const row = db().select().from(schema.settings).where(eq(schema.settings.key, 'app')).get();
  const v = row?.value;
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

export async function settingsRoutes(app: FastifyInstance) {
  app.get('/api/settings', async () => ({ ...DEFAULT_SETTINGS, ...readStored() }));

  app.patch('/api/settings', async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? '参数错误' });
    }
    const merged = { ...DEFAULT_SETTINGS, ...readStored(), ...parsed.data };
    db()
      .insert(schema.settings)
      .values({ key: 'app', value: merged })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value: merged } })
      .run();
    return merged;
  });
}
