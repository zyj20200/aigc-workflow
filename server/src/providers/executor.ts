import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import { TMP_DIR } from '../config.js';
import {
  RetryableError,
  TerminalError,
  type AdapterCtx,
  type DeclarativeAdapter,
  type HttpRequestSpec,
  type MediaOutput,
  type ProviderAdapter,
} from './types.js';
import type { GenerateInput } from '@aigc/shared';

const POLL_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_RETRIES = 2;
const MAX_CONSECUTIVE_POLL_FAILURES = 4;

function isLikelyHtml(text: string, contentType: string | null): boolean {
  if (contentType?.includes('text/html')) return true;
  return /^\s*(<!doctype|<html)/i.test(text.slice(0, 200));
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(new TerminalError('canceled'));
    };
    const cleanup = () => {
      clearTimeout(t);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function combineSignals(signal: AbortSignal, timeoutMs: number): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
}

async function rawFetch(spec: HttpRequestSpec, signal: AbortSignal): Promise<Response> {
  const timeoutMs = spec.timeoutMs ?? 120_000;
  let res: Response;
  try {
    res = await fetch(spec.url, {
      method: spec.method,
      headers: spec.body ? { 'content-type': 'application/json', ...spec.headers } : spec.headers,
      body: spec.body !== undefined ? JSON.stringify(spec.body) : undefined,
      signal: combineSignals(signal, timeoutMs),
    });
  } catch (err: any) {
    if (signal.aborted) throw new TerminalError('canceled');
    if (err?.name === 'TimeoutError') {
      // 超时不重试：同步生成接口可能已在服务端出图，重试会重复扣费
      throw new TerminalError(
        `请求超时（${Math.round(timeoutMs / 1000)} 秒）：接口响应过慢。` +
          `可在模型配置的「默认参数」里加 {"timeoutMs": 600000} 调大超时`,
      );
    }
    throw new RetryableError(`网络错误: ${err?.message || err}`);
  }
  if (res.status === 429 || res.status >= 500) {
    const text = await res.text().catch(() => '');
    throw new RetryableError(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return res;
}

/** 单次 JSON 请求：带 HTML 探测与错误分类（不重试，重试由 fetchJson 包） */
async function fetchJsonOnce(spec: HttpRequestSpec, signal: AbortSignal): Promise<unknown> {
  const res = await rawFetch(spec, signal);
  let text: string;
  try {
    text = await res.text();
  } catch (err: any) {
    if (signal.aborted) throw new TerminalError('canceled');
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new TerminalError(
        `读取响应超时：接口传输过慢（大图 base64 响应常见）。` +
          `可在模型配置的「默认参数」里加 {"timeoutMs": 600000} 调大超时`,
      );
    }
    throw new RetryableError(`响应读取失败: ${err?.message || err}`);
  }
  if (isLikelyHtml(text, res.headers.get('content-type'))) {
    throw new TerminalError('接口返回了 HTML 页面，请检查 Base URL 是否配置正确');
  }
  if (!res.ok) {
    throw new TerminalError(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new TerminalError(`响应不是合法 JSON: ${text.slice(0, 200)}`);
  }
}

/** JSON 请求 + 429/5xx/网络错误指数退避重试 */
export async function fetchJson(spec: HttpRequestSpec, signal: AbortSignal): Promise<unknown> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fetchJsonOnce(spec, signal);
    } catch (err) {
      lastErr = err;
      if (err instanceof RetryableError && attempt < MAX_RETRIES && !signal.aborted) {
        await sleep(1000 * Math.pow(4, attempt), signal);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/** 二进制下载落临时文件（视频/图片内容接口） */
export async function fetchBinaryToFile(
  spec: HttpRequestSpec,
  signal: AbortSignal,
  ext = 'bin',
): Promise<string> {
  const res = await rawFetch({ timeoutMs: 300_000, ...spec }, signal);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new TerminalError(`下载失败 HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const file = path.join(TMP_DIR, `${nanoid(10)}.${ext}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(file, buf);
  return file;
}

/** 统一执行入口：declarative 走 submit→poll，custom 走 execute */
export async function runAdapter(
  adapter: ProviderAdapter,
  input: GenerateInput,
  ctx: AdapterCtx,
  signal: AbortSignal,
  onProgress: (p: number) => void,
): Promise<MediaOutput[]> {
  if ('custom' in adapter && adapter.custom) {
    return adapter.execute(input, ctx, signal, onProgress);
  }
  const d = adapter as DeclarativeAdapter;
  const submitSpec = await d.buildSubmit(input, ctx);
  // 同步生成接口（如 OpenAI 兼容绘图）会挂住请求直到出图且不给进度：
  // 提交期间用时间渐近的伪进度（趋近 90%），避免进度环卡在 1% 造成"卡死"观感
  const submitStarted = Date.now();
  const pseudoTimer = setInterval(() => {
    const t = (Date.now() - submitStarted) / 1000;
    onProgress(Math.min(90, Math.round(90 * (1 - Math.exp(-t / 75)))));
  }, 1500);
  let submitJson: unknown;
  try {
    submitJson = await fetchJson(submitSpec, signal);
  } finally {
    clearInterval(pseudoTimer);
  }
  let submit;
  try {
    submit = d.parseSubmit(submitJson);
  } catch (err: any) {
    throw new TerminalError(`响应解析失败: ${err?.message}。原始响应: ${JSON.stringify(submitJson).slice(0, 300)}`);
  }
  if (submit.outputs?.length) {
    onProgress(100);
    return submit.outputs;
  }
  if (!submit.taskId) throw new TerminalError('提交成功但未返回任务 ID 或结果');
  if (!d.buildPoll || !d.parsePoll) throw new TerminalError(`协议 ${d.protocol} 缺少轮询实现`);

  const started = Date.now();
  const interval = d.pollIntervalMs ?? 3000;
  let consecutiveFailures = 0;
  onProgress(5);
  while (true) {
    if (signal.aborted) throw new TerminalError('canceled');
    if (Date.now() - started > POLL_TIMEOUT_MS) {
      throw new TerminalError('任务轮询超时（15 分钟）');
    }
    await sleep(interval, signal);
    let poll;
    try {
      const pollJson = await fetchJson(d.buildPoll(submit.taskId, ctx), signal);
      poll = d.parsePoll(pollJson);
      consecutiveFailures = 0;
    } catch (err) {
      if (err instanceof TerminalError && err.message === 'canceled') throw err;
      consecutiveFailures++;
      if (consecutiveFailures >= MAX_CONSECUTIVE_POLL_FAILURES) throw err;
      continue;
    }
    if (poll.status === 'failed') {
      throw new TerminalError(poll.error || '生成失败（提供方未返回原因）');
    }
    if (poll.status === 'succeeded') {
      if (!poll.outputs?.length) throw new TerminalError('任务成功但没有输出');
      onProgress(100);
      return poll.outputs;
    }
    // 轮询中的估算进度：有真实进度用真实值，否则按时间爬升到 90
    const elapsed = (Date.now() - started) / 1000;
    const estimated = Math.min(90, Math.round(5 + elapsed * 1.2));
    onProgress(poll.progress != null ? Math.min(99, poll.progress) : estimated);
  }
}
