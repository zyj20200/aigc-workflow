import type { DeclarativeAdapter, MediaOutput, SubmitResult } from '../types.js';

const DEFAULT_BASE = 'https://generativelanguage.googleapis.com';

/** baseUrl 为空用官方域名；已包含 /v1beta 则保留，否则补上 */
function resolveBase(baseUrl: string): string {
  const base = (baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
  return base.includes('/v1beta') ? base : `${base}/v1beta`;
}

/**
 * Gemini 图像生成（generateContent，同步返回 inlineData）。
 * 支持 t2i 与 i2i（参考图以 inline_data 形式随 prompt 一起提交）。
 */
export const geminiImageAdapter: DeclarativeAdapter = {
  protocol: 'gemini-image',
  kind: 'image',
  async buildSubmit(input, ctx) {
    let text = input.prompt ?? '';
    if (input.negativePrompt) text += `\n避免: ${input.negativePrompt}`;
    const parts: unknown[] = [{ text }];
    for (const id of input.refAssetIds ?? []) {
      const { base64, mime } = await ctx.loadAssetAsBase64(id);
      parts.push({ inline_data: { mime_type: mime, data: base64 } });
    }
    return {
      url: `${resolveBase(ctx.model.baseUrl)}/models/${ctx.model.model}:generateContent`,
      method: 'POST' as const,
      timeoutMs: Number(ctx.model.params.timeoutMs) || 600_000,
      headers: { 'x-goog-api-key': ctx.model.apiKey },
      body: {
        contents: [{ parts }],
        // 注：responseModalities 字段名依据 Gemini 图像生成 API 文档
        generationConfig: { responseModalities: ['IMAGE'] },
      },
    };
  },
  parseSubmit(json): SubmitResult {
    const parts = (json as any)?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) {
      throw new Error('响应中缺少 candidates[0].content.parts');
    }
    const outputs: MediaOutput[] = [];
    for (const p of parts) {
      // 官方返回 camelCase inlineData，部分代理/网关返回 snake_case inline_data，两者都兼容
      const inline = p?.inlineData ?? p?.inline_data;
      if (typeof inline?.data === 'string') {
        outputs.push({
          kind: 'image',
          data: { base64: inline.data, mime: inline.mimeType ?? inline.mime_type ?? 'image/png' },
        });
      }
    }
    if (outputs.length === 0) throw new Error('响应中没有图像数据');
    return { outputs };
  },
};
