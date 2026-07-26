import { fetchJson, fetchBinaryToFile } from '../executor.js';
import { TerminalError, type CustomAdapter, type MediaOutput } from '../types.js';

const POLL_TIMEOUT_MS = 15 * 60 * 1000;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new TerminalError('canceled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * OpenAI Sora 风格视频接口（POST /videos → 轮询 → 下载二进制内容）。
 * 注意：视频内容接口返回 mp4 二进制，必须落盘，不能走 JSON 解析。
 */
export const openaiVideoAdapter: CustomAdapter = {
  protocol: 'openai-video',
  kind: 'video',
  custom: true,
  async execute(input, ctx, signal, onProgress) {
    // baseUrl 可能带尾部斜杠，统一去掉；默认官方 v1 端点
    const base = (ctx.model.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const headers = { authorization: `Bearer ${ctx.model.apiKey}` };
    const params = ctx.model.params ?? {};

    const size =
      input.width && input.height
        ? `${input.width}x${input.height}`
        : typeof params.size === 'string'
          ? params.size
          : undefined;

    const body: Record<string, unknown> = {
      model: ctx.model.model,
      prompt: input.prompt ?? '',
      seconds: String(input.duration ?? 5),
    };
    if (size) body.size = size;
    if (input.refAssetIds?.length) {
      // 假设：参考图以 data URI 形式放在 JSON 字段 input_reference 中；
      // 官方文档为 multipart 文件上传，此处按 JSON 直传实现，兼容网关型代理
      const { base64, mime } = await ctx.loadAssetAsBase64(input.refAssetIds[0]);
      body.input_reference = `data:${mime};base64,${base64}`;
    }

    onProgress(5);
    const submitJson = (await fetchJson(
      { url: `${base}/videos`, method: 'POST', headers, body },
      signal,
    )) as any;
    const videoId: string | undefined = submitJson?.id;
    if (!videoId) {
      throw new TerminalError(`提交成功但未返回视频任务 ID。原始响应: ${JSON.stringify(submitJson).slice(0, 300)}`);
    }

    const started = Date.now();
    const pollInterval = Number(params.pollIntervalMs ?? 5000);
    while (true) {
      if (signal.aborted) throw new TerminalError('canceled');
      if (Date.now() - started > POLL_TIMEOUT_MS) throw new TerminalError('任务轮询超时（15 分钟）');
      await sleep(pollInterval, signal);
      const poll = (await fetchJson(
        { url: `${base}/videos/${videoId}`, method: 'GET', headers },
        signal,
      )) as any;
      const status: string = poll?.status ?? '';
      if (status === 'failed') {
        throw new TerminalError(poll?.error?.message || '视频生成失败（提供方未返回原因）');
      }
      if (status === 'completed') break;
      // 透传服务端 progress 字段（0-100）
      if (typeof poll?.progress === 'number') {
        onProgress(Math.min(99, poll.progress));
      } else {
        const elapsed = (Date.now() - started) / 1000;
        onProgress(Math.min(90, Math.round(5 + elapsed * 1.2)));
      }
    }

    const file = await fetchBinaryToFile(
      { url: `${base}/videos/${videoId}/content`, method: 'GET', headers },
      signal,
      'mp4',
    );
    onProgress(100);
    const output: MediaOutput = { kind: 'video', data: { path: file }, seed: input.seed };
    return [output];
  },
};
