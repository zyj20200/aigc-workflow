import { describe, it, expect, vi, afterEach } from 'vitest';
import { openaiImageAdapter } from '../src/providers/adapters/openai-image.js';
import { geminiImageAdapter } from '../src/providers/adapters/gemini-image.js';
import { TerminalError, type AdapterCtx, type HttpRequestSpec } from '../src/providers/types.js';
import { runAdapter } from '../src/providers/executor.js';
import type { GenerateInput } from '@aigc/shared';

function makeCtx(model: Partial<AdapterCtx['model']> = {}): AdapterCtx {
  return {
    model: {
      id: 1,
      kind: 'image',
      name: '测试模型',
      protocol: 'openai-image',
      baseUrl: 'https://api.example.com/v1/',
      apiKey: 'sk-test-key',
      model: 'gpt-image-1',
      params: {},
      ...model,
    },
    loadAssetAsBase64: vi.fn(async () => ({ base64: 'RkFLRUJBU0U2NA==', mime: 'image/jpeg' })),
    loadAssetAsPath: vi.fn(async () => '/tmp/fake.png'),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('openaiImageAdapter', () => {
  it('buildSubmit builds exact t2i request (trailing slash normalized)', async () => {
    const ctx = makeCtx();
    const spec = (await openaiImageAdapter.buildSubmit(
      { prompt: '一只猫', width: 512, height: 768, count: 2 },
      ctx,
    )) as HttpRequestSpec;
    expect(spec.url).toBe('https://api.example.com/v1/images/generations');
    expect(spec.method).toBe('POST');
    expect(spec.headers).toEqual({ authorization: 'Bearer sk-test-key' });
    expect(spec.body).toEqual({
      model: 'gpt-image-1',
      prompt: '一只猫',
      n: 2,
      size: '512x768',
      response_format: 'b64_json',
    });
  });

  it('buildSubmit falls back to params.size then 1024x1024', async () => {
    const withParam = (await openaiImageAdapter.buildSubmit(
      { prompt: 'x' },
      makeCtx({ params: { size: '1536x1024' } }),
    )) as HttpRequestSpec;
    expect((withParam.body as any).size).toBe('1536x1024');
    expect((withParam.body as any).n).toBe(1);

    const noParam = (await openaiImageAdapter.buildSubmit({ prompt: 'x' }, makeCtx())) as HttpRequestSpec;
    expect((noParam.body as any).size).toBe('1024x1024');
  });

  it('buildSubmit omits response_format when params.noResponseFormat is set', async () => {
    const spec = (await openaiImageAdapter.buildSubmit(
      { prompt: 'x' },
      makeCtx({ params: { noResponseFormat: true } }),
    )) as HttpRequestSpec;
    expect(spec.body).not.toHaveProperty('response_format');
  });

  it('buildSubmit throws TerminalError for i2i (refAssetIds present)', () => {
    expect(() =>
      openaiImageAdapter.buildSubmit({ prompt: 'x', refAssetIds: [7] }, makeCtx()),
    ).toThrow(TerminalError);
    expect(() =>
      openaiImageAdapter.buildSubmit({ prompt: 'x', refAssetIds: [7] }, makeCtx()),
    ).toThrow('该协议不支持图生图');
  });

  it('parseSubmit parses b64_json fixture', () => {
    const fixture = {
      created: 1720000000,
      data: [
        { b64_json: 'aW1hZ2Ux', revised_prompt: 'a fluffy cat sitting on a sofa' },
        { b64_json: 'aW1hZ2Uy' },
      ],
    };
    const result = openaiImageAdapter.parseSubmit(fixture);
    expect(result.taskId).toBeUndefined();
    expect(result.outputs).toEqual([
      { kind: 'image', data: { base64: 'aW1hZ2Ux', mime: 'image/png' } },
      { kind: 'image', data: { base64: 'aW1hZ2Uy', mime: 'image/png' } },
    ]);
  });

  it('parseSubmit parses url fixture', () => {
    const fixture = {
      created: 1720000000,
      data: [{ url: 'https://oaidalleapiprodscus.blob.core.windows.net/private/img-abc.png?sig=xyz' }],
    };
    const result = openaiImageAdapter.parseSubmit(fixture);
    expect(result.outputs).toEqual([
      {
        kind: 'image',
        data: { url: 'https://oaidalleapiprodscus.blob.core.windows.net/private/img-abc.png?sig=xyz' },
      },
    ]);
  });

  it('parseSubmit throws on missing data array', () => {
    expect(() => openaiImageAdapter.parseSubmit({ error: { message: 'bad key' } })).toThrow();
  });

  it('runAdapter end-to-end sends correct HTTP request and parses response', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ created: 1, data: [{ b64_json: 'ZG9uZQ==' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const input: GenerateInput = { prompt: 'sunset', count: 1 };
    const outputs = await runAdapter(
      openaiImageAdapter,
      input,
      makeCtx(),
      new AbortController().signal,
      () => {},
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/images/generations');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-test-key');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'gpt-image-1',
      prompt: 'sunset',
      n: 1,
      size: '1024x1024',
      response_format: 'b64_json',
    });
    expect(outputs).toEqual([{ kind: 'image', data: { base64: 'ZG9uZQ==', mime: 'image/png' } }]);
  });
});

describe('geminiImageAdapter', () => {
  const geminiCtx = (model: Partial<AdapterCtx['model']> = {}) =>
    makeCtx({ protocol: 'gemini-image', baseUrl: '', apiKey: 'goog-key', model: 'gemini-2.5-flash-image', ...model });

  it('buildSubmit builds exact t2i request with default base url and negative prompt appended', async () => {
    const spec = (await geminiImageAdapter.buildSubmit(
      { prompt: '一座雪山', negativePrompt: '模糊' },
      geminiCtx(),
    )) as HttpRequestSpec;
    expect(spec.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent',
    );
    expect(spec.method).toBe('POST');
    expect(spec.headers).toEqual({ 'x-goog-api-key': 'goog-key' });
    expect(spec.body).toEqual({
      contents: [{ parts: [{ text: '一座雪山\n避免: 模糊' }] }],
      generationConfig: { responseModalities: ['IMAGE'] },
    });
  });

  it('buildSubmit keeps existing /v1beta in custom base url and normalizes trailing slash', async () => {
    const spec = (await geminiImageAdapter.buildSubmit(
      { prompt: 'x' },
      geminiCtx({ baseUrl: 'https://proxy.example.com/v1beta/' }),
    )) as HttpRequestSpec;
    expect(spec.url).toBe('https://proxy.example.com/v1beta/models/gemini-2.5-flash-image:generateContent');

    const spec2 = (await geminiImageAdapter.buildSubmit(
      { prompt: 'x' },
      geminiCtx({ baseUrl: 'https://proxy.example.com' }),
    )) as HttpRequestSpec;
    expect(spec2.url).toBe('https://proxy.example.com/v1beta/models/gemini-2.5-flash-image:generateContent');
  });

  it('buildSubmit i2i includes inline_data parts from loadAssetAsBase64', async () => {
    const ctx = geminiCtx();
    const spec = (await geminiImageAdapter.buildSubmit(
      { prompt: '改成夜景', refAssetIds: [42] },
      ctx,
    )) as HttpRequestSpec;
    expect(ctx.loadAssetAsBase64).toHaveBeenCalledWith(42);
    expect((spec.body as any).contents[0].parts).toEqual([
      { text: '改成夜景' },
      { inline_data: { mime_type: 'image/jpeg', data: 'RkFLRUJBU0U2NA==' } },
    ]);
  });

  it('parseSubmit parses camelCase inlineData fixture', () => {
    const fixture = {
      candidates: [
        {
          content: {
            parts: [
              { text: 'Here is your generated image:' },
              { inlineData: { mimeType: 'image/png', data: 'Z2VtaW5pcG5n' } },
            ],
            role: 'model',
          },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 1290, totalTokenCount: 1298 },
      modelVersion: 'gemini-2.5-flash-image',
    };
    const result = geminiImageAdapter.parseSubmit(fixture);
    expect(result.outputs).toEqual([
      { kind: 'image', data: { base64: 'Z2VtaW5pcG5n', mime: 'image/png' } },
    ]);
  });

  it('parseSubmit parses snake_case inline_data fixture (proxy variant)', () => {
    const fixture = {
      candidates: [
        {
          content: {
            parts: [{ inline_data: { mime_type: 'image/webp', data: 'c25ha2U=' } }],
            role: 'model',
          },
          finish_reason: 'STOP',
        },
      ],
    };
    const result = geminiImageAdapter.parseSubmit(fixture);
    expect(result.outputs).toEqual([
      { kind: 'image', data: { base64: 'c25ha2U=', mime: 'image/webp' } },
    ]);
  });

  it('parseSubmit throws when no image parts present', () => {
    expect(() =>
      geminiImageAdapter.parseSubmit({
        candidates: [{ content: { parts: [{ text: 'sorry, cannot generate' }], role: 'model' } }],
      }),
    ).toThrow();
    expect(() => geminiImageAdapter.parseSubmit({ promptFeedback: { blockReason: 'SAFETY' } })).toThrow();
  });

  it('runAdapter end-to-end sends x-goog-api-key header and parses inlineData', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'ZTJl' } }], role: 'model' } },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const outputs = await runAdapter(
      geminiImageAdapter,
      { prompt: 'a red bird' },
      geminiCtx(),
      new AbortController().signal,
      () => {},
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent',
    );
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('goog-key');
    expect(JSON.parse(init.body as string).contents[0].parts).toEqual([{ text: 'a red bird' }]);
    expect(outputs).toEqual([{ kind: 'image', data: { base64: 'ZTJl', mime: 'image/png' } }]);
  });
});
