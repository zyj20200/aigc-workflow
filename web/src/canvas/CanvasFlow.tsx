import { useEffect, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type FinalConnectionState,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toast } from 'sonner';
import type { AssetDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useTasksStore } from '@/stores/tasks';
import { useThemeStore } from '@/stores/theme';
import {
  useCanvasStore,
  defaultNodeData,
  pushHistory,
  undoCanvas,
  redoCanvas,
  type AppNode,
  type AppNodeType,
} from '@/canvas/store';
import { handleTaskUpdate } from '@/canvas/runGenerate';
import { ConnectMenu, QuickAddMenu } from '@/canvas/QuickAddMenu';
import { SelectionToolbar } from '@/canvas/SelectionToolbar';
import { TextNode } from '@/canvas/nodes/TextNode';
import { ImageNode } from '@/canvas/nodes/ImageNode';
import { VideoNode } from '@/canvas/nodes/VideoNode';
import { GenerateNode } from '@/canvas/nodes/GenerateNode';

const nodeTypes: NodeTypes = {
  text: TextNode,
  image: ImageNode,
  video: VideoNode,
  generate: GenerateNode,
};

const FLOW_OVERRIDES = `
/* libtv 式 ⊕ 连接点：常态低调，悬停亮起 */
.react-flow__handle {
  width: 16px; height: 16px; border-radius: 999px;
  background: var(--color-ink-800);
  border: 1px solid var(--color-line-strong);
  display: flex; align-items: center; justify-content: center;
}
.react-flow__handle::after {
  content: '+';
  color: var(--color-fg-muted);
  font-size: 12px; line-height: 1; font-weight: 500;
  pointer-events: none;
}
.react-flow__handle:hover, .react-flow__handle.connectingto, .react-flow__handle.valid {
  background: var(--color-tungsten-500);
  border-color: var(--color-tungsten-400);
}
.react-flow__handle:hover::after, .react-flow__handle.connectingto::after, .react-flow__handle.valid::after {
  color: var(--color-ink-950);
}
.react-flow__edge-path { stroke-width: 1.5; }
.react-flow__edge.selected .react-flow__edge-path { stroke: var(--color-tungsten-500) !important; }
.react-flow__connection-path { stroke: rgba(245, 201, 126, 0.6); }
.react-flow__controls { box-shadow: none; border: 1px solid var(--color-line-strong); border-radius: 8px; overflow: hidden; }
.react-flow__controls-button { background: var(--color-ink-900); border-bottom: 1px solid var(--color-line); color: var(--color-fg-secondary); }
.react-flow__controls-button:hover { background: var(--color-ink-800); }
.react-flow__controls-button svg { fill: currentColor; }
.react-flow__minimap { border: 1px solid var(--color-line-strong); border-radius: 8px; overflow: hidden; }
.react-flow__selection { background: rgba(232, 163, 61, 0.06); border: 1px solid rgba(232, 163, 61, 0.35); }
.react-flow__nodesselection-rect { background: rgba(232, 163, 61, 0.04); border: 1px dashed rgba(232, 163, 61, 0.35); }
.react-flow__attribution { background: transparent; color: var(--color-fg-muted); }
`;

/* libtv 式暗色画布：中性近黑底、中性深灰节点卡、更亮的连线（仅暗色主题） */
const DARK_LIBTV = `
.canvas-dark .react-flow__pane, .canvas-dark { background: #101013 !important; }
.canvas-dark .react-flow__node > .rounded-card {
  background: #1b1c20;
  border-color: rgba(255, 255, 255, 0.08);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.42);
}
.canvas-dark .react-flow__node > .rounded-card .bg-ink-900,
.canvas-dark .react-flow__node > .rounded-card textarea,
.canvas-dark .react-flow__node > .rounded-card select {
  background-color: #232428;
}
.canvas-dark .react-flow__edge-path { stroke: rgba(255, 255, 255, 0.3); }
.canvas-dark .react-flow__handle { background: #232428; }
`;

interface Props {
  /** 从资产库跳转携带的资产：加载完成后放到视口中心 */
  pendingAsset?: AssetDTO | null;
  onPendingConsumed?: () => void;
}

function cnDark(base: string, isLight: boolean): string {
  return isLight ? base : `${base} canvas-dark`;
}

function isTypingTarget(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);
}

function FlowInner({ pendingAsset, onPendingConsumed }: Props) {
  const isLight = useThemeStore((s) => s.theme === 'light');
  const canvasId = useCanvasStore((s) => s.canvasId);
  const nodes = useCanvasStore((s) => s.nodes);
  const edges = useCanvasStore((s) => s.edges);
  const onNodesChange = useCanvasStore((s) => s.onNodesChange);
  const onEdgesChange = useCanvasStore((s) => s.onEdgesChange);
  const onConnect = useCanvasStore((s) => s.onConnect);
  const addNode = useCanvasStore((s) => s.addNode);
  const pasteClipboard = useCanvasStore((s) => s.pasteClipboard);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const clipboardRef = useRef<{ nodes: AppNode[]; edges: Edge[] }>({ nodes: [], edges: [] });
  const [menu, setMenu] = useState<{ x: number; y: number; flowX: number; flowY: number } | null>(null);
  const [connectMenu, setConnectMenu] = useState<{
    x: number;
    y: number;
    flowX: number;
    flowY: number;
    fromNodeId: string;
    fromHandleType: 'source' | 'target';
  } | null>(null);
  const { screenToFlowPosition } = useReactFlow();

  // SSE 任务事件 → 生成节点状态同步
  useEffect(() => {
    return useTasksStore.subscribe((state, prev) => {
      for (const idStr of Object.keys(state.tasks)) {
        const id = Number(idStr);
        const task = state.tasks[id];
        if (task && task !== prev.tasks[id]) void handleTaskUpdate(task);
      }
    });
  }, []);

  // 复制 / 粘贴选中节点
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || isTypingTarget()) return;
      const key = e.key.toLowerCase();
      if (key === 'c') {
        const st = useCanvasStore.getState();
        const sel = st.nodes.filter((n) => n.selected);
        if (!sel.length) return;
        const selIds = new Set(sel.map((n) => n.id));
        clipboardRef.current = {
          nodes: sel.map((n) => ({ ...n, data: { ...n.data } }) as AppNode),
          edges: st.edges.filter((ed) => selIds.has(ed.source) && selIds.has(ed.target)),
        };
      } else if (key === 'v') {
        const clip = clipboardRef.current;
        if (!clip.nodes.length) return;
        e.preventDefault();
        pasteClipboard(clip.nodes, clip.edges);
        // 连续粘贴时继续错开
        clip.nodes = clip.nodes.map(
          (n) => ({ ...n, position: { x: n.position.x + 24, y: n.position.y + 24 } }) as AppNode,
        );
      } else if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoCanvas();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        redoCanvas();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pasteClipboard]);

  // 从资产库携带的资产 → 视口中心落节点
  useEffect(() => {
    if (!pendingAsset || canvasId == null) return;
    if (pendingAsset.kind === 'audio') {
      toast.error('画布暂不支持音频资产');
      onPendingConsumed?.();
      return;
    }
    const rect = wrapperRef.current?.getBoundingClientRect();
    const center = rect
      ? screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 0, y: 0 };
    addNode(pendingAsset.kind, center, {
      assetId: pendingAsset.id,
      url: pendingAsset.url,
      thumbUrl: pendingAsset.thumbUrl ?? undefined,
      duration: pendingAsset.duration ?? undefined,
    });
    onPendingConsumed?.();
  }, [pendingAsset, canvasId, addNode, screenToFlowPosition, onPendingConsumed]);

  const onDoubleClick = (e: React.MouseEvent) => {
    // 仅空白画布区域（pane 本体）触发
    if (!(e.target as HTMLElement).classList.contains('react-flow__pane')) return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const flow = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    setMenu({
      x: Math.min(e.clientX - rect.left, rect.width - 184),
      y: Math.min(e.clientY - rect.top, rect.height - 190),
      flowX: flow.x,
      flowY: flow.y,
    });
  };

  const pickType = (type: AppNodeType) => {
    if (!menu) return;
    addNode(type, { x: menu.flowX, y: menu.flowY }, defaultNodeData(type));
    setMenu(null);
  };

  /* ---------- 拖出连线松手在空白处 → 引用来源节点新建并连线 ---------- */
  const onConnectEnd = (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
    if (connectionState.isValid || !connectionState.fromNode) return;
    const pt = 'changedTouches' in event ? event.changedTouches[0] : event;
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const flow = screenToFlowPosition({ x: pt.clientX, y: pt.clientY });
    setConnectMenu({
      x: Math.min(pt.clientX - rect.left, rect.width - 184),
      y: Math.min(pt.clientY - rect.top, rect.height - 150),
      flowX: flow.x,
      flowY: flow.y,
      fromNodeId: connectionState.fromNode.id,
      fromHandleType: connectionState.fromHandle?.type ?? 'source',
    });
  };

  const pickConnectType = (type: AppNodeType) => {
    if (!connectMenu) return;
    const { link } = useCanvasStore.getState();
    const nid = addNode(type, { x: connectMenu.flowX, y: connectMenu.flowY }, defaultNodeData(type));
    if (connectMenu.fromHandleType === 'source') link(connectMenu.fromNodeId, nid);
    else link(nid, connectMenu.fromNodeId);
    // 仅选中新节点，直接弹出其参数面板
    useCanvasStore.setState((s) => ({
      nodes: s.nodes.map((nd) => ({ ...nd, selected: nd.id === nid }) as AppNode),
    }));
    setConnectMenu(null);
  };

  /* ---------- 本地文件拖入：落点创建图片/视频节点 ---------- */
  const dragDepth = useRef(0);
  const [droppingFiles, setDroppingFiles] = useState(false);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

  const onDragEnter = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current++;
    setDroppingFiles(true);
  };
  const onDragOver = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDroppingFiles(false);
  };
  const onDrop = async (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDroppingFiles(false);
    if (canvasId == null) {
      toast.error('先选择或新建一个画布');
      return;
    }
    const all = Array.from(e.dataTransfer.files);
    const files = all.filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (all.length > files.length) {
      toast.info(`已忽略 ${all.length - files.length} 个不支持的文件（仅支持图片和视频）`);
    }
    if (!files.length) return;
    const base = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const toastId = toast.loading(`正在上传 ${files.length} 个文件…`);
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      try {
        const asset = await api.upload<AssetDTO>('/api/assets/upload', files[i]);
        addNode(
          asset.kind === 'video' ? 'video' : 'image',
          { x: base.x + (i % 3) * 250, y: base.y + Math.floor(i / 3) * 250 },
          {
            assetId: asset.id,
            url: asset.url,
            thumbUrl: asset.thumbUrl,
            duration: asset.duration ?? undefined,
          },
        );
        ok++;
      } catch (err: any) {
        toast.error(`${files[i].name} 上传失败：${err?.message || '未知错误'}`);
      }
    }
    if (ok > 0) toast.success(`已添加 ${ok} 个节点`, { id: toastId });
    else toast.dismiss(toastId);
  };

  return (
    <div
      ref={wrapperRef}
      className={cnDark('relative h-full w-full', isLight)}
      onDoubleClick={onDoubleClick}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <style>{FLOW_OVERRIDES + (isLight ? '' : DARK_LIBTV)}</style>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        fitView
        fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
        minZoom={0.03}
        maxZoom={16}
        panOnScroll
        selectionOnDrag
        panOnDrag={[1, 2]}
        zoomOnDoubleClick={false}
        deleteKeyCode={['Delete', 'Backspace']}
        onNodeDragStart={() => {
          pushHistory();
          useCanvasStore.getState().setDragging(true);
        }}
        onNodeDragStop={() => useCanvasStore.getState().setDragging(false)}
        onSelectionDragStart={() => {
          pushHistory();
          useCanvasStore.getState().setDragging(true);
        }}
        onSelectionDragStop={() => useCanvasStore.getState().setDragging(false)}
        snapToGrid
        snapGrid={[12, 12]}
        connectionLineType={ConnectionLineType.Bezier}
        defaultEdgeOptions={{
          type: 'default',
          animated: false,
          style: { stroke: 'var(--color-line-strong)' },
        }}
        className="bg-ink-950"
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1}
          color={isLight ? '#d9d5cd' : '#26262b'}
        />
        <MiniMap
          pannable
          zoomable
          maskColor={isLight ? 'rgba(244,242,238,0.7)' : 'rgba(20,19,23,0.7)'}
          nodeColor={isLight ? '#d9d5cd' : '#2c2d33'}
          bgColor={isLight ? '#ffffff' : '#1b1a1f'}
        />
        <Controls showInteractive={false} />
        <SelectionToolbar />
      </ReactFlow>

      {droppingFiles && (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-[14px] border-2 border-dashed border-tungsten-500/70 bg-tungsten-500/8 backdrop-blur-[1px]">
          <div className="rounded-[10px] bg-ink-900/90 px-5 py-3 text-sm text-fg shadow-xl">
            松开鼠标，把图片/视频添加到画布
          </div>
        </div>
      )}

      {canvasId != null && nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5">
          <div className="text-sm text-fg-muted">双击任意空白处开始创作</div>
          <div className="text-xs text-fg-muted/70">文本、图片节点从左侧连入生成节点，结果自动铺开在右侧</div>
        </div>
      )}

      {menu && (
        <QuickAddMenu x={menu.x} y={menu.y} onPick={pickType} onClose={() => setMenu(null)} />
      )}

      {connectMenu && (
        <ConnectMenu
          x={connectMenu.x}
          y={connectMenu.y}
          onPick={pickConnectType}
          onClose={() => setConnectMenu(null)}
        />
      )}
    </div>
  );
}

export function CanvasFlow(props: Props) {
  return (
    <ReactFlowProvider>
      <FlowInner {...props} />
    </ReactFlowProvider>
  );
}
