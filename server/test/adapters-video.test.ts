import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import { createHmac } from 'node:crypto';
import { runAdapter } from '../src/providers/executor.js';
import { TerminalError, type AdapterCtx, type DeclarativeAdapter } from '../src/providers/types.js';
import { openaiVideoAdapter } from '../src/providers/adapters/openai-video.js';
import { dashscopeVideoAdapter } from '../src/providers/adapters/dashscope-video.js';
import { klingVideoAdapter, makeKlingJwt } from '../src/providers/adapters/kling-video.js';
import { minimaxVideoAdapter } from '../src/providers/adapters/minimax-video.js';
import { volcengineVideoAdapter } from '../src/providers/adapters/volcengine-video.js';

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: any;
}

/** 队列式 fetch mock：按顺序吐响应，并记录每次请求的 URL/方法/头/体 */
function mockFetch(responses: (() => Response)[]): Captured[] {
  const calls: Captured[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init: any = {}) => {
      let body: any;
      if (typeof init.body === 'string') {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      }
      calls.push({
        url: String(url),
        method: init.method,
        headers: Object.fromEntries(
          Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]),
        ),
        body,
      });
      const next = responses.shift();
      if (!next) throw new Error('mock fetch: 响应队列已空');
      return next();
    }),
  );
  return calls;
}

function json(obj: unknown): () => Response {
  return () =>
    new Response(JSON.stringify(obj), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
}

function makeCtx(model: Partial<AdapterCtx['model']> = {}): AdapterCtx {
  return {
    model: {
      id: 1,
      kind: 'video',
      name: '测试视频模型',
      protocol: 'test',
      baseUrl: '',
      apiKey: 'sk-test',
      model: 'test-model',
      params: {},
      ...model,
    },
    loadAssetAsBase64: vi.fn(async (id: number) => ({ base64: `B64_${id}`, mime: 'image/png' })),
    loadAssetAsPath: vi.fn(async (id: number) => `/assets/${id}.png`),
  };
}

const signal = () => new AbortController().signal;
const noProgress = () => {};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('openaiVideoAdapter', () => {
  it('submits, polls with progress passthrough, downloads binary content to file', async () => {
    const calls = mockFetch([
      json({ id: 'video_1', status: 'queued' }),
      json({ id: 'video_1', status: 'in_progress', progress: 37 }),
      json({ id: 'video_1', status: 'completed', progress: 100 }),
      () => new Response(Buffer.from('MP4DATA'), { status: 200 }),
    ]);
    const ctx = makeCtx({
      baseUrl: 'https://api.example.com/v1/', // 带尾斜杠，验证归一化
      params: { pollIntervalMs: 1 },
    });
    const progress: number[] = [];
    const outputs = await openaiVideoAdapter.execute(
      { prompt: '一只猫', duration: 6, width: 1280, height: 720, refAssetIds: [7], seed: 42 },
      ctx,
      signal(),
      (p) => progress.push(p),
    );

    expect(calls[0].url).toBe('https://api.example.com/v1/videos');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.authorization).toBe('Bearer sk-test');
    expect(calls[0].body).toEqual({
      model: 'test-model',
      prompt: '一只猫',
      seconds: '6',
      size: '1280x720',
      input_reference: 'data:image/png;base64,B64_7',
    });
    expect(calls[1].url).toBe('https://api.example.com/v1/videos/video_1');
    expect(calls[1].method).toBe('GET');
    expect(calls[3].url).toBe('https://api.example.com/v1/videos/video_1/content');
    expect(progress).toContain(37);
    expect(progress).toContain(100);

    expect(outputs).toHaveLength(1);
    expect(outputs[0].kind).toBe('video');
    expect(outputs[0].seed).toBe(42);
    const path = (outputs[0].data as { path: string }).path;
    expect(path.endsWith('.mp4')).toBe(true);
    expect(fs.existsSync(path)).toBe(true);
    expect(fs.readFileSync(path, 'utf8')).toBe('MP4DATA');
    fs.rmSync(path, { force: true });
  });

  it('surfaces provider failure message as TerminalError', async () => {
    mockFetch([
      json({ id: 'video_2', status: 'queued' }),
      json({ id: 'video_2', status: 'failed', error: { message: '内容不合规' } }),
    ]);
    const ctx = makeCtx({ params: { pollIntervalMs: 1 } });
    const err = await openaiVideoAdapter
      .execute({ prompt: 'x' }, ctx, signal(), noProgress)
      .catch((e) => e);
    expect(err).toBeInstanceOf(TerminalError);
    expect(err.message).toContain('内容不合规');
  });
});

describe('dashscopeVideoAdapter', () => {
  const fast: DeclarativeAdapter = { ...dashscopeVideoAdapter, pollIntervalMs: 1 };

  it('submits async task with data-uri image and polls to success', async () => {
    const calls = mockFetch([
      json({ output: { task_id: 'task-abc', task_status: 'PENDING' }, request_id: 'r1' }),
      json({ output: { task_id: 'task-abc', task_status: 'RUNNING' } }),
      json({
        output: { task_id: 'task-abc', task_status: 'SUCCEEDED', video_url: 'https://dashscope-result/v.mp4' },
        usage: { video_duration: 5 },
      }),
    ]);
    const outputs = await runAdapter(
      fast,
      { prompt: '海边日落', negativePrompt: '模糊', width: 1280, height: 720, duration: 5, seed: 12, refAssetIds: [3] },
      makeCtx(),
      signal(),
      noProgress,
    );

    expect(calls[0].url).toBe(
      'https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/generation',
    );
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.authorization).toBe('Bearer sk-test');
    expect(calls[0].headers['x-dashscope-async']).toBe('enable');
    expect(calls[0].body).toEqual({
      model: 'test-model',
      input: {
        prompt: '海边日落',
        negative_prompt: '模糊',
        img_url: 'data:image/png;base64,B64_3',
      },
      parameters: { size: '1280*720', duration: 5, seed: 12 },
    });
    expect(calls[1].url).toBe('https://dashscope.aliyuncs.com/api/v1/tasks/task-abc');
    expect(outputs).toEqual([{ kind: 'video', data: { url: 'https://dashscope-result/v.mp4' } }]);
  });

  it('maps FAILED poll to TerminalError with provider message', async () => {
    mockFetch([
      json({ output: { task_id: 'task-x', task_status: 'PENDING' } }),
      json({
        output: { task_id: 'task-x', task_status: 'FAILED', code: 'InvalidParameter', message: '提示词违规' },
      }),
    ]);
    const err = await runAdapter(fast, { prompt: 'x' }, makeCtx(), signal(), noProgress).catch((e) => e);
    expect(err).toBeInstanceOf(TerminalError);
    expect(err.message).toContain('提示词违规');
  });
});

describe('klingVideoAdapter', () => {
  it('i2v: signs JWT, sends bare base64 image/image_tail, clamps duration', async () => {
    const calls = mockFetch([
      json({ code: 0, message: 'SUCCEED', data: { task_id: 'kl-1' } }),
      json({ code: 0, data: { task_id: 'kl-1', task_status: 'processing' } }),
      json({
        code: 0,
        data: { task_id: 'kl-1', task_status: 'succeed', task_result: { videos: [{ url: 'https://kling.example/v.mp4' }] } },
      }),
    ]);
    const ctx = makeCtx({
      params: { accessKey: 'ak_test', secretKey: 'sk_secret', cfg_scale: 0.5, pollIntervalMs: 1 },
    });
    const outputs = await klingVideoAdapter.execute(
      { prompt: '奔跑', duration: 8, aspectRatio: '16:9', refAssetIds: [5], tailAssetId: 6 },
      ctx,
      signal(),
      noProgress,
    );

    expect(calls[0].url).toBe('https://api-beijing.klingai.com/v1/videos/image2video');
    expect(calls[0].body).toEqual({
      model_name: 'test-model',
      prompt: '奔跑',
      duration: '10', // 8s 向上归到 10s 档
      aspect_ratio: '16:9',
      cfg_scale: 0.5,
      image: 'B64_5',
      image_tail: 'B64_6',
    });
    // 裸 base64，不允许 data: 前缀
    expect(String(calls[0].body.image).startsWith('data:')).toBe(false);

    // JWT 结构校验
    const auth = calls[0].headers.authorization;
    expect(auth.startsWith('Bearer ')).toBe(true);
    const token = auth.slice('Bearer '.length);
    const parts = token.split('.');
    expect(parts).toHaveLength(3);
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(payload.iss).toBe('ak_test');
    const now = Math.floor(Date.now() / 1000);
    expect(payload.exp).toBeGreaterThan(now);
    expect(payload.nbf).toBeLessThanOrEqual(now);
    const expectedSig = createHmac('sha256', 'sk_secret')
      .update(`${parts[0]}.${parts[1]}`)
      .digest('base64url');
    expect(parts[2]).toBe(expectedSig);

    expect(calls[1].url).toBe('https://api-beijing.klingai.com/v1/videos/image2video/kl-1');
    expect(outputs).toEqual([{ kind: 'video', data: { url: 'https://kling.example/v.mp4' }, seed: undefined }]);
  });

  it('t2v: falls back to apiKey "ak:sk" and uses text2video path', async () => {
    const calls = mockFetch([
      json({ code: 0, data: { task_id: 'kl-2' } }),
      json({
        code: 0,
        data: { task_status: 'succeed', task_result: { videos: [{ url: 'https://kling.example/t.mp4' }] } },
      }),
    ]);
    const ctx = makeCtx({ apiKey: 'myak:mysk', params: { pollIntervalMs: 1 } });
    const outputs = await klingVideoAdapter.execute({ prompt: '大海', duration: 5 }, ctx, signal(), noProgress);

    expect(calls[0].url).toBe('https://api-beijing.klingai.com/v1/videos/text2video');
    expect(calls[0].body.duration).toBe('5');
    expect(calls[0].body.image).toBeUndefined();
    const payload = JSON.parse(
      Buffer.from(calls[0].headers.authorization.slice('Bearer '.length).split('.')[1], 'base64url').toString(),
    );
    expect(payload.iss).toBe('myak');
    expect(calls[1].url).toBe('https://api-beijing.klingai.com/v1/videos/text2video/kl-2');
    expect((outputs[0].data as { url: string }).url).toBe('https://kling.example/t.mp4');
  });

  it('makeKlingJwt produces verifiable HS256 token', () => {
    const token = makeKlingJwt('ak1', 'sk1');
    const [h, p, s] = token.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString()).alg).toBe('HS256');
    expect(JSON.parse(Buffer.from(p, 'base64url').toString()).iss).toBe('ak1');
    expect(createHmac('sha256', 'sk1').update(`${h}.${p}`).digest('base64url')).toBe(s);
  });

  it('failed poll surfaces task_status_msg as TerminalError', async () => {
    mockFetch([
      json({ code: 0, data: { task_id: 'kl-3' } }),
      json({ code: 0, data: { task_status: 'failed', task_status_msg: '风控拦截' } }),
    ]);
    const ctx = makeCtx({ apiKey: 'a:b', params: { pollIntervalMs: 1 } });
    const err = await klingVideoAdapter.execute({ prompt: 'x' }, ctx, signal(), noProgress).catch((e) => e);
    expect(err).toBeInstanceOf(TerminalError);
    expect(err.message).toContain('风控拦截');
  });
});

describe('minimaxVideoAdapter', () => {
  it('submit → poll → file retrieve returns download url', async () => {
    const calls = mockFetch([
      json({ task_id: 'mm-1', base_resp: { status_code: 0, status_msg: 'success' } }),
      json({ task_id: 'mm-1', status: 'Processing', base_resp: { status_code: 0, status_msg: 'success' } }),
      json({ task_id: 'mm-1', status: 'Success', file_id: 'f-77', base_resp: { status_code: 0, status_msg: 'success' } }),
      json({
        file: { file_id: 'f-77', download_url: 'https://cdn.minimax/v.mp4' },
        base_resp: { status_code: 0, status_msg: 'success' },
      }),
    ]);
    const ctx = makeCtx({ params: { resolution: '768P', pollIntervalMs: 1 } });
    const outputs = await minimaxVideoAdapter.execute(
      { prompt: '城市夜景', duration: 6, refAssetIds: [9], seed: 3 },
      ctx,
      signal(),
      noProgress,
    );

    expect(calls[0].url).toBe('https://api.minimaxi.com/v1/video_generation');
    expect(calls[0].headers.authorization).toBe('Bearer sk-test');
    expect(calls[0].body).toEqual({
      model: 'test-model',
      prompt: '城市夜景',
      first_frame_image: 'data:image/png;base64,B64_9',
      duration: 6,
      resolution: '768P',
    });
    expect(calls[1].url).toBe('https://api.minimaxi.com/v1/query/video_generation?task_id=mm-1');
    expect(calls[3].url).toBe('https://api.minimaxi.com/v1/files/retrieve?file_id=f-77');
    expect(outputs).toEqual([{ kind: 'video', data: { url: 'https://cdn.minimax/v.mp4' }, seed: 3 }]);
  });

  it('non-zero base_resp.status_code on submit becomes TerminalError', async () => {
    mockFetch([json({ base_resp: { status_code: 1004, status_msg: 'API key 无效' } })]);
    const ctx = makeCtx({ params: { pollIntervalMs: 1 } });
    const err = await minimaxVideoAdapter.execute({ prompt: 'x' }, ctx, signal(), noProgress).catch((e) => e);
    expect(err).toBeInstanceOf(TerminalError);
    expect(err.message).toContain('API key 无效');
  });

  it('Fail status becomes TerminalError', async () => {
    mockFetch([
      json({ task_id: 'mm-2', base_resp: { status_code: 0, status_msg: 'success' } }),
      json({ task_id: 'mm-2', status: 'Fail', base_resp: { status_code: 0, status_msg: '视频生成失败' } }),
    ]);
    const ctx = makeCtx({ params: { pollIntervalMs: 1 } });
    const err = await minimaxVideoAdapter.execute({ prompt: 'x' }, ctx, signal(), noProgress).catch((e) => e);
    expect(err).toBeInstanceOf(TerminalError);
    expect(err.message).toContain('视频生成失败');
  });
});

describe('volcengineVideoAdapter', () => {
  const fast: DeclarativeAdapter = { ...volcengineVideoAdapter, pollIntervalMs: 1 };

  it('submits command-flag text + first_frame image and polls to video_url', async () => {
    const calls = mockFetch([
      json({ id: 'cgt-2026-xyz' }),
      json({ id: 'cgt-2026-xyz', status: 'running' }),
      json({ id: 'cgt-2026-xyz', status: 'succeeded', content: { video_url: 'https://ark.example/v.mp4' } }),
    ]);
    const ctx = makeCtx({ params: { resolution: '1080p' } });
    const outputs = await runAdapter(
      fast,
      { prompt: '雪山', duration: 5, refAssetIds: [2] },
      ctx,
      signal(),
      noProgress,
    );

    expect(calls[0].url).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks');
    expect(calls[0].headers.authorization).toBe('Bearer sk-test');
    const content = calls[0].body.content;
    expect(content[0].type).toBe('text');
    expect(content[0].text).toContain('雪山');
    expect(content[0].text).toContain('--resolution 1080p');
    expect(content[0].text).toContain('--duration 5');
    expect(content[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,B64_2' },
      role: 'first_frame',
    });
    expect(calls[1].url).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/cgt-2026-xyz');
    expect(outputs).toEqual([{ kind: 'video', data: { url: 'https://ark.example/v.mp4' } }]);
  });

  it('failed poll surfaces error.message as TerminalError', async () => {
    mockFetch([
      json({ id: 'cgt-1' }),
      json({ id: 'cgt-1', status: 'failed', error: { code: 'QuotaExceeded', message: '配额不足' } }),
    ]);
    const err = await runAdapter(fast, { prompt: 'x' }, makeCtx(), signal(), noProgress).catch((e) => e);
    expect(err).toBeInstanceOf(TerminalError);
    expect(err.message).toContain('配额不足');
  });
});
