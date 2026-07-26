import type { DeclarativeAdapter, PollResult, SubmitResult } from '../types.js';

/**
 * 火山方舟（Ark）即梦 / Seedance 视频生成任务接口。
 * 提交：POST /api/v3/contents/generations/tasks
 * 轮询：GET /api/v3/contents/generations/tasks/{id}
 */
export const volcengineVideoAdapter: DeclarativeAdapter = {
  protocol: 'volcengine-video',
  kind: 'video',
  pollIntervalMs: 5000,
  async buildSubmit(input, ctx) {
    const base = (ctx.model.baseUrl || 'https://ark.cn-beijing.volces.com').replace(/\/+$/, '');
    const p = ctx.model.params ?? {};
    // 假设：Ark 约定通过在文本后追加 --resolution/--duration 等命令行风格参数控制生成
    const resolution = typeof p.resolution === 'string' ? p.resolution : '720p';
    const duration = input.duration ?? 5;
    const text = `${input.prompt ?? ''} --resolution ${resolution} --duration ${duration}`;

    const content: Record<string, unknown>[] = [{ type: 'text', text }];
    if (input.refAssetIds?.length) {
      const { base64, mime } = await ctx.loadAssetAsBase64(input.refAssetIds[0]);
      content.push({
        type: 'image_url',
        image_url: { url: `data:${mime};base64,${base64}` },
        role: 'first_frame',
      });
    }

    return {
      url: `${base}/api/v3/contents/generations/tasks`,
      method: 'POST',
      headers: { authorization: `Bearer ${ctx.model.apiKey}` },
      body: { model: ctx.model.model, content },
    };
  },
  parseSubmit(json): SubmitResult {
    const j = json as any;
    const taskId: string | undefined = j?.id;
    if (!taskId) {
      throw new Error(j?.error?.message ? String(j.error.message) : '未返回任务 id');
    }
    return { taskId };
  },
  buildPoll(taskId, ctx) {
    const base = (ctx.model.baseUrl || 'https://ark.cn-beijing.volces.com').replace(/\/+$/, '');
    return {
      url: `${base}/api/v3/contents/generations/tasks/${taskId}`,
      method: 'GET',
      headers: { authorization: `Bearer ${ctx.model.apiKey}` },
    };
  },
  parsePoll(json): PollResult {
    const j = json as any;
    const status: string = j?.status ?? '';
    if (status === 'succeeded') {
      // 假设：成功时视频地址位于 content.video_url
      const url: string | undefined = j?.content?.video_url;
      if (!url) return { status: 'failed', error: '任务成功但未返回 video_url' };
      return { status: 'succeeded', outputs: [{ kind: 'video', data: { url } }] };
    }
    if (status === 'failed') {
      return { status: 'failed', error: j?.error?.message || j?.failure_reason || '生成失败（提供方未返回原因）' };
    }
    return { status: 'running' };
  },
};
