import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fetchBinaryToFile, fetchJson } from '../executor.js';
import {
  RetryableError,
  TerminalError,
  type AdapterCtx,
  type CustomAdapter,
  type MediaOutput,
} from '../types.js';
import type { ComfyTemplate, GenerateInput } from '@aigc/shared';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 15 * 60 * 1000;

/** 去掉尾部斜杠，避免拼出 //prompt 之类的 URL */
function normalizeBase(url: string): string {
  return (url || '').trim().replace(/\/+$/, '');
}

/** 部分部署会在 ComfyUI 前面加鉴权代理，配置了 apiKey 就带上 Bearer 头 */
function authHeaders(ctx: AdapterCtx): Record<string, string> {
  return ctx.model.apiKey ? { authorization: `Bearer ${ctx.model.apiKey}` } : {};
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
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
      signal.removeEventListener('abort', onAbort);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 上传本地文件到 ComfyUI 输入目录。
 * 注：ComfyUI 的 /upload/image 端点同样接受视频文件，表单字段名固定为 image。
 * 假设响应形如 { name, subfolder, type }（ComfyUI 标准实现）。
 */
async function uploadToComfy(
  base: string,
  headers: Record<string, string>,
  filePath: string,
  signal: AbortSignal,
): Promise<string> {
  const buf = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(buf)]), path.basename(filePath));
  form.append('overwrite', 'true');
  let res: Response;
  try {
    // 注意：multipart 请求不能手动设置 content-type，boundary 由 fetch 自动生成
    res = await fetch(`${base}/upload/image`, { method: 'POST', headers, body: form, signal });
  } catch (err) {
    if (signal.aborted) throw new TerminalError('canceled');
    throw new RetryableError(`上传文件到 ComfyUI 失败: ${(err as Error)?.message || err}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new TerminalError(`上传文件到 ComfyUI 失败 HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  const json = (await res.json().catch(() => ({}))) as any;
  const name: string = json?.name || path.basename(filePath);
  // LoadImage 类节点引用子目录文件时需要 "subfolder/name" 形式
  return json?.subfolder ? `${json.subfolder}/${name}` : name;
}

/** 解析模板注入点对应的取值；返回 undefined 表示跳过该注入点 */
async function resolveInputValue(
  key: string,
  input: GenerateInput,
  ctx: AdapterCtx,
  base: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<unknown> {
  switch (key) {
    case 'prompt':
      return input.prompt;
    case 'negativePrompt':
      return input.negativePrompt;
    case 'seed':
      return input.seed ?? Math.floor(Math.random() * 0xffffffff);
    case 'width':
      return input.width;
    case 'height':
      return input.height;
    case 'duration':
      return input.duration;
    case 'image':
    case 'video': {
      // image = i2i 参考图 / i2v 首帧；video = v2v 输入视频，都取 refAssetIds[0]
      const assetId = input.refAssetIds?.[0];
      if (assetId == null) return undefined;
      const filePath = await ctx.loadAssetAsPath(assetId);
      return uploadToComfy(base, headers, filePath, signal);
    }
    default:
      // 自定义 key 从 extra 中取值
      return input.extra?.[key];
  }
}

interface ComfyFileRef {
  filename: string;
  subfolder?: string;
  type?: string;
}

async function executeComfy(
  kind: 'image' | 'video',
  input: GenerateInput,
  ctx: AdapterCtx,
  signal: AbortSignal,
  onProgress: (p: number) => void,
): Promise<MediaOutput[]> {
  const template = ctx.model.comfyTemplate as ComfyTemplate | null | undefined;
  if (!template || !template.workflow || !Array.isArray(template.inputs)) {
    throw new TerminalError('请先在模型配置中粘贴 ComfyUI workflow 模板');
  }
  const base = normalizeBase(ctx.model.baseUrl);
  if (!base) throw new TerminalError('请先在模型配置中填写 ComfyUI 的 Base URL');
  const headers = authHeaders(ctx);

  // 深拷贝，避免污染模板本体
  const workflow: Record<string, any> = JSON.parse(JSON.stringify(template.workflow));
  let usedSeed: number | undefined;

  for (const mapping of template.inputs) {
    const value = await resolveInputValue(mapping.key, input, ctx, base, headers, signal);
    if (value === undefined) continue;
    const node = workflow[mapping.nodeId];
    if (!node || typeof node !== 'object' || typeof node.inputs !== 'object') {
      throw new TerminalError(`ComfyUI 模板注入失败：workflow 中不存在节点 ${mapping.nodeId} 或其缺少 inputs`);
    }
    if (mapping.key === 'seed' && typeof value === 'number') usedSeed = value;
    node.inputs[mapping.field] = value;
  }

  // 提交工作流
  let submitJson: any;
  try {
    const res = await fetch(`${base}/prompt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }),
      signal,
    });
    submitJson = await res.json().catch(() => ({}));
    if (!res.ok || submitJson?.error) {
      const rawMsg = submitJson?.error?.message ?? submitJson?.error ?? `HTTP ${res.status}`;
      const msg = typeof rawMsg === 'string' ? rawMsg : JSON.stringify(rawMsg);
      const nodeErrors =
        submitJson?.node_errors && Object.keys(submitJson.node_errors).length > 0
          ? `；节点错误: ${JSON.stringify(submitJson.node_errors).slice(0, 300)}`
          : '';
      throw new TerminalError(`ComfyUI 提交失败: ${msg}${nodeErrors}`);
    }
  } catch (err) {
    if (err instanceof TerminalError || err instanceof RetryableError) throw err;
    if (signal.aborted) throw new TerminalError('canceled');
    throw new RetryableError(`无法连接 ComfyUI: ${(err as Error)?.message || err}`);
  }
  const promptId: string | undefined = submitJson?.prompt_id;
  if (!promptId) {
    throw new TerminalError(`ComfyUI 未返回 prompt_id，原始响应: ${JSON.stringify(submitJson).slice(0, 200)}`);
  }
  onProgress(2);

  // 轮询 history，直到出现该 prompt 的条目
  const started = Date.now();
  while (true) {
    if (signal.aborted) throw new TerminalError('canceled');
    if (Date.now() - started > POLL_TIMEOUT_MS) {
      throw new TerminalError('ComfyUI 任务轮询超时（15 分钟）');
    }
    await sleep(POLL_INTERVAL_MS, signal);

    const history = (await fetchJson(
      { url: `${base}/history/${promptId}`, method: 'GET', headers },
      signal,
    )) as any;
    const entry = history?.[promptId];
    if (!entry) {
      // 还没进 history：查询队列估算进度（排队位置越靠前进度越高）
      try {
        const q = (await fetchJson({ url: `${base}/queue`, method: 'GET', headers }, signal)) as any;
        const pending: any[] = Array.isArray(q?.queue_pending) ? q.queue_pending : [];
        // 队列条目形如 [number, prompt_id, prompt, ...]
        const pos = pending.findIndex((e) => Array.isArray(e) && e[1] === promptId);
        if (pos >= 0) {
          onProgress(Math.max(2, 15 - pos * 3));
        } else {
          const elapsed = (Date.now() - started) / 1000;
          onProgress(Math.min(90, Math.round(20 + elapsed * 1.5)));
        }
      } catch {
        // 队列查询失败不影响主流程
      }
      continue;
    }

    // 执行出错：收集错误消息
    if (entry?.status?.status_str === 'error') {
      const messages: any[] = Array.isArray(entry?.status?.messages) ? entry.status.messages : [];
      const details = messages
        .filter((m) => Array.isArray(m) && typeof m[0] === 'string' && m[0].includes('error'))
        .map((m) => m[1]?.exception_message || m[1]?.message)
        .filter(Boolean)
        .join('；');
      throw new TerminalError(`ComfyUI 执行失败: ${details || '未知错误（请查看 ComfyUI 日志）'}`);
    }

    // 收集输出文件（images / gifs / videos 三类数组，VHS 等插件用 gifs）
    const outputsObj: Record<string, any> =
      entry?.outputs && typeof entry.outputs === 'object' ? entry.outputs : {};
    const nodeIds = template.outputNodeId ? [template.outputNodeId] : Object.keys(outputsObj);
    const files: ComfyFileRef[] = [];
    for (const nodeId of nodeIds) {
      const nodeOut = outputsObj[nodeId];
      if (!nodeOut || typeof nodeOut !== 'object') continue;
      for (const arrKey of ['images', 'gifs', 'videos'] as const) {
        const arr = nodeOut[arrKey];
        if (!Array.isArray(arr)) continue;
        for (const f of arr) {
          if (f && typeof f.filename === 'string') files.push(f as ComfyFileRef);
        }
      }
    }
    if (files.length === 0) {
      throw new TerminalError('ComfyUI 任务完成但没有输出文件（请检查模板的输出节点配置）');
    }

    const outputs: MediaOutput[] = [];
    try {
      for (const f of files) {
        const ext = path.extname(f.filename).slice(1) || (kind === 'video' ? 'mp4' : 'png');
        const url =
          `${base}/view?filename=${encodeURIComponent(f.filename)}` +
          `&subfolder=${encodeURIComponent(f.subfolder ?? '')}` +
          `&type=${encodeURIComponent(f.type ?? 'output')}`;
        const file = await fetchBinaryToFile({ url, method: 'GET', headers }, signal, ext);
        outputs.push({ kind, data: { path: file }, seed: usedSeed ?? input.seed });
      }
    } catch (err) {
      // 部分下载失败时清掉已下载的临时文件，避免孤儿
      for (const o of outputs) {
        if ('path' in o.data) fs.rmSync(o.data.path, { force: true });
      }
      throw err;
    }
    onProgress(100);
    return outputs;
  }
}

async function testComfy(ctx: AdapterCtx): Promise<{ ok: boolean; message: string }> {
  const base = normalizeBase(ctx.model.baseUrl);
  if (!base) return { ok: false, message: '请先在模型配置中填写 ComfyUI 的 Base URL' };
  try {
    await fetchJson(
      { url: `${base}/system_stats`, method: 'GET', headers: authHeaders(ctx), timeoutMs: 10_000 },
      new AbortController().signal,
    );
    return { ok: true, message: 'ComfyUI 连接正常' };
  } catch (err) {
    return { ok: false, message: `无法连接 ComfyUI: ${(err as Error)?.message || err}` };
  }
}

export const comfyuiImageAdapter: CustomAdapter = {
  protocol: 'comfyui-image',
  kind: 'image',
  custom: true,
  execute: (input, ctx, signal, onProgress) => executeComfy('image', input, ctx, signal, onProgress),
  test: testComfy,
};

export const comfyuiVideoAdapter: CustomAdapter = {
  protocol: 'comfyui-video',
  kind: 'video',
  custom: true,
  execute: (input, ctx, signal, onProgress) => executeComfy('video', input, ctx, signal, onProgress),
  test: testComfy,
};
