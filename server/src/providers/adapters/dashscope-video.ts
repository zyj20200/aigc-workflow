import type { DeclarativeAdapter, PollResult, SubmitResult } from '../types.js';

/**
 * 阿里云百炼（DashScope）万相视频生成：异步任务协议。
 * 提交：POST /api/v1/services/aigc/video-generation/generation（X-DashScope-Async: enable）
 * 轮询：GET /api/v1/tasks/{task_id}
 */
export const dashscopeVideoAdapter: DeclarativeAdapter = {
  protocol: 'dashscope-video',
  kind: 'video',
  pollIntervalMs: 5000,
  async buildSubmit(input, ctx) {
    const base = (ctx.model.baseUrl || 'https://dashscope.aliyuncs.com').replace(/\/+$/, '');
    const p = ctx.model.params ?? {};

    const inputBody: Record<string, unknown> = { prompt: input.prompt ?? '' };
    if (input.negativePrompt) inputBody.negative_prompt = input.negativePrompt;
    if (input.refAssetIds?.length) {
      const { base64, mime } = await ctx.loadAssetAsBase64(input.refAssetIds[0]);
      inputBody.img_url = `data:${mime};base64,${base64}`;
    }

    const parameters: Record<string, unknown> = {};
    // 注意：DashScope 的 size 使用 '*' 分隔（如 1280*720），不是 'x'
    if (input.width && input.height) parameters.size = `${input.width}*${input.height}`;
    else if (typeof p.size === 'string') parameters.size = p.size;
    if (input.duration != null) parameters.duration = input.duration;
    if (input.seed != null) parameters.seed = input.seed;

    return {
      url: `${base}/api/v1/services/aigc/video-generation/generation`,
      method: 'POST',
      headers: {
        authorization: `Bearer ${ctx.model.apiKey}`,
        'X-DashScope-Async': 'enable',
      },
      body: { model: ctx.model.model, input: inputBody, parameters },
    };
  },
  parseSubmit(json): SubmitResult {
    const j = json as any;
    const taskId: string | undefined = j?.output?.task_id;
    if (!taskId) {
      throw new Error(j?.message ? `${j?.code ?? ''} ${j.message}`.trim() : '未返回 task_id');
    }
    return { taskId };
  },
  buildPoll(taskId, ctx) {
    const base = (ctx.model.baseUrl || 'https://dashscope.aliyuncs.com').replace(/\/+$/, '');
    return {
      url: `${base}/api/v1/tasks/${taskId}`,
      method: 'GET',
      headers: { authorization: `Bearer ${ctx.model.apiKey}` },
    };
  },
  parsePoll(json): PollResult {
    const j = json as any;
    const out = j?.output ?? {};
    const status: string = out.task_status ?? '';
    if (status === 'SUCCEEDED') {
      const url: string | undefined = out.video_url;
      if (!url) return { status: 'failed', error: '任务成功但未返回 video_url' };
      return { status: 'succeeded', outputs: [{ kind: 'video', data: { url } }] };
    }
    if (status === 'FAILED') {
      return { status: 'failed', error: out.message || out.code || '生成失败（提供方未返回原因）' };
    }
    return { status: 'running' };
  },
};
