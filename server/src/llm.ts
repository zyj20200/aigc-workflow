import { eq } from 'drizzle-orm';
import { db, schema } from './db/index.js';
import { resolveModelConfig } from './queue.js';
import { chatCompletion } from './providers/adapters/openai-chat.js';
import { TerminalError } from './providers/types.js';

/**
 * 单轮 LLM 调用。modelConfigId 缺省时使用 settings('app').defaultTextModelId。
 */
export async function chatOnce(
  modelConfigId: number | undefined,
  system: string,
  user: string,
): Promise<string> {
  let id = modelConfigId;
  if (id == null) {
    const row = db().select().from(schema.settings).where(eq(schema.settings.key, 'app')).get();
    const def = Number((row?.value as any)?.defaultTextModelId);
    if (!Number.isFinite(def) || def <= 0) {
      throw new TerminalError('未配置默认文本模型');
    }
    id = def;
  }
  const model = resolveModelConfig(id);
  return chatCompletion(
    model,
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    AbortSignal.timeout(120_000),
  );
}
