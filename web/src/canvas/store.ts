import { create } from 'zustand';
import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
} from '@xyflow/react';
import { toast } from 'sonner';
import { api } from '@/lib/api';

/* ---------- 节点数据契约 ---------- */

export type TextNodeData = {
  text: string;
  /** 底部生成面板：指令与文本模型选择（空 = 服务端默认模型） */
  genInstruction?: string;
  genModelId?: number | null;
  /** 用户手动拉伸后的输入框高度（px）；未设置时随内容自动增高 */
  textH?: number;
};

export type MediaNodeData = {
  assetId: number | null;
  url?: string;
  thumbUrl?: string;
  duration?: number;
  /** 就地生成（媒体节点即产出位，参考 libtv）：参数面板悬浮在选中节点下方 */
  genPrompt?: string;
  genModelId?: number | null;
  /** 视频就地生成时长（秒，1-15） */
  genDuration?: number;
  /** 图片比例（'1:1'|'4:3'|'3:4'|'16:9'|'9:16'） */
  genRatio?: string;
  /** 图片数量 1-4：首张填充本节点（空节点时），其余铺开为兄弟节点 */
  genCount?: number;
  genStatus?: 'idle' | 'running' | 'failed';
  genTaskId?: number;
  genProgress?: number;
  genError?: string;
};

export type GenerateTaskType = 't2i' | 'i2i' | 't2v' | 'i2v' | 'v2v';

export type GenerateNodeData = {
  taskType: GenerateTaskType;
  modelConfigId: number | null;
  params: { width: number; height: number; duration: number; seed: number; count: number };
  status: 'idle' | 'running' | 'succeeded' | 'failed';
  taskId?: number;
  progress?: number;
  error?: string;
};

export type TextFlowNode = Node<TextNodeData, 'text'>;
export type ImageFlowNode = Node<MediaNodeData, 'image'>;
export type VideoFlowNode = Node<MediaNodeData, 'video'>;
export type GenerateFlowNode = Node<GenerateNodeData, 'generate'>;
export type AppNode = TextFlowNode | ImageFlowNode | VideoFlowNode | GenerateFlowNode;
export type AppNodeType = NonNullable<AppNode['type']>;

export function genId(prefix = 'n'): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** 各类型节点的默认宽度（节点支持右下角拖拽调宽） */
export const DEFAULT_NODE_WIDTH: Record<AppNodeType, number> = {
  text: 200,
  image: 170,
  video: 170,
  generate: 240,
};

export function defaultNodeData(type: AppNodeType): AppNode['data'] {
  switch (type) {
    case 'text':
      return { text: '' };
    case 'image':
    case 'video':
      return { assetId: null };
    case 'generate':
      return {
        taskType: 't2i',
        modelConfigId: null,
        params: { width: 1024, height: 1024, duration: 5, seed: -1, count: 1 },
        status: 'idle',
      };
  }
}

/* ---------- Store ---------- */

interface CanvasState {
  canvasId: number | null;
  name: string;
  nodes: AppNode[];
  edges: Edge[];
  /** 节点拖动中：隐藏选中工具栏与参数面板 */
  dragging: boolean;
  setDragging: (v: boolean) => void;
  setAll: (canvasId: number | null, name: string, nodes: AppNode[], edges: Edge[]) => void;
  onNodesChange: (changes: NodeChange<AppNode>[]) => void;
  onEdgesChange: (changes: EdgeChange[]) => void;
  onConnect: (connection: Connection) => void;
  addNode: (type: AppNodeType, position: { x: number; y: number }, data: Record<string, unknown>) => string;
  /** 程序化连线（生成节点 → 结果节点） */
  link: (source: string, target: string) => void;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
  setNodeWidth: (id: string, width: number) => void;
  removeSelected: () => void;
  pasteClipboard: (srcNodes: AppNode[], srcEdges: Edge[]) => void;
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  canvasId: null,
  name: '',
  nodes: [],
  edges: [],
  dragging: false,
  setDragging: (v) => set({ dragging: v }),

  setAll: (canvasId, name, nodes, edges) => {
    cancelPendingSave();
    clearHistory();
    // 重载时把遗留的 running 态复位（SSE 进度事件到达后自动恢复）；旧画布节点补默认宽度
    const normalized = nodes.map((raw) => {
      let n = raw;
      if (n.type === 'generate' && n.data.status === 'running') {
        n = { ...n, data: { ...n.data, status: 'idle' } } as AppNode;
      }
      // 媒体节点的就地生成同样复位（保留 genTaskId，重放可继续补结果）
      if ((n.type === 'image' || n.type === 'video') && (n.data as MediaNodeData).genStatus === 'running') {
        n = { ...n, data: { ...n.data, genStatus: 'idle' } } as AppNode;
      }
      if (n.width == null && n.type) {
        n = { ...n, width: DEFAULT_NODE_WIDTH[n.type] } as AppNode;
      }
      return n;
    });
    // 旧画布的折线边统一迁移为贝塞尔曲线
    const normalizedEdges = edges.map((e) =>
      e.type === 'smoothstep' ? { ...e, type: 'default' } : e,
    );
    suppressAutosave = true;
    set({ canvasId, name, nodes: normalized, edges: normalizedEdges });
    suppressAutosave = false;
  },

  onNodesChange: (changes) => set({ nodes: applyNodeChanges(changes, get().nodes) }),

  onEdgesChange: (changes) => set({ edges: applyEdgeChanges(changes, get().edges) }),

  onConnect: (connection) => {
    pushHistory();
    set({ edges: addEdge({ ...connection, type: 'default' }, get().edges) });
  },

  addNode: (type, position, data) => {
    pushHistory();
    const id = genId();
    const node = { id, type, position, data, width: DEFAULT_NODE_WIDTH[type] } as AppNode;
    set((s) => ({ nodes: [...s.nodes, node] }));
    return id;
  },

  link: (source, target) =>
    set((s) => ({
      edges: [...s.edges, { id: genId('e'), source, target, type: 'default' }],
    })),

  updateNodeData: (id, patch) => {
    pushHistoryThrottled(`data:${id}`);
    set((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === id ? ({ ...n, data: { ...n.data, ...patch } } as AppNode) : n,
      ),
    }));
  },

  setNodeWidth: (id, width) =>
    set((s) => ({
      nodes: s.nodes.map((n) => (n.id === id ? ({ ...n, width } as AppNode) : n)),
    })),

  removeSelected: () => {
    pushHistory();
    return set((s) => {
      const removed = new Set(s.nodes.filter((n) => n.selected).map((n) => n.id));
      return {
        nodes: s.nodes.filter((n) => !removed.has(n.id)),
        edges: s.edges.filter((e) => !e.selected && !removed.has(e.source) && !removed.has(e.target)),
      };
    });
  },

  pasteClipboard: (srcNodes, srcEdges) => {
    pushHistory();
    return set((s) => {
      const idMap = new Map<string, string>();
      const newNodes = srcNodes.map((n) => {
        const nid = genId();
        idMap.set(n.id, nid);
        const data: Record<string, unknown> = { ...n.data };
        if (n.type === 'generate') {
          data.status = 'idle';
          delete data.taskId;
          delete data.progress;
          delete data.error;
        }
        // 媒体节点：剥离生成运行态（genPrompt/genModelId 等参数保留，可继续迭代）
        if (n.type === 'image' || n.type === 'video') {
          delete data.genStatus;
          delete data.genTaskId;
          delete data.genProgress;
          delete data.genError;
        }
        return {
          ...n,
          id: nid,
          position: { x: n.position.x + 24, y: n.position.y + 24 },
          selected: true,
          data,
        } as AppNode;
      });
      const newEdges = srcEdges
        .filter((e) => idMap.has(e.source) && idMap.has(e.target))
        .map((e) => ({
          ...e,
          id: genId('e'),
          source: idMap.get(e.source)!,
          target: idMap.get(e.target)!,
          selected: false,
        }));
      return {
        nodes: [...s.nodes.map((n) => ({ ...n, selected: false }) as AppNode), ...newNodes],
        edges: [...s.edges.map((e) => ({ ...e, selected: false })), ...newEdges],
      };
    });
  },
}));

/* ---------- 撤销 / 重做（50 步） ---------- */

type Snapshot = { nodes: AppNode[]; edges: Edge[] };
const past: Snapshot[] = [];
const future: Snapshot[] = [];
let lastThrottleKey = '';
let lastThrottleAt = 0;

function snapshot(): Snapshot {
  const { nodes, edges } = useCanvasStore.getState();
  return structuredClone({ nodes, edges });
}

export function pushHistory() {
  past.push(snapshot());
  if (past.length > 50) past.shift();
  future.length = 0;
}

/** 高频编辑（打字、参数调整）按节点 800ms 合并为一步 */
function pushHistoryThrottled(key: string) {
  const now = Date.now();
  if (key === lastThrottleKey && now - lastThrottleAt < 800) return;
  lastThrottleKey = key;
  lastThrottleAt = now;
  pushHistory();
}

function clearHistory() {
  past.length = 0;
  future.length = 0;
  lastThrottleKey = '';
}

export function undoCanvas(): boolean {
  const prev = past.pop();
  if (!prev) return false;
  future.push(snapshot());
  useCanvasStore.setState({ nodes: prev.nodes, edges: prev.edges });
  return true;
}

export function redoCanvas(): boolean {
  const next = future.pop();
  if (!next) return false;
  past.push(snapshot());
  useCanvasStore.setState({ nodes: next.nodes, edges: next.edges });
  return true;
}

/* ---------- 自动保存（1.5s 防抖） ---------- */

let suppressAutosave = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave = false;

function cancelPendingSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  pendingSave = false;
}

async function doSave(): Promise<void> {
  const { canvasId, nodes, edges } = useCanvasStore.getState();
  pendingSave = false;
  if (canvasId == null) return;
  try {
    await api.patch(`/api/canvases/${canvasId}`, { doc: { nodes, edges } });
  } catch (err: any) {
    toast.error(err?.message || '画布保存失败，修改可能未同步');
  }
}

/** 切换画布 / 离开页面前调用：立即写盘未保存的修改 */
export async function flushSave(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (pendingSave) await doSave();
}

useCanvasStore.subscribe((state, prev) => {
  if (suppressAutosave) return;
  if (state.canvasId == null) return;
  if (state.nodes === prev.nodes && state.edges === prev.edges) return;
  pendingSave = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void doSave();
  }, 1500);
});

// 刷新 / 关闭标签页时防抖尚未触发 → 用 keepalive 请求立即写盘，避免丢失最近编辑
window.addEventListener('pagehide', () => {
  if (!pendingSave) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  pendingSave = false;
  const { canvasId, nodes, edges } = useCanvasStore.getState();
  if (canvasId == null) return;
  void fetch(`/api/canvases/${canvasId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ doc: { nodes, edges } }),
    keepalive: true,
  }).catch(() => {});
});
