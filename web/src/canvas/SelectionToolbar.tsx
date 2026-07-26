import { useState } from 'react';
import { NodeToolbar, Position } from '@xyflow/react';
import { toast } from 'sonner';
import {
  Copy,
  Trash2,
  Download,
  Image as ImageIcon,
  Clapperboard,
  Sparkles,
  Languages,
  Film,
  ImageDown,
  Play,
  ScanSearch,
  Square,
} from 'lucide-react';
import type { AssetDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useAsset } from '@/lib/queries';
import { cn } from '@/lib/utils';
import {
  useCanvasStore,
  defaultNodeData,
  type AppNode,
  type GenerateNodeData,
  type GenerateTaskType,
  type MediaNodeData,
  type TextNodeData,
} from '@/canvas/store';
import { runGenerateNode } from '@/canvas/runGenerate';

/** 工具栏按钮 */
function TB({
  icon,
  label,
  onClick,
  loading,
  accent,
  title,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  loading?: boolean;
  accent?: boolean;
  title?: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={loading}
      title={title ?? label}
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-xs transition-colors disabled:opacity-50',
        accent
          ? 'text-tungsten-400 hover:bg-tungsten-500/12'
          : 'text-fg-secondary hover:bg-ink-800 hover:text-fg',
      )}
    >
      <span className={cn(loading && 'animate-pulse')}>{icon}</span>
      {label}
    </button>
  );
}

function Sep() {
  return <span className="mx-0.5 h-4 w-px bg-line-strong" />;
}

const TYPE_LABEL: Record<string, string> = {
  text: '文本',
  image: '图片',
  video: '视频',
  generate: '生成',
};

/**
 * 选中节点后的上下文工具栏（参考 liblib/tapnow）：
 * 单选按节点类型给出可用操作；多选给出复制/删除。
 */
export function SelectionToolbar() {
  const nodes = useCanvasStore((s) => s.nodes);
  const edges = useCanvasStore((s) => s.edges);
  const addNode = useCanvasStore((s) => s.addNode);
  const link = useCanvasStore((s) => s.link);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const removeSelected = useCanvasStore((s) => s.removeSelected);
  const pasteClipboard = useCanvasStore((s) => s.pasteClipboard);
  const [busy, setBusy] = useState<string | null>(null);

  const dragging = useCanvasStore((s) => s.dragging);
  const selected = nodes.filter((n) => n.selected);
  const node = selected.length === 1 ? selected[0] : null;
  const mediaAssetId = node && (node.type === 'image' || node.type === 'video')
    ? ((node.data as MediaNodeData).assetId ?? null)
    : null;
  const { data: mediaAsset } = useAsset(mediaAssetId);

  if (selected.length === 0 || dragging) return null;

  const duplicate = () => {
    const ids = new Set(selected.map((n) => n.id));
    pasteClipboard(selected as AppNode[], edges.filter((e) => ids.has(e.source) && ids.has(e.target)));
  };

  /* 多选：只给通用操作，工具栏悬浮在选区包围盒上方 */
  if (selected.length > 1) {
    return (
      <Bar nodeIds={selected.map((s) => s.id)} label={`已选 ${selected.length} 个节点`}>
        <TB icon={<Copy size={14} />} label="复制" onClick={duplicate} />
        <TB icon={<Trash2 size={14} />} label="删除" onClick={removeSelected} />
      </Bar>
    );
  }

  const n = node!;

  /** 在节点右侧创建空产出位节点并连线（libtv 模式：选中新节点后在下方面板配置生成） */
  const addGenFrom = (taskType: GenerateTaskType) => {
    const width = (n as any).measured?.width ?? 240;
    const outType = taskType === 't2i' || taskType === 'i2i' ? 'image' : 'video';
    const gid = addNode(outType, { x: n.position.x + width + 90, y: n.position.y }, defaultNodeData(outType));
    link(n.id, gid);
    // 选中新节点，直接弹出参数面板
    useCanvasStore.setState((s) => ({
      nodes: s.nodes.map((nd) => ({ ...nd, selected: nd.id === gid }) as AppNode),
    }));
  };

  const runLLM = async (mode: 'expand' | 'translate') => {
    const text = (n.data as TextNodeData).text?.trim();
    if (!text) {
      toast.error('文本为空，先写点内容');
      return;
    }
    setBusy(mode);
    try {
      const res = await api.post<{ text: string }>('/api/llm/expand', { text, mode });
      updateNodeData(n.id, { text: res.text });
      toast.success(mode === 'expand' ? '已润色' : '已翻译');
    } catch (err: any) {
      toast.error(err?.message || '处理失败');
    } finally {
      setBusy(null);
    }
  };

  const download = () => {
    const d = n.data as MediaNodeData;
    if (!d.url) return;
    const a = document.createElement('a');
    a.href = d.url;
    a.download = '';
    a.click();
  };

  const extractTail = async () => {
    const d = n.data as MediaNodeData;
    if (d.assetId == null) return;
    setBusy('tail');
    try {
      const frame = await api.post<AssetDTO>(`/api/assets/${d.assetId}/last-frame`);
      const width = (n as any).measured?.width ?? 200;
      const nid = addNode('image', { x: n.position.x + width + 90, y: n.position.y }, {
        assetId: frame.id,
        url: frame.url,
        thumbUrl: frame.thumbUrl,
      });
      link(n.id, nid);
      toast.success('已抽取尾帧，可继续图生视频');
    } catch (err: any) {
      toast.error(err?.message || '抽帧失败');
    } finally {
      setBusy(null);
    }
  };

  /** 图片反推提示词：多模态模型识图，结果落成文本节点放在图片下方 */
  const describeImage = async () => {
    const d = n.data as MediaNodeData;
    if (d.assetId == null) {
      toast.error('先为该节点选择一张图片');
      return;
    }
    setBusy('describe');
    try {
      const res = await api.post<{ text: string }>('/api/llm/describe', { assetId: d.assetId });
      const height = (n as any).measured?.height ?? 200;
      addNode('text', { x: n.position.x, y: n.position.y + height + 40 }, { text: res.text });
      toast.success('已反推提示词，文本节点在图片下方');
    } catch (err: any) {
      toast.error(err?.message || '反推失败');
    } finally {
      setBusy(null);
    }
  };

  const gen = n.type === 'generate' ? (n.data as GenerateNodeData) : null;
  const cancelGen = async () => {
    if (!gen?.taskId) return;
    try {
      await api.post(`/api/tasks/${gen.taskId}/cancel`);
    } catch (err: any) {
      toast.error(err?.message || '取消失败');
    }
  };

  const dims = mediaAsset?.width ? `${mediaAsset.width}×${mediaAsset.height}` : null;
  const label = [TYPE_LABEL[n.type ?? ''] ?? n.type, dims].filter(Boolean).join(' · ');

  return (
    <Bar nodeIds={n.id} label={label}>
      {n.type === 'text' && (
        <>
          <TB icon={<Sparkles size={14} />} label="AI 润色" onClick={() => runLLM('expand')} loading={busy === 'expand'} />
          <TB icon={<Languages size={14} />} label="译为英文" onClick={() => runLLM('translate')} loading={busy === 'translate'} />
          <Sep />
          <TB icon={<ImageIcon size={14} />} label="文生图" onClick={() => addGenFrom('t2i')} accent />
          <TB icon={<Clapperboard size={14} />} label="文生视频" onClick={() => addGenFrom('t2v')} accent />
        </>
      )}
      {n.type === 'image' && (
        <>
          <TB icon={<ImageIcon size={14} />} label="图生图" onClick={() => addGenFrom('i2i')} accent />
          <TB icon={<Clapperboard size={14} />} label="图生视频" onClick={() => addGenFrom('i2v')} accent />
          <Sep />
          <TB
            icon={<ScanSearch size={14} />}
            label="反推提示词"
            onClick={() => void describeImage()}
            loading={busy === 'describe'}
            title="用多模态模型识别图片，生成可复用的提示词文本节点"
          />
          <TB icon={<Download size={14} />} label="下载" onClick={download} />
        </>
      )}
      {n.type === 'video' && (
        <>
          <TB icon={<Film size={14} />} label="视频转视频" onClick={() => addGenFrom('v2v')} accent />
          <TB
            icon={<ImageDown size={14} />}
            label="抽取尾帧"
            onClick={extractTail}
            loading={busy === 'tail'}
            title="截取最后一帧为图片，可接着图生视频续写镜头"
          />
          <Sep />
          <TB icon={<Download size={14} />} label="下载" onClick={download} />
        </>
      )}
      {n.type === 'generate' && (
        <>
          {gen?.status === 'running' ? (
            <TB icon={<Square size={14} />} label="取消" onClick={cancelGen} />
          ) : (
            <TB icon={<Play size={14} />} label="立即生成" onClick={() => void runGenerateNode(n.id)} accent />
          )}
        </>
      )}
      <Sep />
      <TB icon={<Copy size={14} />} label="复制" onClick={duplicate} />
      <TB icon={<Trash2 size={14} />} label="删除" onClick={removeSelected} />
    </Bar>
  );
}

function Bar({
  nodeIds,
  label,
  children,
}: {
  nodeIds: string | string[];
  label: string;
  children: React.ReactNode;
}) {
  return (
    <NodeToolbar
      nodeId={nodeIds}
      isVisible
      position={Position.Top}
      offset={10}
      className="flex items-center gap-0.5 rounded-[12px] border border-line-strong bg-ink-900/95 px-1.5 py-1 shadow-xl backdrop-blur"
    >
      <span className="meta-mono mr-1 whitespace-nowrap pl-2 text-fg-muted">{label}</span>
      <Sep />
      {children}
    </NodeToolbar>
  );
}
