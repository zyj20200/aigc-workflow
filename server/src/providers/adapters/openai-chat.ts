import { fetchJson } from '../executor.js';
import { TerminalError, type CustomAdapter, type ResolvedModelConfig } from '../types.js';

/** 多模态内容片段（OpenAI 兼容视觉格式） */
export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

/** 规范化 baseUrl：去掉尾部斜杠；若已以 /chat/completions 结尾则原样使用 */
export function chatCompletionsUrl(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (base.endsWith('/chat/completions')) return base;
  return `${base}/chat/completions`;
}

/** OpenAI 兼容 chat completion 单次调用，返回首个 choice 的文本内容 */
export async function chatCompletion(
  model: ResolvedModelConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<string> {
  const json = await fetchJson(
    {
      url: chatCompletionsUrl(model.baseUrl),
      method: 'POST',
      headers: { authorization: `Bearer ${model.apiKey}` },
      body: { model: model.model, messages },
    },
    signal,
  );
  const content = (json as any)?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content) {
    throw new TerminalError(
      `文本模型未返回内容。原始响应: ${JSON.stringify(json).slice(0, 300)}`,
    );
  }
  return content;
}

/** 文本模型适配器：不参与媒体生成，仅提供连通性测试；实际调用走 chatCompletion */
export const openaiChatAdapter: CustomAdapter = {
  protocol: 'openai-chat',
  kind: 'text',
  custom: true,
  async execute() {
    throw new TerminalError('文本模型不用于媒体生成');
  },
  async test(ctx) {
    try {
      await chatCompletion(
        ctx.model,
        [{ role: 'user', content: 'ping' }],
        AbortSignal.timeout(30_000),
      );
      return { ok: true, message: '连接成功' };
    } catch (err: any) {
      return { ok: false, message: String(err?.message ?? err) };
    }
  },
};
