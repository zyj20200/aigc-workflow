import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import { db, schema } from './db/index.js';
import { resolveModelConfig } from './queue.js';
import { getAssetAbsPath } from './assets.js';
import { chatCompletion } from './providers/adapters/openai-chat.js';
import { TerminalError } from './providers/types.js';

function resolveTextModelId(modelConfigId: number | undefined): number {
  if (modelConfigId != null) return modelConfigId;
  const row = db().select().from(schema.settings).where(eq(schema.settings.key, 'app')).get();
  const def = Number((row?.value as any)?.defaultTextModelId);
  if (!Number.isFinite(def) || def <= 0) {
    throw new TerminalError('未配置默认文本模型');
  }
  return def;
}

/**
 * 单轮 LLM 调用。modelConfigId 缺省时使用 settings('app').defaultTextModelId。
 */
export async function chatOnce(
  modelConfigId: number | undefined,
  system: string,
  user: string,
): Promise<string> {
  const model = resolveModelConfig(resolveTextModelId(modelConfigId));
  return chatCompletion(
    model,
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    AbortSignal.timeout(120_000),
  );
}

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
};

/**
 * 图片反推提示词：把资产图片以 data URI 发给多模态模型（OpenAI 兼容视觉格式）。
 * 需要所选文本模型具备视觉能力（如 gpt-4o / gemini / qwen-vl / deepseek-vl 等）。
 */
export async function describeImage(
  modelConfigId: number | undefined,
  assetId: number,
): Promise<string> {
  const model = resolveModelConfig(resolveTextModelId(modelConfigId));
  const abs = getAssetAbsPath(assetId);
  const ext = abs.split('.').pop()!.toLowerCase();
  const mime = IMAGE_MIME[ext];
  if (!mime) throw new TerminalError('该资产不是支持的图片格式');
  const dataUri = `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;

  const system =
    '你是资深的 AI 图像生成提示词工程师。请观察用户发来的图片，反推出一段可以直接用于图像生成模型、尽量还原该图的中文提示词。' +
    '要求：涵盖主体与细节、艺术风格、构图视角、光线氛围、色彩基调；50-150 字；只输出提示词本身，不要解释、引号或前缀。';
  const text = await chatCompletion(
    model,
    [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          { type: 'text', text: '反推这张图片的生成提示词。' },
          { type: 'image_url', image_url: { url: dataUri } },
        ],
      },
    ],
    AbortSignal.timeout(120_000),
  );
  return text.trim().replace(/^["'「\s]+|["'」\s]+$/g, '');
}
