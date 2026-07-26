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

export type TextNodeData = { text: string };

export type MediaNodeData = {
  assetId: number | null;
  url?: string;
  thumbUrl?: string;
  duration?: number;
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
  setAll: (canvasId: number | null, name: string, nodes: AppNode[], edges: Edge[]) => void;
  onNodesChange: (changes: NodeChange<AppNode>[]) => void;
  onEdgesChange: (changes: EdgeChange[]) => void;
  onConnect: (connection: Connection) => void;
  addNode: (type: AppNodeType, position: { x: number; y: number }, data: Record<string, unknown>) => string;
  /** 程序化连线（生成节点 → 结果节点） */
  link: (source: string, target: string) => void;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
  removeSelected: () => void;
  pasteClipboard: (srcNodes: AppNode[], srcEdges: Edge[]) => void;
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  canvasId: null,
  name: '',
  nodes: [],
  edges: [],

  setAll: (canvasId, name, nodes, edges) => {
    cancelPendingSave();
    // 重载时把遗留的 running 态复位；SSE 进度事件到达后会自动恢复
    const normalized = nodes.map((n) =>
      n.type === 'generate' && n.data.status === 'running'
        ? ({ ...n, data: { ...n.data, status: 'idle' } } as AppNode)
        : n,
    );
    suppressAutosave = true;
    set({ canvasId, name, nodes: normalized, edges });
    suppressAutosave = false;
  },

  onNodesChange: (changes) => set({ nodes: applyNodeChanges(changes, get().nodes) }),

  onEdgesChange: (changes) => set({ edges: applyEdgeChanges(changes, get().edges) }),

  onConnect: (connection) =>
    set({ edges: addEdge({ ...connection, type: 'smoothstep' }, get().edges) }),

  addNode: (type, position, data) => {
    const id = genId();
    const node = { id, type, position, data } as AppNode;
    set((s) => ({ nodes: [...s.nodes, node] }));
    return id;
  },

  link: (source, target) =>
    set((s) => ({
      edges: [...s.edges, { id: genId('e'), source, target, type: 'smoothstep' }],
    })),

  updateNodeData: (id, patch) =>
    set((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === id ? ({ ...n, data: { ...n.data, ...patch } } as AppNode) : n,
      ),
    })),

  removeSelected: () =>
    set((s) => {
      const removed = new Set(s.nodes.filter((n) => n.selected).map((n) => n.id));
      return {
        nodes: s.nodes.filter((n) => !removed.has(n.id)),
        edges: s.edges.filter((e) => !e.selected && !removed.has(e.source) && !removed.has(e.target)),
      };
    }),

  pasteClipboard: (srcNodes, srcEdges) =>
    set((s) => {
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
    }),
}));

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
