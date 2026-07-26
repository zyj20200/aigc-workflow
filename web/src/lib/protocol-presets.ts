/** 协议 → 中文标签，用于 Badge / Select 展示 */
export const PROTOCOL_LABELS: Record<string, string> = {
  'openai-chat': 'OpenAI 兼容对话',
  'openai-image': 'OpenAI 兼容绘图',
  'gemini-image': 'Gemini 绘图',
  'openai-video': 'Sora 风格视频',
  'dashscope-video': '阿里百炼·万相',
  'kling-video': '可灵 Kling',
  'minimax-video': '海螺 MiniMax',
  'volcengine-video': '火山方舟·即梦',
  'comfyui-image': 'ComfyUI 图片',
  'comfyui-video': 'ComfyUI 视频',
  mock: '本地演示 Mock',
};

export interface ProtocolPreset {
  baseUrl: string;
  modelPlaceholder: string;
  hint: string;
}

/** 选择协议后的预填 Base URL、模型名占位与说明 */
export const PROTOCOL_PRESETS: Record<string, ProtocolPreset> = {
  'openai-chat': {
    baseUrl: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-4o-mini',
    hint: '兼容 OpenAI Chat Completions 的任意服务均可接入（OpenAI、DeepSeek、通义、月之暗面等），Base URL 填到 /v1。',
  },
  'openai-image': {
    baseUrl: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-image-1',
    hint: '兼容 OpenAI Images API 的绘图服务，Base URL 填到 /v1。',
  },
  'gemini-image': {
    baseUrl: 'https://generativelanguage.googleapis.com',
    modelPlaceholder: 'gemini-2.5-flash-image',
    hint: 'Google Gemini 图片生成，API Key 填 Google AI Studio 的密钥。',
  },
  'openai-video': {
    baseUrl: 'https://api.openai.com/v1',
    modelPlaceholder: 'sora-2',
    hint: 'Sora 风格异步视频接口：提交后轮询任务状态直至完成。',
  },
  'dashscope-video': {
    baseUrl: 'https://dashscope.aliyuncs.com',
    modelPlaceholder: 'wan2.2-t2v-plus',
    hint: '阿里云百炼（DashScope）视频生成，API Key 填百炼控制台的 API-KEY。',
  },
  'kling-video': {
    baseUrl: 'https://api-beijing.klingai.com',
    modelPlaceholder: 'kling-v1-6',
    hint: 'API Key 填 AccessKey:SecretKey，或在参数里配 accessKey/secretKey。',
  },
  'minimax-video': {
    baseUrl: 'https://api.minimaxi.com',
    modelPlaceholder: 'MiniMax-Hailuo-02',
    hint: '海螺 MiniMax 视频生成，API Key 填 MiniMax 开放平台的密钥。',
  },
  'volcengine-video': {
    baseUrl: 'https://ark.cn-beijing.volces.com',
    modelPlaceholder: 'doubao-seedance-1-0-pro',
    hint: '火山方舟即梦 / Seedance 视频生成，API Key 填方舟控制台的 API Key。',
  },
  'comfyui-image': {
    baseUrl: 'http://127.0.0.1:8188',
    modelPlaceholder: '由工作流决定，可留空',
    hint: '本地 ComfyUI 服务，无需 API Key。粘贴 API 格式的工作流 JSON，并在注入点映射中指定提示词、种子等写入哪个节点的哪个字段。',
  },
  'comfyui-video': {
    baseUrl: 'http://127.0.0.1:8188',
    modelPlaceholder: '由工作流决定，可留空',
    hint: '本地 ComfyUI 服务，无需 API Key。粘贴 API 格式的工作流 JSON，并在注入点映射中指定提示词、种子等写入哪个节点的哪个字段。',
  },
  mock: {
    baseUrl: '',
    modelPlaceholder: 'mock',
    hint: '不调用任何外部服务，直接生成占位结果，用于本地演示与流程联调。',
  },
};
