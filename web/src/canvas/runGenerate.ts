import { toast } from 'sonner';
import type { AssetDTO, GenerateInput, TaskDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import {
  useCanvasStore,
  type GenerateNodeData,
  type GenerateTaskType,
  type MediaNodeData,
  type TextNodeData,
} from './store';

/** 运行一个生成节点：收集左侧连入的文本 / 图片 / 视频，校验后提交任务 */
export async function runGenerateNode(nodeId: string): Promise<void> {
  const { nodes, edges, canvasId, updateNodeData } = useCanvasStore.getState();
  const node = nodes.find((n) => n.id === nodeId);
  if (!node || node.type !== 'generate' || canvasId == null) return;
  const data = node.data as GenerateNodeData;
  if (data.status === 'running') return;
  if (data.modelConfigId == null) {
    toast.error('请先选择模型');
    return;
  }

  // 按连线顺序收集上游节点（i2i / i2v 首图 = 最先连入的图片）
  const incoming = edges.filter((e) => e.target === nodeId);
  const sources = incoming
    .map((e) => nodes.find((n) => n.id === e.source))
    .filter((n): n is NonNullable<typeof n> => n != null);

  const prompt = sources
    .filter((n) => n.type === 'text')
    .map((n) => (n.data as TextNodeData).text.trim())
    .filter(Boolean)
    .join('\n');
  const imageIds = sources
    .filter((n) => n.type === 'image' && (n.data as MediaNodeData).assetId != null)
    .map((n) => (n.data as MediaNodeData).assetId as number);
  const videoIds = sources
    .filter((n) => n.type === 'video' && (n.data as MediaNodeData).assetId != null)
    .map((n) => (n.data as MediaNodeData).assetId as number);

  let refAssetIds: number[] = [];
  switch (data.taskType) {
    case 't2i':
    case 't2v':
      if (!prompt) {
        toast.error(data.taskType === 't2i' ? '文生图需要连接一个文本节点' : '文生视频需要连接一个文本节点');
        return;
      }
      break;
    case 'i2i':
      if (!imageIds.length) {
        toast.error('图生图需要连接至少一张图片');
        return;
      }
      refAssetIds = imageIds;
      break;
    case 'i2v':
      if (!imageIds.length) {
        toast.error('图生视频需要连接一张图片');
        return;
      }
      refAssetIds = imageIds;
      break;
    case 'v2v':
      if (!videoIds.length) {
        toast.error('视频转绘需要连接一个视频节点');
        return;
      }
      refAssetIds = videoIds;
      break;
  }

  const isVideo = data.taskType === 't2v' || data.taskType === 'i2v' || data.taskType === 'v2v';
  const input: GenerateInput = {
    prompt: prompt || undefined,
    width: data.params.width,
    height: data.params.height,
  };
  if (isVideo) input.duration = data.params.duration;
  else input.count = data.params.count;
  if (data.params.seed >= 0) input.seed = data.params.seed;
  if (refAssetIds.length) input.refAssetIds = refAssetIds;

  try {
    const task = await api.post<TaskDTO>('/api/generate', {
      type: data.taskType,
      modelConfigId: data.modelConfigId,
      input,
      origin: 'canvas',
      originRef: `canvas:${canvasId}:${nodeId}`,
    });
    updateNodeData(nodeId, {
      status: 'running',
      taskId: task.id,
      progress: task.progress ?? 0,
      error: undefined,
    });
  } catch (err: any) {
    toast.error(err?.message || '生成请求失败');
  }
}

/**
 * 空媒体节点的就地生成（图片 / 视频节点均可作为产出位）：
 * 基于连入的视频/图片/文本与节点内指令，结果直接填充到该节点（不新建结果节点）。
 */
export async function runInplaceGenerate(nodeId: string): Promise<void> {
  const { nodes, edges, canvasId, updateNodeData } = useCanvasStore.getState();
  const node = nodes.find((n) => n.id === nodeId);
  if (!node || (node.type !== 'image' && node.type !== 'video') || canvasId == null) return;
  const data = node.data as MediaNodeData;
  if (data.genStatus === 'running') return;
  if (data.genModelId == null) {
    toast.error(node.type === 'video' ? '请先选择视频模型' : '请先选择图片模型');
    return;
  }

  const sources = edges
    .filter((e) => e.target === nodeId)
    .map((e) => nodes.find((n) => n.id === e.source))
    .filter((n): n is NonNullable<typeof n> => n != null);
  const upstreamText = sources
    .filter((n) => n.type === 'text')
    .map((n) => (n.data as TextNodeData).text.trim())
    .filter(Boolean)
    .join('\n');
  const imageIds = sources
    .filter((n) => n.type === 'image' && (n.data as MediaNodeData).assetId != null)
    .map((n) => (n.data as MediaNodeData).assetId as number);
  const videoIds = sources
    .filter((n) => n.type === 'video' && (n.data as MediaNodeData).assetId != null)
    .map((n) => (n.data as MediaNodeData).assetId as number);

  const prompt = [upstreamText, data.genPrompt?.trim()].filter(Boolean).join('\n');

  let type: GenerateTaskType;
  const input: GenerateInput = { prompt: prompt || undefined };
  if (node.type === 'video') {
    // 优先级：连入视频 → v2v；连入图片 → i2v；否则 t2v（需要指令）
    if (videoIds.length) {
      type = 'v2v';
      input.refAssetIds = videoIds;
    } else if (imageIds.length) {
      type = 'i2v';
      input.refAssetIds = imageIds;
    } else {
      type = 't2v';
      if (!prompt) {
        toast.error('先连入视频/图片/文本，或输入生成指令');
        return;
      }
    }
    input.duration = Math.min(15, Math.max(1, data.genDuration ?? 5));
  } else {
    if (!prompt && !imageIds.length) {
      toast.error('先连入图片/文本，或输入生成指令');
      return;
    }
    if (!prompt && imageIds.length) {
      toast.error('图生图需要一句指令（例：将背景改为雪夜）');
      return;
    }
    type = imageIds.length ? 'i2i' : 't2i';
    input.count = 1;
    if (imageIds.length) input.refAssetIds = imageIds;
  }

  try {
    const task = await api.post<TaskDTO>('/api/generate', {
      type,
      modelConfigId: data.genModelId,
      input,
      origin: 'canvas',
      originRef: `canvas:${canvasId}:${nodeId}`,
    });
    updateNodeData(nodeId, {
      genStatus: 'running',
      genTaskId: task.id,
      genProgress: task.progress ?? 0,
      genError: undefined,
    });
  } catch (err: any) {
    toast.error(err?.message || '生成请求失败');
  }
}

const handledSucceeded = new Set<number>();

/** SSE 任务事件 → 同步生成节点状态；成功后在右侧自动铺开结果节点 */
export async function handleTaskUpdate(task: TaskDTO): Promise<void> {
  if (task.origin !== 'canvas' || !task.originRef) return;
  const m = /^canvas:(\d+):(.+)$/.exec(task.originRef);
  if (!m) return;
  const st = useCanvasStore.getState();
  if (Number(m[1]) !== st.canvasId) return;
  const nodeId = m[2];
  const node = st.nodes.find(
    (n) => n.id === nodeId && (n.type === 'generate' || n.type === 'image' || n.type === 'video'),
  );
  if (!node) return;

  // 就地生成路径：图片/视频节点自身是产出位
  if (node.type === 'image' || node.type === 'video') {
    const mdata = node.data as MediaNodeData;
    if (mdata.genTaskId !== task.id) return;
    if (task.status === 'queued' || task.status === 'running') {
      st.updateNodeData(nodeId, { genStatus: 'running', genProgress: task.progress });
      return;
    }
    if (task.status === 'failed') {
      st.updateNodeData(nodeId, { genStatus: 'failed', genError: task.error || '生成失败' });
      return;
    }
    if (task.status === 'canceled') {
      st.updateNodeData(nodeId, { genStatus: 'idle', genProgress: undefined });
      return;
    }
    if (task.status !== 'succeeded' || handledSucceeded.has(task.id)) return;
    handledSucceeded.add(task.id);
    const first = task.resultAssetIds[0];
    const asset = first != null ? await api.get<AssetDTO>(`/api/assets/${first}`).catch(() => null) : null;
    const st2 = useCanvasStore.getState();
    if (st2.canvasId !== Number(m[1]) || !st2.nodes.some((n) => n.id === nodeId)) {
      handledSucceeded.delete(task.id);
      return;
    }
    if (!asset) {
      st2.updateNodeData(nodeId, { genStatus: 'failed', genError: '结果资产获取失败' });
      return;
    }
    st2.updateNodeData(nodeId, {
      assetId: asset.id,
      url: asset.url,
      thumbUrl: asset.thumbUrl ?? undefined,
      ...(node.type === 'video' ? { duration: asset.duration ?? undefined } : {}),
      genStatus: 'idle',
      genProgress: undefined,
      genError: undefined,
    });
    return;
  }

  const data = node.data as GenerateNodeData;
  if (data.taskId !== task.id) return;

  if (task.status === 'queued' || task.status === 'running') {
    st.updateNodeData(nodeId, { status: 'running', progress: task.progress });
    return;
  }
  if (task.status === 'failed') {
    st.updateNodeData(nodeId, { status: 'failed', error: task.error || '生成失败' });
    return;
  }
  if (task.status === 'canceled') {
    st.updateNodeData(nodeId, { status: 'idle', progress: undefined });
    return;
  }
  if (task.status !== 'succeeded' || handledSucceeded.has(task.id)) return;
  handledSucceeded.add(task.id);

  const assets = await Promise.all(
    task.resultAssetIds.map((id) => api.get<AssetDTO>(`/api/assets/${id}`).catch(() => null)),
  );
  // await 期间可能已切换画布或删除节点：撤销去重标记，等下次回放再处理
  const st2 = useCanvasStore.getState();
  const gnode = st2.nodes.find((n) => n.id === nodeId);
  if (st2.canvasId !== Number(m[1]) || !gnode) {
    handledSucceeded.delete(task.id);
    return;
  }
  st2.updateNodeData(nodeId, { status: 'succeeded', progress: 100 });
  const baseX = gnode.position.x + 300;
  const baseY = gnode.position.y;
  let i = 0;
  for (const a of assets) {
    if (!a || (a.kind !== 'image' && a.kind !== 'video')) continue;
    const s = useCanvasStore.getState();
    const newId = s.addNode(
      a.kind,
      { x: baseX, y: baseY + i * 220 },
      {
        assetId: a.id,
        url: a.url,
        thumbUrl: a.thumbUrl ?? undefined,
        duration: a.duration ?? undefined,
      },
    );
    s.link(nodeId, newId);
    i += 1;
  }
}

/** 画布加载后补放：追回画布未挂载期间已终结的任务（成功铺开结果节点 / 失败标红） */
export async function replayCanvasTasks(canvasId: number): Promise<void> {
  const tasks = await api.get<TaskDTO[]>('/api/tasks?origin=canvas&limit=200');
  const st = useCanvasStore.getState();
  if (st.canvasId !== canvasId) return;
  const prefix = `canvas:${canvasId}:`;
  for (const task of tasks) {
    if (!task.originRef?.startsWith(prefix)) continue;
    const nodeId = task.originRef.slice(prefix.length);
    const node = useCanvasStore
      .getState()
      .nodes.find(
        (n) => n.id === nodeId && (n.type === 'generate' || n.type === 'image' || n.type === 'video'),
      );
    if (!node) continue;
    if (node.type === 'image' || node.type === 'video') {
      const mdata = node.data as MediaNodeData;
      // 就地生成：任务已终结但结果还没落到节点上 → 补放
      if (mdata.genTaskId !== task.id || mdata.assetId != null) continue;
    } else {
      const data = node.data as GenerateNodeData;
      if (data.taskId !== task.id || data.status === 'succeeded') continue;
    }
    await handleTaskUpdate(task);
  }
}
