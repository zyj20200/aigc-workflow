import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { initDb, closeDb, db, schema } from '../src/db/index.js';
import { chatCompletion, chatCompletionsUrl, openaiChatAdapter } from '../src/providers/adapters/openai-chat.js';
import { llmRoutes } from '../src/routes/llm.js';
import type { ResolvedModelConfig } from '../src/providers/types.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function chatFixture(content: string) {
  return {
    id: 'chatcmpl-123',
    object: 'chat.completion',
    model: 'gpt-x',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  };
}

function makeModel(baseUrl: string): ResolvedModelConfig {
  return {
    id: 1,
    kind: 'text',
    name: '测试文本模型',
    protocol: 'openai-chat',
    baseUrl,
    apiKey: 'sk-test-key',
    model: 'gpt-x',
    params: {},
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('chatCompletionsUrl', () => {
  it('appends /chat/completions and strips trailing slashes', () => {
    expect(chatCompletionsUrl('https://api.example.com/v1')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(chatCompletionsUrl('https://api.example.com/v1/')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(chatCompletionsUrl('https://api.example.com/v1//')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });

  it('keeps url as-is when it already ends with /chat/completions', () => {
    expect(chatCompletionsUrl('https://api.example.com/v1/chat/completions')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(chatCompletionsUrl('https://api.example.com/v1/chat/completions/')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });
});

describe('chatCompletion', () => {
  it('POSTs to normalized url with Bearer auth and parses content', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(chatFixture('你好，世界')));
    vi.stubGlobal('fetch', fetchMock);

    const model = makeModel('https://api.example.com/v1/');
    const messages = [
      { role: 'system' as const, content: 'sys' },
      { role: 'user' as const, content: 'hi' },
    ];
    const out = await chatCompletion(model, messages, new AbortController().signal);
    expect(out).toBe('你好，世界');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk-test-key');
    expect(headers['content-type']).toBe('application/json');
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({ model: 'gpt-x', messages });
  });

  it('uses baseUrl as-is when it already ends with /chat/completions', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(chatFixture('ok')));
    vi.stubGlobal('fetch', fetchMock);

    const model = makeModel('https://proxy.example.com/openai/chat/completions');
    await chatCompletion(model, [{ role: 'user', content: 'ping' }], new AbortController().signal);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(
      'https://proxy.example.com/openai/chat/completions',
    );
  });

  it('throws Chinese TerminalError when response has no content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ choices: [] })));
    const model = makeModel('https://api.example.com/v1');
    await expect(
      chatCompletion(model, [{ role: 'user', content: 'hi' }], new AbortController().signal),
    ).rejects.toThrow('文本模型未返回内容');
  });
});

describe('openaiChatAdapter', () => {
  it('execute rejects media generation', async () => {
    await expect(
      openaiChatAdapter.execute(
        {},
        { model: makeModel('https://api.example.com/v1') } as any,
        new AbortController().signal,
        () => {},
      ),
    ).rejects.toThrow('文本模型不用于媒体生成');
  });

  it('test() pings via chat completion', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(chatFixture('pong')));
    vi.stubGlobal('fetch', fetchMock);
    const res = await openaiChatAdapter.test!({
      model: makeModel('https://api.example.com/v1'),
    } as any);
    expect(res.ok).toBe(true);
    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body);
    expect(body.messages).toEqual([{ role: 'user', content: 'ping' }]);
  });
});

describe('POST /api/llm/expand', () => {
  let tmpDir: string;
  let app: ReturnType<typeof Fastify>;
  let modelId: number;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-llm-'));
    initDb(tmpDir);
    const inserted = db()
      .insert(schema.modelConfigs)
      .values({
        kind: 'text',
        name: '默认文本模型',
        protocol: 'openai-chat',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-abc',
        model: 'gpt-x',
      })
      .returning()
      .get();
    modelId = inserted.id;
    db()
      .insert(schema.settings)
      .values({ key: 'app', value: { defaultTextModelId: modelId } })
      .run();
    app = Fastify();
    await app.register(llmRoutes);
  });

  afterEach(async () => {
    await app.close();
    closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('expands text via default text model from settings', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(chatFixture('一段扩写后的详细提示词')));
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: '一只猫', mode: 'expand' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: '一段扩写后的详细提示词' });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('gpt-x');
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('扩写');
    expect(body.messages[1]).toEqual({ role: 'user', content: '一只猫' });
  });

  it('translate mode sends translation system prompt with explicit modelConfigId', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(chatFixture('a cat')));
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: '一只猫', mode: 'translate', modelConfigId: modelId },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().text).toBe('a cat');
    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body);
    expect(body.messages[0].content).toContain('翻译');
  });

  it('custom mode builds system prompt from instruction and returns processed text', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(chatFixture('悬疑风格的改写结果')));
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: '一只猫', mode: 'custom', instruction: '改写成悬疑风格' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: '悬疑风格的改写结果' });

    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('改写成悬疑风格');
    expect(body.messages[1]).toEqual({ role: 'user', content: '一只猫' });
  });

  it('returns 400 on custom mode without instruction', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: '一只猫', mode: 'custom' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('自定义指令不能为空');
  });

  it('returns 400 on custom mode with blank instruction', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: '一只猫', mode: 'custom', instruction: '   ' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('自定义指令不能为空');
  });

  it('returns 400 on empty/blank text', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: '   ', mode: 'expand' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('文本不能为空');
  });

  it('returns 400 on invalid mode', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: 'hi', mode: 'summarize' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('参数错误');
  });

  it('returns 500 with Chinese error when no default text model configured', async () => {
    db().delete(schema.settings).run();
    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: '一只猫', mode: 'expand' },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toBe('未配置默认文本模型');
  });

  it('returns 500 when upstream LLM fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { message: 'invalid api key' } }, 401)),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/llm/expand',
      payload: { text: '一只猫', mode: 'expand' },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toContain('HTTP 401');
  });
});
