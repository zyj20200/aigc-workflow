export type ModelKind = 'text' | 'image' | 'video';
export type TaskType = 't2i' | 'i2i' | 't2v' | 'i2v' | 'v2v' | 'assemble';
export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export type TaskOrigin = 'workbench' | 'canvas' | 'pipeline';

export interface ComfyTemplate {
  /** ComfyUI API-format graph JSON */
  workflow: Record<string, any>;
  /** 注入点: workflow[nodeId].inputs[field] = value */
  inputs: {
    key: 'prompt' | 'negativePrompt' | 'image' | 'video' | 'seed' | 'width' | 'height' | 'duration' | string;
    nodeId: string;
    field: string;
  }[];
  /** 缺省自动找 SaveImage/SaveVideo/VHS 节点 */
  outputNodeId?: string;
}

export interface ModelConfigDTO {
  id: number;
  kind: ModelKind;
  name: string;
  protocol: string;
  baseUrl: string;
  /** GET 时脱敏 */
  apiKey: string;
  /** 模型名，如 'wan2.2-t2v-plus' */
  model: string;
  /** 默认参数 & 能力：maxDuration, sizes[], concurrency... */
  params: Record<string, unknown>;
  /** 仅 comfyui-* 协议 */
  comfyTemplate?: ComfyTemplate | null;
  enabled: boolean;
  sort: number;
}

export interface GenerateInput {
  prompt?: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  aspectRatio?: string;
  duration?: number;
  seed?: number;
  /** count 仅图片, 1-4 */
  count?: number;
  /** i2i 参考图 / i2v 首帧 / v2v 输入视频（资产 id） */
  refAssetIds?: number[];
  /** i2v 尾帧参考（可选，续接用） */
  tailAssetId?: number;
  extra?: Record<string, unknown>;
}

export interface TaskDTO {
  id: number;
  type: TaskType;
  status: TaskStatus;
  origin: TaskOrigin;
  /** canvas:<canvasId>:<nodeId> | shot:<projectId>:<shotId> */
  originRef?: string | null;
  parentId?: number | null;
  modelConfigId?: number | null;
  modelName?: string;
  input: GenerateInput;
  /** 0-100 */
  progress: number;
  error?: string | null;
  resultAssetIds: number[];
  createdAt: number;
  startedAt?: number | null;
  finishedAt?: number | null;
}

export interface AssetDTO {
  id: number;
  kind: 'image' | 'video' | 'audio';
  url: string;
  thumbUrl?: string | null;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  size: number;
  sourceTaskId?: number | null;
  favorite: boolean;
  createdAt: number;
  meta: {
    prompt?: string;
    negativePrompt?: string;
    seed?: number;
    modelName?: string;
    protocol?: string;
    taskType?: TaskType;
  } & Record<string, unknown>;
}

export interface ShotDTO {
  /** nanoid */
  id: string;
  prompt: string;
  /** 秒, 1-15 */
  duration: number;
  mode: 't2v' | 'i2v';
  /** i2v 首帧 */
  firstFrameAssetId?: number | null;
  /** 尾帧续接开关（默认 true） */
  chainTail: boolean;
  /** 覆盖项目默认 */
  modelConfigId?: number | null;
  /** 最近一次生成任务 */
  taskId?: number | null;
  candidateAssetIds: number[];
  selectedAssetId?: number | null;
}

export interface VideoProjectDTO {
  id: number;
  name: string;
  idea: string;
  style: string;
  targetDuration: number;
  /** LLM 生成或手写的剧本文本 */
  script: string;
  shots: ShotDTO[];
  assemble: {
    transition: 'cut' | 'xfade' | 'fadeblack';
    transitionDuration: number;
    musicAssetId?: number | null;
    width: number;
    height: number;
    fps: number;
  };
  defaultVideoModelId?: number | null;
  defaultImageModelId?: number | null;
  finalAssetId?: number | null;
  updatedAt: number;
}

export interface CanvasDTO {
  id: number;
  name: string;
  doc: { nodes: any[]; edges: any[] };
  updatedAt: number;
}

export interface SettingsDTO {
  defaultTextModelId?: number | null;
  defaultImageModelId?: number | null;
  defaultVideoModelId?: number | null;
  /** default 4 */
  maxGlobalConcurrency: number;
}

export interface SseTaskEvent {
  type: 'task.updated';
  task: TaskDTO;
}
