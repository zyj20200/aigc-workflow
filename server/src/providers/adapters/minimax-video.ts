import { fetchJson } from '../executor.js';
import { TerminalError, type CustomAdapter } from '../types.js';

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

/** MiniMax 通用错误检查：base_resp.status_code 非 0 即失败 */
function checkBaseResp(json: any, stage: string): void {
  const br = json?.base_resp;
  if (br && typeof br.status_code === 'number' && br.status_code !== 0) {
    throw new TerminalError(`MiniMax ${stage}失败: ${br.status_msg || `错误码 ${br.status_code}`}`);
  }
}

/**
 * MiniMax（海螺）视频生成：提交 → 轮询 → 文件检索三步流程，
 * 结果需要额外调用 files/retrieve 换取下载地址，故用 CustomAdapter。
 */
export const minimaxVideoAdapter: CustomAdapter = {
  protocol: 'minimax-video',
  kind: 'video',
  custom: true,
  async execute(input, ctx, signal, onProgress) {
    const base = (ctx.model.baseUrl || 'https://api.minimaxi.com').replace(/\/+$/, '');
    const headers = { authorization: `Bearer ${ctx.model.apiKey}` };
    const params = ctx.model.params ?? {};

    const body: Record<string, unknown> = {
      model: ctx.model.model,
      prompt: input.prompt ?? '',
    };
    if (input.refAssetIds?.length) {
      const { base64, mime } = await ctx.loadAssetAsBase64(input.refAssetIds[0]);
      body.first_frame_image = `data:${mime};base64,${base64}`;
    }
    if (input.duration != null) body.duration = input.duration;
    if (typeof params.resolution === 'string') body.resolution = params.resolution;

    onProgress(5);
    const submitJson = (await fetchJson(
      { url: `${base}/v1/video_generation`, method: 'POST', headers, body },
      signal,
    )) as any;
    checkBaseResp(submitJson, '提交');
    const taskId: string | undefined = submitJson?.task_id;
    if (!taskId) {
      throw new TerminalError(`提交成功但未返回 task_id。原始响应: ${JSON.stringify(submitJson).slice(0, 300)}`);
    }

    const started = Date.now();
    const pollInterval = Number(params.pollIntervalMs ?? 5000);
    let fileId: string | undefined;
    while (true) {
      if (signal.aborted) throw new TerminalError('canceled');
      if (Date.now() - started > POLL_TIMEOUT_MS) throw new TerminalError('任务轮询超时（15 分钟）');
      await sleep(pollInterval, signal);
      const poll = (await fetchJson(
        {
          url: `${base}/v1/query/video_generation?task_id=${encodeURIComponent(taskId)}`,
          method: 'GET',
          headers,
        },
        signal,
      )) as any;
      checkBaseResp(poll, '查询');
      const status: string = poll?.status ?? '';
      if (status === 'Fail') {
        throw new TerminalError(poll?.base_resp?.status_msg || '生成失败（提供方未返回原因）');
      }
      if (status === 'Success') {
        fileId = poll?.file_id;
        break;
      }
      const elapsed = (Date.now() - started) / 1000;
      onProgress(Math.min(90, Math.round(5 + elapsed * 1.2)));
    }
    if (!fileId) throw new TerminalError('任务成功但未返回 file_id');

    const retrieveJson = (await fetchJson(
      {
        url: `${base}/v1/files/retrieve?file_id=${encodeURIComponent(fileId)}`,
        method: 'GET',
        headers,
      },
      signal,
    )) as any;
    checkBaseResp(retrieveJson, '文件检索');
    const url: string | undefined = retrieveJson?.file?.download_url;
    if (!url) throw new TerminalError('文件检索成功但未返回 download_url');
    onProgress(100);
    return [{ kind: 'video', data: { url }, seed: input.seed }];
  },
};
