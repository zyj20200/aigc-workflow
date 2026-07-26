import { createHmac } from 'node:crypto';
import { fetchJson } from '../executor.js';
import { TerminalError, type CustomAdapter } from '../types.js';

const POLL_TIMEOUT_MS = 15 * 60 * 1000;

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 可灵官方鉴权：AK/SK 生成 HS256 JWT，有效期 30 分钟 */
export function makeKlingJwt(ak: string, sk: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload = b64url(Buffer.from(JSON.stringify({ iss: ak, exp: now + 1800, nbf: now - 5 })));
  const sig = b64url(createHmac('sha256', sk).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}

function resolveKeys(params: Record<string, unknown>, apiKey: string): { ak: string; sk: string } {
  const ak = typeof params.accessKey === 'string' ? params.accessKey : undefined;
  const sk = typeof params.secretKey === 'string' ? params.secretKey : undefined;
  if (ak && sk) return { ak, sk };
  const [a, s] = (apiKey || '').split(':');
  if (a && s) return { ak: a, sk: s };
  throw new TerminalError('可灵鉴权失败：请在参数中配置 accessKey/secretKey，或将 API Key 填写为 "AK:SK" 格式');
}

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
 * 可灵（Kling）视频生成。t2v 与 i2v 的提交/查询路径不同，
 * 声明式适配器无法在轮询时携带提交模式，故使用 CustomAdapter 自行 submit + poll。
 */
export const klingVideoAdapter: CustomAdapter = {
  protocol: 'kling-video',
  kind: 'video',
  custom: true,
  async execute(input, ctx, signal, onProgress) {
    const base = (ctx.model.baseUrl || 'https://api-beijing.klingai.com').replace(/\/+$/, '');
    const params = ctx.model.params ?? {};
    const { ak, sk } = resolveKeys(params, ctx.model.apiKey);
    const authHeaders = () => ({ authorization: `Bearer ${makeKlingJwt(ak, sk)}` });

    const isI2v = !!input.refAssetIds?.length;
    const path = isI2v ? 'image2video' : 'text2video';

    // 可灵仅支持 5s / 10s 两档时长
    const duration = (input.duration ?? 5) > 5 ? '10' : '5';
    const body: Record<string, unknown> = {
      model_name: ctx.model.model,
      prompt: input.prompt ?? '',
      duration,
    };
    if (input.negativePrompt) body.negative_prompt = input.negativePrompt;
    if (input.aspectRatio) body.aspect_ratio = input.aspectRatio;
    if (params.cfg_scale != null) body.cfg_scale = params.cfg_scale;
    if (isI2v) {
      // 可灵要求裸 base64（不带 data: 前缀）
      const { base64 } = await ctx.loadAssetAsBase64(input.refAssetIds![0]);
      body.image = base64;
      if (input.tailAssetId != null) {
        const tail = await ctx.loadAssetAsBase64(input.tailAssetId);
        body.image_tail = tail.base64;
      }
    }

    onProgress(5);
    const submitJson = (await fetchJson(
      { url: `${base}/v1/videos/${path}`, method: 'POST', headers: authHeaders(), body },
      signal,
    )) as any;
    if (submitJson?.code !== undefined && submitJson.code !== 0) {
      throw new TerminalError(submitJson?.message || `可灵接口返回错误码 ${submitJson.code}`);
    }
    const taskId: string | undefined = submitJson?.data?.task_id;
    if (!taskId) {
      throw new TerminalError(`提交成功但未返回 task_id。原始响应: ${JSON.stringify(submitJson).slice(0, 300)}`);
    }

    const started = Date.now();
    const pollInterval = Number(params.pollIntervalMs ?? 5000);
    while (true) {
      if (signal.aborted) throw new TerminalError('canceled');
      if (Date.now() - started > POLL_TIMEOUT_MS) throw new TerminalError('任务轮询超时（15 分钟）');
      await sleep(pollInterval, signal);
      const poll = (await fetchJson(
        { url: `${base}/v1/videos/${path}/${taskId}`, method: 'GET', headers: authHeaders() },
        signal,
      )) as any;
      const data = poll?.data ?? {};
      const status: string = data.task_status ?? '';
      if (status === 'failed') {
        throw new TerminalError(data.task_status_msg || '生成失败（提供方未返回原因）');
      }
      if (status === 'succeed') {
        const url: string | undefined = data.task_result?.videos?.[0]?.url;
        if (!url) throw new TerminalError('任务成功但未返回视频地址');
        onProgress(100);
        return [{ kind: 'video', data: { url }, seed: input.seed }];
      }
      const elapsed = (Date.now() - started) / 1000;
      onProgress(Math.min(90, Math.round(5 + elapsed * 1.2)));
    }
  },
};
