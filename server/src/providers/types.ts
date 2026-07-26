import type { GenerateInput, ModelKind, ComfyTemplate } from '@aigc/shared';

export interface ResolvedModelConfig {
  id: number;
  kind: ModelKind;
  name: string;
  protocol: string;
  baseUrl: string;
  /** 明文 */
  apiKey: string;
  model: string;
  params: Record<string, unknown>;
  comfyTemplate?: ComfyTemplate | null;
}

export interface HttpRequestSpec {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  /** executor 负责 JSON.stringify */
  body?: unknown;
  /** default 120_000 */
  timeoutMs?: number;
}

export type MediaData = { url: string } | { base64: string; mime: string } | { path: string };

export interface MediaOutput {
  kind: 'image' | 'video';
  data: MediaData;
  seed?: number;
}

/** 二选一：同步直接返回 outputs，或异步返回 taskId 进入轮询 */
export interface SubmitResult {
  taskId?: string;
  outputs?: MediaOutput[];
}

export interface PollResult {
  status: 'running' | 'succeeded' | 'failed';
  progress?: number;
  outputs?: MediaOutput[];
  error?: string;
}

export interface AdapterCtx {
  model: ResolvedModelConfig;
  loadAssetAsBase64(id: number): Promise<{ base64: string; mime: string }>;
  loadAssetAsPath(id: number): Promise<string>;
}

export interface DeclarativeAdapter {
  protocol: string;
  kind: ModelKind;
  custom?: false;
  buildSubmit(input: GenerateInput, ctx: AdapterCtx): Promise<HttpRequestSpec> | HttpRequestSpec;
  parseSubmit(json: unknown): SubmitResult;
  buildPoll?(taskId: string, ctx: AdapterCtx): HttpRequestSpec;
  parsePoll?(json: unknown): PollResult;
  /** default 3000 */
  pollIntervalMs?: number;
  buildTest?(ctx: AdapterCtx): HttpRequestSpec;
}

/** ComfyUI / mock / 二进制下载等复杂流程的逃生舱 */
export interface CustomAdapter {
  protocol: string;
  kind: ModelKind;
  custom: true;
  execute(
    input: GenerateInput,
    ctx: AdapterCtx,
    signal: AbortSignal,
    onProgress: (p: number) => void,
  ): Promise<MediaOutput[]>;
  test?(ctx: AdapterCtx): Promise<{ ok: boolean; message: string }>;
}

export type ProviderAdapter = DeclarativeAdapter | CustomAdapter;

/** 可重试错误（429/5xx/网络） */
export class RetryableError extends Error {}
/** 终态错误（参数/密钥/协议配置问题） */
export class TerminalError extends Error {}
