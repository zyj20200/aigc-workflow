import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ComfyTemplate } from '@aigc/shared';

// TMP_DIR 依赖 DATA_DIR 环境变量，必须先设置再动态 import
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-comfy-'));
process.env.DATA_DIR = tmpDir;

const { comfyuiImageAdapter, comfyuiVideoAdapter } = await import(
  '../src/providers/adapters/comfyui.js'
);
const { TerminalError } = await import('../src/providers/types.js');
const { ensureDirs } = await import('../src/config.js');
type AdapterCtx = import('../src/providers/types.js').AdapterCtx;

ensureDirs();

// 参考图/参考视频占位文件
const refImagePath = path.join(tmpDir, 'ref-input.png');
fs.writeFileSync(refImagePath, Buffer.from('fake-png-bytes'));

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const BASE = 'http://127.0.0.1:8188';

function makeTemplate(overrides: Partial<ComfyTemplate> = {}): ComfyTemplate {
  return {
    workflow: {
      '1': { class_type: 'CLIPTextEncode', inputs: { text: 'PLACEHOLDER', clip: ['4', 1] } },
      '2': { class_type: 'EmptyLatentImage', inputs: { width: 64, height: 64, batch_size: 1 } },
      '3': {
        class_type: 'KSampler',
        inputs: { seed: 0, steps: 20, cfg: 7, positive: ['1', 0], latent_image: ['2', 0] },
      },
      '5': { class_type: 'LoadImage', inputs: { image: 'placeholder.png' } },
      '9': { class_type: 'SaveImage', inputs: { images: ['3', 0], filename_prefix: 'out' } },
    },
    inputs: [
      { key: 'prompt', nodeId: '1', field: 'text' },
      { key: 'seed', nodeId: '3', field: 'seed' },
      { key: 'width', nodeId: '2', field: 'width' },
      { key: 'image', nodeId: '5', field: 'image' },
    ],
    ...overrides,
  };
}

function makeCtx(template: ComfyTemplate | null, apiKey = ''): AdapterCtx {
  return {
    model: {
      id: 1,
      kind: 'image',
      name: 'Comfy 测试',
      protocol: 'comfyui-image',
      baseUrl: `${BASE}/`, // 故意带尾部斜杠，验证归一化
      apiKey,
      model: '',
      params: {},
      comfyTemplate: template,
    },
    loadAssetAsBase64: async () => ({ base64: '', mime: 'image/png' }),
    loadAssetAsPath: async () => refImagePath,
  };
}

function jsonRes(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type Recorded = { url: string; init: RequestInit | undefined };

/** 按 URL 分发的 fetch mock，记录调用顺序 */
function installFetch(handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>) {
  const calls: Recorded[] = [];
  const fn = vi.fn(async (input: any, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('comfyui adapter', () => {
  it('缺少模板时抛出 TerminalError', async () => {
    const ctx = makeCtx(null);
    const p = comfyuiImageAdapter.execute(
      { prompt: '测试' },
      ctx,
      new AbortController().signal,
      () => {},
    );
    await expect(p).rejects.toThrow(TerminalError);
    await expect(
      comfyuiVideoAdapter.execute({ prompt: '测试' }, ctx, new AbortController().signal, () => {}),
    ).rejects.toThrow(/请先在模型配置中粘贴 ComfyUI workflow 模板/);
  });

  it(
    '完整流程：上传→提交(注入)→轮询→下载，并保持无关节点不变',
    async () => {
      let historyHits = 0;
      const viewBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
      const { calls } = installFetch((url) => {
        if (url === `${BASE}/upload/image`) {
          return jsonRes({ name: 'ref-input.png', subfolder: '', type: 'input' });
        }
        if (url === `${BASE}/prompt`) {
          return jsonRes({ prompt_id: 'abc123', number: 1, node_errors: {} });
        }
        if (url === `${BASE}/history/abc123`) {
          historyHits++;
          if (historyHits === 1) return jsonRes({}); // 仍在执行
          return jsonRes({
            abc123: {
              status: { status_str: 'success', completed: true, messages: [] },
              outputs: {
                '9': {
                  images: [{ filename: 'ComfyUI_0001.png', subfolder: 'sub', type: 'output' }],
                },
              },
            },
          });
        }
        if (url === `${BASE}/queue`) {
          return jsonRes({ queue_running: [], queue_pending: [[0, 'abc123', {}]] });
        }
        if (url.startsWith(`${BASE}/view?`)) {
          return new Response(new Uint8Array(viewBytes), { status: 200 });
        }
        throw new Error(`意外的请求: ${url}`);
      });

      const template = makeTemplate();
      const templateSnapshot = JSON.parse(JSON.stringify(template.workflow));
      const ctx = makeCtx(template, 'sk-test');
      const progress: number[] = [];
      const outputs = await comfyuiImageAdapter.execute(
        { prompt: '一只猫', seed: 42, width: 512, refAssetIds: [7] },
        ctx,
        new AbortController().signal,
        (p) => progress.push(p),
      );

      // 请求顺序
      expect(calls.map((c) => c.url.replace(/\?.*$/, ''))).toEqual([
        `${BASE}/upload/image`,
        `${BASE}/prompt`,
        `${BASE}/history/abc123`,
        `${BASE}/queue`,
        `${BASE}/history/abc123`,
        `${BASE}/view`,
      ]);

      // 上传请求：multipart 表单，image 字段带文件名，overwrite=true
      const upload = calls[0];
      expect(upload.init?.method).toBe('POST');
      const form = upload.init?.body as FormData;
      expect(form).toBeInstanceOf(FormData);
      expect(form.get('overwrite')).toBe('true');
      const file = form.get('image') as File;
      expect(file).toBeTruthy();
      expect(file.name).toBe('ref-input.png');
      // 鉴权头
      expect((upload.init?.headers as Record<string, string>).authorization).toBe('Bearer sk-test');

      // 提交请求：注入结果
      const submit = calls[1];
      expect(submit.init?.method).toBe('POST');
      expect((submit.init?.headers as Record<string, string>).authorization).toBe('Bearer sk-test');
      const body = JSON.parse(String(submit.init?.body));
      expect(typeof body.client_id).toBe('string');
      const wf = body.prompt;
      expect(wf['1'].inputs.text).toBe('一只猫');
      expect(wf['3'].inputs.seed).toBe(42);
      expect(wf['2'].inputs.width).toBe(512);
      expect(wf['5'].inputs.image).toBe('ref-input.png');
      // 未映射字段与其他节点保持原样
      expect(wf['3'].inputs.steps).toBe(20);
      expect(wf['2'].inputs.height).toBe(64);
      expect(wf['9']).toEqual(templateSnapshot['9']);
      // 模板本体未被污染
      expect(template.workflow['1'].inputs.text).toBe('PLACEHOLDER');
      expect(template.workflow['3'].inputs.seed).toBe(0);

      // 下载 URL 参数
      const viewUrl = new URL(calls[5].url);
      expect(viewUrl.searchParams.get('filename')).toBe('ComfyUI_0001.png');
      expect(viewUrl.searchParams.get('subfolder')).toBe('sub');
      expect(viewUrl.searchParams.get('type')).toBe('output');

      // 结果落盘
      expect(outputs).toHaveLength(1);
      expect(outputs[0].kind).toBe('image');
      expect(outputs[0].seed).toBe(42);
      const data = outputs[0].data as { path: string };
      expect(fs.existsSync(data.path)).toBe(true);
      expect(fs.readFileSync(data.path)).toEqual(viewBytes);
      expect(data.path.endsWith('.png')).toBe(true);

      expect(progress[progress.length - 1]).toBe(100);
    },
    30_000,
  );

  it(
    '视频适配器：v2v 上传 + outputNodeId 过滤 + videos 输出',
    async () => {
      const viewBytes = Buffer.from('fake-mp4');
      const { calls } = installFetch((url) => {
        if (url === `${BASE}/upload/image`) {
          return jsonRes({ name: 'ref-input.png', subfolder: 'clips', type: 'input' });
        }
        if (url === `${BASE}/prompt`) return jsonRes({ prompt_id: 'vid1' });
        if (url === `${BASE}/history/vid1`) {
          return jsonRes({
            vid1: {
              status: { status_str: 'success', completed: true, messages: [] },
              outputs: {
                '8': { images: [{ filename: 'preview.png', subfolder: '', type: 'temp' }] },
                '9': { videos: [{ filename: 'out_0001.mp4', subfolder: '', type: 'output' }] },
              },
            },
          });
        }
        if (url.startsWith(`${BASE}/view?`)) {
          return new Response(new Uint8Array(viewBytes), { status: 200 });
        }
        throw new Error(`意外的请求: ${url}`);
      });

      const template: ComfyTemplate = {
        workflow: {
          '7': { class_type: 'VHS_LoadVideo', inputs: { video: 'placeholder.mp4' } },
          '9': { class_type: 'VHS_VideoCombine', inputs: { frame_rate: 24 } },
        },
        inputs: [
          { key: 'video', nodeId: '7', field: 'video' },
          { key: 'duration', nodeId: '9', field: 'frame_rate' },
        ],
        outputNodeId: '9',
      };
      const ctx = makeCtx(template);
      const outputs = await comfyuiVideoAdapter.execute(
        { prompt: '转场', duration: 5, refAssetIds: [3] },
        ctx,
        new AbortController().signal,
        () => {},
      );

      // 上传返回了 subfolder，注入值应为 subfolder/name
      const body = JSON.parse(String(calls[1].init?.body));
      expect(body.prompt['7'].inputs.video).toBe('clips/ref-input.png');
      expect(body.prompt['9'].inputs.frame_rate).toBe(5);
      // 未配置 apiKey 时不应有鉴权头
      expect((calls[1].init?.headers as Record<string, string>).authorization).toBeUndefined();

      // outputNodeId=9 → 只下载 videos，忽略节点 8 的预览图
      expect(calls.filter((c) => c.url.startsWith(`${BASE}/view?`))).toHaveLength(1);
      const viewUrl = new URL(calls[calls.length - 1].url);
      expect(viewUrl.searchParams.get('filename')).toBe('out_0001.mp4');

      expect(outputs).toHaveLength(1);
      expect(outputs[0].kind).toBe('video');
      const data = outputs[0].data as { path: string };
      expect(data.path.endsWith('.mp4')).toBe(true);
      expect(fs.readFileSync(data.path)).toEqual(viewBytes);
    },
    30_000,
  );

  it(
    '提交返回 error/node_errors 时抛出 TerminalError 并带上详情',
    async () => {
      installFetch((url) => {
        if (url === `${BASE}/prompt`) {
          return jsonRes(
            {
              error: { type: 'invalid_prompt', message: 'invalid prompt' },
              node_errors: { '3': { errors: [{ message: 'seed 超出范围' }] } },
            },
            400,
          );
        }
        throw new Error(`意外的请求: ${url}`);
      });
      const template = makeTemplate({ inputs: [{ key: 'prompt', nodeId: '1', field: 'text' }] });
      const p = comfyuiImageAdapter.execute(
        { prompt: '坏参数' },
        makeCtx(template),
        new AbortController().signal,
        () => {},
      );
      await expect(p).rejects.toThrow(TerminalError);
      await expect(
        comfyuiImageAdapter.execute(
          { prompt: '坏参数' },
          makeCtx(template),
          new AbortController().signal,
          () => {},
        ),
      ).rejects.toThrow(/invalid prompt.*节点错误/s);
    },
    30_000,
  );

  it(
    '执行阶段报错：history status_str=error 收集 exception_message',
    async () => {
      installFetch((url) => {
        if (url === `${BASE}/prompt`) return jsonRes({ prompt_id: 'err1' });
        if (url === `${BASE}/history/err1`) {
          return jsonRes({
            err1: {
              status: {
                status_str: 'error',
                completed: false,
                messages: [
                  ['execution_start', { prompt_id: 'err1' }],
                  ['execution_error', { node_id: '3', exception_message: 'CUDA out of memory' }],
                ],
              },
              outputs: {},
            },
          });
        }
        throw new Error(`意外的请求: ${url}`);
      });
      const template = makeTemplate({ inputs: [{ key: 'prompt', nodeId: '1', field: 'text' }] });
      const p = comfyuiImageAdapter.execute(
        { prompt: '爆显存' },
        makeCtx(template),
        new AbortController().signal,
        () => {},
      );
      await expect(p).rejects.toThrow(/ComfyUI 执行失败.*CUDA out of memory/);
    },
    30_000,
  );

  it('模板注入点指向不存在的节点时抛出 TerminalError', async () => {
    installFetch(() => {
      throw new Error('不应发起任何请求');
    });
    const template = makeTemplate({ inputs: [{ key: 'prompt', nodeId: '404', field: 'text' }] });
    const p = comfyuiImageAdapter.execute(
      { prompt: '测试' },
      makeCtx(template),
      new AbortController().signal,
      () => {},
    );
    await expect(p).rejects.toThrow(/不存在节点 404/);
  });
});
