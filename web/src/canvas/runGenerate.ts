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

/** 图片比例 → 具体尺寸 */
export const RATIO_SIZES: Record<string, { width: number; height: number }> = {
  '1:1': { width: 1024, height: 1024 },
  '4:3': { width: 1152, height: 864 },
  '3:4': { width: 864, height: 1152 },
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
};

/**
 * 媒体节点的就地生成（libtv 产出位模式）：
 * 空节点 → 首个结果填充自身，其余结果铺开为兄弟节点；
 * 已有内容的节点 → 全部结果落到新节点（不覆盖原结果）。
 * 新节点继承生成参数并直连相同上游，可继续调参迭代。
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
    input.count = Math.min(4, Math.max(1, data.genCount ?? 1));
    const size = RATIO_SIZES[data.genRatio ?? '1:1'] ?? RATIO_SIZES['1:1'];
    input.width = size.width;
    input.height = size.height;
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
    // 提交往返期间可能切换了画布/删除了节点：任务照常执行，结果只入资产库
    const now = useCanvasStore.getState();
    if (now.canvasId !== canvasId || !now.nodes.some((n) => n.id === nodeId)) {
      toast.info('任务已提交；当前节点已不在画布上，结果将保存到资产库');
      return;
    }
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
      st.updateNodeData(nodeId, { genStatus: 'idle', genTaskId: undefined, genProgress: undefined });
      return;
    }
    if (task.status !== 'succeeded' || handledSucceeded.has(task.id)) return;
    handledSucceeded.add(task.id);
    const assets = (
      await Promise.all(
        task.resultAssetIds.map((id) => api.get<AssetDTO>(`/api/assets/${id}`).catch(() => null)),
      )
    ).filter((a): a is AssetDTO => a != null);
    const st2 = useCanvasStore.getState();
    const target = st2.nodes.find((n) => n.id === nodeId);
    if (st2.canvasId !== Number(m[1]) || !target) {
      handledSucceeded.delete(task.id);
      return;
    }
    if (!assets.length) {
      st2.updateNodeData(nodeId, { genStatus: 'failed', genError: '结果资产获取失败' });
      return;
    }

    const tdata = target.data as MediaNodeData;
    const fillOf = (a: AssetDTO) => ({
      assetId: a.id,
      url: a.url,
      thumbUrl: a.thumbUrl ?? undefined,
      ...(node.type === 'video' ? { duration: a.duration ?? undefined } : {}),
    });

    // 节点为空 → 首个结果填充自身；已有内容（再次生成）→ 全部结果落新节点，不覆盖
    let rest = assets;
    if (tdata.assetId == null) {
      st2.updateNodeData(nodeId, { ...fillOf(assets[0]), genStatus: 'idle', genTaskId: undefined, genProgress: undefined, genError: undefined });
      rest = assets.slice(1);
    } else {
      st2.updateNodeData(nodeId, { genStatus: 'idle', genTaskId: undefined, genProgress: undefined, genError: undefined });
    }

    // 其余结果铺开为兄弟节点：继承生成参数、直连相同上游
    if (rest.length) {
      const s = useCanvasStore.getState();
      const incoming = s.edges.filter((e) => e.target === nodeId).map((e) => e.source);
      const height = (target as any).measured?.height ?? 200;
      const inheritedParams = {
        genPrompt: tdata.genPrompt,
        genModelId: tdata.genModelId,
        genDuration: tdata.genDuration,
        genRatio: tdata.genRatio,
        genCount: tdata.genCount,
      };
      rest.forEach((a, i) => {
        const nid = s.addNode(
          node.type as 'image' | 'video',
          { x: target.position.x, y: target.position.y + height + 60 + i * (height + 60) },
          { ...fillOf(a), ...inheritedParams },
        );
        for (const src of incoming) s.link(src, nid);
      });
    }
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
      // 就地生成：genTaskId 尚未被消费（成功后会清除）→ 补放
      if (mdata.genTaskId !== task.id) continue;
    } else {
      const data = node.data as GenerateNodeData;
      if (data.taskId !== task.id || data.status === 'succeeded') continue;
    }
    await handleTaskUpdate(task);
  }
}
