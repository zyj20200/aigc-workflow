import { and, eq } from 'drizzle-orm';
import { db, schema } from './db/index.js';

type Insert = typeof schema.modelConfigs.$inferInsert;

/**
 * 首次启动播种：model_configs 为空时插入可用的 mock 模型 +
 * 每个真实协议一条「已停用」的示例配置（baseUrl 为占位默认值，需用户自行填写密钥后启用）。
 * 幂等：表非空时不重复插入。
 */
export function seedIfEmpty(): void {
  const empty = db().select({ id: schema.modelConfigs.id }).from(schema.modelConfigs).limit(1).all().length === 0;
  if (empty) {
    const rows: Insert[] = [
      { kind: 'image', name: 'Mock 图片模型', protocol: 'mock', enabled: true, sort: 0, params: {} },
      { kind: 'video', name: 'Mock 视频模型', protocol: 'mock', enabled: true, sort: 1, params: {} },
      { kind: 'text', name: 'Mock 文本模型', protocol: 'mock', enabled: true, sort: 2, params: {} },
      // —— 以下为示例配置（停用状态），baseUrl 为各提供方文档中的默认入口占位 ——
      { kind: 'text', name: 'OpenAI 兼容·文本', protocol: 'openai-chat', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', enabled: false, sort: 10, params: {} },
      { kind: 'image', name: 'OpenAI 兼容·图片', protocol: 'openai-image', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1', enabled: false, sort: 11, params: {} },
      { kind: 'image', name: 'Gemini 图片', protocol: 'gemini-image', baseUrl: 'https://generativelanguage.googleapis.com', model: 'gemini-2.0-flash-preview-image-generation', enabled: false, sort: 12, params: {} },
      { kind: 'video', name: 'Sora 视频(OpenAI)', protocol: 'openai-video', baseUrl: 'https://api.openai.com/v1', model: 'sora-2', enabled: false, sort: 13, params: {} },
      { kind: 'video', name: '阿里万相', protocol: 'dashscope-video', baseUrl: 'https://dashscope.aliyuncs.com', model: 'wan2.2-t2v-plus', enabled: false, sort: 14, params: {} },
      { kind: 'video', name: '可灵 Kling', protocol: 'kling-video', baseUrl: 'https://api-beijing.klingai.com', model: 'kling-v1-6', enabled: false, sort: 15, params: {} },
      { kind: 'video', name: '海螺 MiniMax', protocol: 'minimax-video', baseUrl: 'https://api.minimaxi.com', model: 'MiniMax-Hailuo-02', enabled: false, sort: 16, params: {} },
      { kind: 'video', name: '火山即梦', protocol: 'volcengine-video', baseUrl: 'https://visual.volcengineapi.com', model: 'jimeng_vgfm_t2v_l20', enabled: false, sort: 17, params: {} },
      { kind: 'image', name: 'ComfyUI 图片', protocol: 'comfyui-image', baseUrl: 'http://127.0.0.1:8188', enabled: false, sort: 18, params: {} },
      { kind: 'video', name: 'ComfyUI 视频', protocol: 'comfyui-video', baseUrl: 'http://127.0.0.1:8188', enabled: false, sort: 19, params: {} },
    ];
    db().insert(schema.modelConfigs).values(rows).run();
  }

  // settings 'app' 缺省时写入默认值，默认图片/视频模型指向 mock
  const existing = db().select().from(schema.settings).where(eq(schema.settings.key, 'app')).get();
  if (!existing || existing.value == null) {
    const mockImage = db()
      .select({ id: schema.modelConfigs.id })
      .from(schema.modelConfigs)
      .where(and(eq(schema.modelConfigs.protocol, 'mock'), eq(schema.modelConfigs.kind, 'image')))
      .get();
    const mockVideo = db()
      .select({ id: schema.modelConfigs.id })
      .from(schema.modelConfigs)
      .where(and(eq(schema.modelConfigs.protocol, 'mock'), eq(schema.modelConfigs.kind, 'video')))
      .get();
    const mockText = db()
      .select({ id: schema.modelConfigs.id })
      .from(schema.modelConfigs)
      .where(and(eq(schema.modelConfigs.protocol, 'mock'), eq(schema.modelConfigs.kind, 'text')))
      .get();
    const value = {
      defaultTextModelId: mockText?.id ?? null,
      defaultImageModelId: mockImage?.id ?? null,
      defaultVideoModelId: mockVideo?.id ?? null,
      maxGlobalConcurrency: 4,
    };
    db()
      .insert(schema.settings)
      .values({ key: 'app', value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value } })
      .run();
  }
}
