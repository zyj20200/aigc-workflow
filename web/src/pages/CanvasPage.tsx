import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileDown, FileUp, Plus, Trash2, Workflow } from 'lucide-react';
import type { AssetDTO, CanvasDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useCanvases } from '@/lib/queries';
import { cn, formatTime } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState, Spinner } from '@/components/ui/misc';
import { CanvasFlow } from '@/canvas/CanvasFlow';
import { replayCanvasTasks } from '@/canvas/runGenerate';
import { flushSave, useCanvasStore, type AppNode } from '@/canvas/store';
import type { Edge } from '@xyflow/react';

export default function CanvasPage() {
  const qc = useQueryClient();
  const { data: canvases, isLoading } = useCanvases();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<CanvasDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [pendingAsset, setPendingAsset] = useState<AssetDTO | null>(null);
  const setAll = useCanvasStore((s) => s.setAll);

  // ?addAsset=<id>：取资产后清理地址栏
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const idStr = params.get('addAsset');
    if (!idStr) return;
    window.history.replaceState(null, '', window.location.pathname);
    const id = Number(idStr);
    if (!Number.isFinite(id)) return;
    api
      .get<AssetDTO>(`/api/assets/${id}`)
      .then(setPendingAsset)
      .catch(() => toast.error('未找到要添加的资产'));
  }, []);

  // 自动选中第一个画布；被删除后落到剩余的第一个
  useEffect(() => {
    if (!canvases) return;
    if (selectedId != null && canvases.some((c) => c.id === selectedId)) return;
    setSelectedId(canvases.length ? canvases[0].id : null);
  }, [canvases, selectedId]);

  // 携带资产进入但还没有任何画布 → 自动建一个
  useEffect(() => {
    if (pendingAsset && canvases && canvases.length === 0 && !creating) {
      void createCanvas();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAsset, canvases]);

  // 加载选中画布到 store
  useEffect(() => {
    setAll(null, '', [], []);
    if (selectedId == null) return;
    let stale = false;
    api
      .get<CanvasDTO>(`/api/canvases/${selectedId}`)
      .then((c) => {
        if (stale) return;
        setAll(c.id, c.name, (c.doc?.nodes ?? []) as AppNode[], (c.doc?.edges ?? []) as Edge[]);
        // 追回画布未挂载期间已完成的生成任务
        replayCanvasTasks(c.id).catch(() => {});
      })
      .catch((err: any) => toast.error(err?.message || '画布加载失败'));
    return () => {
      stale = true;
    };
  }, [selectedId, setAll]);

  // 离开页面前把未保存的修改写盘
  useEffect(() => {
    return () => {
      void flushSave();
    };
  }, []);

  const switchTo = async (id: number) => {
    if (id === selectedId) return;
    await flushSave();
    setSelectedId(id);
  };

  const importInputRef = useRef<HTMLInputElement>(null);

  const createCanvas = async () => {
    setCreating(true);
    try {
      await flushSave();
      const c = await api.post<CanvasDTO>('/api/canvases', { name: '未命名画布' });
      await qc.invalidateQueries({ queryKey: ['canvases'] });
      setSelectedId(c.id);
    } catch (err: any) {
      toast.error(err?.message || '创建画布失败');
    } finally {
      setCreating(false);
    }
  };

  /** 导出画布为 JSON 文件 */
  const exportCanvas = async (c: { id: number; name: string }) => {
    try {
      await flushSave();
      const full = await api.get<CanvasDTO>(`/api/canvases/${c.id}`);
      const blob = new Blob(
        [JSON.stringify({ app: 'aigc-workbench-canvas', version: 1, name: full.name, doc: full.doc }, null, 2)],
        { type: 'application/json' },
      );
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${full.name || '画布'}.canvas.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err: any) {
      toast.error(err?.message || '导出失败');
    }
  };

  /** 从 JSON 文件导入为新画布 */
  const importCanvas = async (file: File) => {
    try {
      const json = JSON.parse(await file.text());
      const doc = json?.doc;
      if (!doc || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) {
        toast.error('文件格式不对：缺少 doc.nodes / doc.edges');
        return;
      }
      await flushSave();
      const name = typeof json.name === 'string' && json.name.trim() ? `${json.name.trim()}（导入）` : '导入的画布';
      const c = await api.post<CanvasDTO>('/api/canvases', { name });
      await api.patch(`/api/canvases/${c.id}`, { doc: { nodes: doc.nodes, edges: doc.edges } });
      await qc.invalidateQueries({ queryKey: ['canvases'] });
      setSelectedId(c.id);
      toast.success(`已导入「${name}」`);
    } catch (err: any) {
      toast.error(err?.message || '导入失败：不是合法的画布 JSON');
    }
  };

  const commitRename = async (canvas: CanvasDTO) => {
    const name = renameValue.trim();
    setRenamingId(null);
    if (!name || name === canvas.name) return;
    try {
      await api.patch(`/api/canvases/${canvas.id}`, { name });
      await qc.invalidateQueries({ queryKey: ['canvases'] });
      toast.success('已重命名');
    } catch (err: any) {
      toast.error(err?.message || '重命名失败');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.del(`/api/canvases/${deleteTarget.id}`);
      if (deleteTarget.id === selectedId) setSelectedId(null);
      await qc.invalidateQueries({ queryKey: ['canvases'] });
      setDeleteTarget(null);
      toast.success('已删除');
    } catch (err: any) {
      toast.error(err?.message || '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <h1 className="text-sm font-semibold">无限画布</h1>
        <span className="text-xs text-fg-muted">双击空白处添加节点，左右连线后生成</span>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* 画布列表 */}
        <aside className="flex w-56 shrink-0 flex-col border-r border-line">
          <div className="p-3 pb-2">
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              loading={creating}
              onClick={() => void createCanvas()}
            >
              <Plus size={14} /> 新建画布
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="mt-1 w-full"
              onClick={() => importInputRef.current?.click()}
            >
              <FileUp size={14} /> 导入画布
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importCanvas(f);
                e.target.value = '';
              }}
            />
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
            {(canvases ?? []).map((c) => {
              const active = c.id === selectedId;
              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => void switchTo(c.id)}
                  onKeyDown={(e) => e.key === 'Enter' && void switchTo(c.id)}
                  className={cn(
                    'group flex w-full cursor-pointer flex-col gap-0.5 rounded-[8px] px-2.5 py-2 text-left transition-colors',
                    active ? 'bg-ink-800' : 'hover:bg-ink-850',
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    {renamingId === c.id ? (
                      <Input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={() => void commitRename(c)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename(c);
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="h-6 px-1.5 text-xs"
                      />
                    ) : (
                      <span
                        className={cn(
                          'flex-1 truncate text-xs',
                          active ? 'text-tungsten-400' : 'text-fg-secondary',
                        )}
                        title="双击重命名"
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setRenamingId(c.id);
                          setRenameValue(c.name);
                        }}
                      >
                        {c.name}
                      </span>
                    )}
                    {renamingId !== c.id && (
                      <>
                        <span
                          role="button"
                          title="导出画布"
                          className="cursor-pointer text-fg-muted opacity-0 transition-opacity hover:text-fg group-hover:opacity-100"
                          onClick={(e) => {
                            e.stopPropagation();
                            void exportCanvas(c);
                          }}
                        >
                          <FileDown size={13} />
                        </span>
                        <span
                          role="button"
                          title="删除画布"
                          className="cursor-pointer text-fg-muted opacity-0 transition-opacity hover:text-danger group-hover:opacity-100"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(c);
                          }}
                        >
                          <Trash2 size={13} />
                        </span>
                      </>
                    )}
                  </div>
                  <span className="meta-mono text-fg-muted">{formatTime(c.updatedAt)}</span>
                </div>
              );
            })}
          </div>
        </aside>

        {/* 画布主体 */}
        <div className="min-w-0 flex-1">
          {isLoading ? (
            <div className="flex h-full items-center justify-center">
              <Spinner />
            </div>
          ) : !canvases?.length ? (
            <EmptyState
              icon={<Workflow size={28} />}
              title="还没有画布"
              description="新建一个画布，双击空白处添加文本、图片或生成节点，连线后开始创作。"
              action={
                <Button variant="primary" loading={creating} onClick={() => void createCanvas()}>
                  <Plus size={14} /> 新建画布
                </Button>
              }
            />
          ) : (
            <CanvasFlow
              key={selectedId ?? 'none'}
              pendingAsset={pendingAsset}
              onPendingConsumed={() => setPendingAsset(null)}
            />
          )}
        </div>
      </div>

      {/* 删除确认 */}
      <Dialog
        open={deleteTarget != null}
        onClose={() => setDeleteTarget(null)}
        title="删除画布"
        width="max-w-sm"
      >
        <p className="text-sm leading-relaxed text-fg-secondary">
          将删除「{deleteTarget?.name}」及其全部节点，此操作不可恢复。
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            取消
          </Button>
          <Button variant="danger" loading={deleting} onClick={() => void confirmDelete()}>
            删除画布
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
