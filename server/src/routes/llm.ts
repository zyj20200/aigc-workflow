import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { chatOnce } from '../llm.js';

const expandSchema = z.object({
  text: z.string().max(8000),
  mode: z.enum(['expand', 'translate']),
  modelConfigId: z.number().int().positive().optional(),
});

const SYSTEM_PROMPTS: Record<'expand' | 'translate', string> = {
  expand:
    '你是一位资深的 AI 图像/视频生成提示词工程师。请将用户给出的简短想法扩写成一段细节丰富、画面感强的中文生成提示词，' +
    '需涵盖主体细节、场景环境、光影氛围、构图视角与艺术风格，长度约 100-200 字。' +
    '直接输出提示词本身，不要任何解释、前缀或引号。',
  translate:
    '你是一位专业的 AI 生成提示词翻译。请将用户给出的中文提示词翻译成地道、适合图像/视频生成模型的英文提示词。' +
    '只输出翻译结果，不要任何解释或附加内容。',
};

export async function llmRoutes(app: FastifyInstance) {
  app.post('/api/llm/expand', async (req, reply) => {
    const parsed = expandSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '参数错误：需要 text 与 mode(expand|translate)' });
    }
    const { text, mode, modelConfigId } = parsed.data;
    if (!text.trim()) {
      return reply.code(400).send({ error: '文本不能为空' });
    }
    try {
      const out = await chatOnce(modelConfigId, SYSTEM_PROMPTS[mode], text);
      return { text: out };
    } catch (err: any) {
      return reply.code(500).send({ error: String(err?.message ?? err) });
    }
  });
}
