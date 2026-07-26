import {
  TerminalError,
  type DeclarativeAdapter,
  type MediaOutput,
  type SubmitResult,
} from '../types.js';

/** 去掉末尾斜杠，避免拼出 //images/generations */
function normalizeBase(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * OpenAI Images API（/images/generations）同步文生图。
 * 仅支持 t2i；/images/edits 需要 multipart，当前 executor 不支持，故 i2i 直接报错。
 */
export const openaiImageAdapter: DeclarativeAdapter = {
  protocol: 'openai-image',
  kind: 'image',
  buildSubmit(input, ctx) {
    if (input.refAssetIds?.length) {
      throw new TerminalError('该协议不支持图生图，请使用 gemini-image 或 comfyui-image 模型');
    }
    const size =
      input.width && input.height
        ? `${input.width}x${input.height}`
        : ((ctx.model.params.size as string | undefined) ?? '1024x1024');
    const body: Record<string, unknown> = {
      model: ctx.model.model,
      prompt: input.prompt ?? '',
      n: input.count ?? 1,
      size,
    };
    // 部分 gpt-image 系模型不接受 response_format 参数，可在模型 params 里关闭；
    // params.responseFormat='url' 可改为 URL 返回（二进制比 base64 小 1/3，多图可并行下载，
    // 对出口限速的聚合站明显更快）
    if (!ctx.model.params.noResponseFormat) {
      body.response_format = ctx.model.params.responseFormat === 'url' ? 'url' : 'b64_json';
    }
    return {
      url: `${normalizeBase(ctx.model.baseUrl)}/images/generations`,
      method: 'POST' as const,
      timeoutMs: Number(ctx.model.params.timeoutMs) || 600_000,
      headers: { authorization: `Bearer ${ctx.model.apiKey}` },
      body,
    };
  },
  parseSubmit(json): SubmitResult {
    const data = (json as any)?.data;
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error('响应中缺少 data 数组');
    }
    const outputs: MediaOutput[] = data.map((item: any) => {
      if (typeof item?.b64_json === 'string') {
        // API 不返回 mime，b64_json 默认为 PNG
        return { kind: 'image', data: { base64: item.b64_json, mime: 'image/png' } } as MediaOutput;
      }
      if (typeof item?.url === 'string') {
        return { kind: 'image', data: { url: item.url } } as MediaOutput;
      }
      throw new Error('data 项中既没有 b64_json 也没有 url');
    });
    // OpenAI Images API 不返回 seed
    return { outputs };
  },
};
