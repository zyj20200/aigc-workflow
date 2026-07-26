import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FolderOpen, Search, Star, Trash2, Upload } from 'lucide-react';
import type { AssetDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { EmptyState, Spinner } from '@/components/ui/misc';
import { AssetCard } from '@/components/assets/AssetCard';
import { AssetDetailDrawer } from '@/components/assets/AssetDetailDrawer';
import { useTasksStore } from '@/stores/tasks';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 60;

type KindFilter = 'all' | 'image' | 'video' | 'audio';
const kindTabs: { key: KindFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'image', label: '图片' },
  { key: 'video', label: '视频' },
  { key: 'audio', label: '音频' },
];

export default function AssetsPage() {
  const qc = useQueryClient();
  const [kind, setKind] = useState<KindFilter>('all');
  const [favOnly, setFavOnly] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<AssetDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [detail, setDetail] = useState<AssetDTO | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);

  // 搜索防抖 300ms
  useEffect(() => {
    const t = setTimeout(() => setQ(searchText.trim()), 300);
    return () => clearTimeout(t);
  }, [searchText]);

  const load = useCallback(
    async (offset: number, append: boolean) => {
      const id = ++reqId.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const search = new URLSearchParams();
        if (kind !== 'all') search.set('kind', kind);
        if (favOnly) search.set('favorite', '1');
        if (q) search.set('q', q);
        search.set('limit', String(PAGE_SIZE));
        search.set('offset', String(offset));
        const data = await api.get<{ items: AssetDTO[]; total: number }>(`/api/assets?${search}`);
        if (id !== reqId.current) return;
        setTotal(data.total);
        setItems((prev) => {
          if (!append) return data.items;
          // 翻页间隔内可能有新资产插到前面，按 id 去重避免重复渲染
          const seen = new Set(prev.map((i) => i.id));
          return [...prev, ...data.items.filter((i) => !seen.has(i.id))];
        });
      } catch (err) {
        if (id === reqId.current) toast.error(err instanceof Error ? err.message : '加载资产失败');
      } finally {
        if (id === reqId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [kind, favOnly, q],
  );

  // 筛选条件变化：清空选择并从头加载
  useEffect(() => {
    setSelection(new Set());
    void load(0, false);
  }, [load]);

  // 页面打开期间有任务生成成功 → 刷新第一页，让新资产及时出现
  const succeededCount = useTasksStore(
    (s) => Object.values(s.tasks).filter((t) => t.status === 'succeeded').length,
  );
  useEffect(() => {
    if (succeededCount > 0) void load(0, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [succeededCount]);

  const upload = async (file: File) => {
    setUploading(true);
    try {
      await api.upload<AssetDTO>('/api/assets/upload', file);
      toast.success('已上传');
      void qc.invalidateQueries({ queryKey: ['assets'] });
      void load(0, false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const toggleFavorite = async (asset: AssetDTO) => {
    const next = !asset.favorite;
    try {
      await api.patch(`/api/assets/${asset.id}`, { favorite: next });
      if (favOnly && !next) {
        setItems((prev) => prev.filter((i) => i.id !== asset.id));
        setTotal((t) => Math.max(0, t - 1));
      } else {
        setItems((prev) => prev.map((i) => (i.id === asset.id ? { ...i, favorite: next } : i)));
      }
      setDetail((d) => (d && d.id === asset.id ? { ...d, favorite: next } : d));
      void qc.invalidateQueries({ queryKey: ['assets'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '收藏操作失败');
    }
  };

  const deleteAsset = async (asset: AssetDTO) => {
    try {
      await api.del(`/api/assets/${asset.id}`);
      setItems((prev) => prev.filter((i) => i.id !== asset.id));
      setTotal((t) => Math.max(0, t - 1));
      setSelection((prev) => {
        if (!prev.has(asset.id)) return prev;
        const n = new Set(prev);
        n.delete(asset.id);
        return n;
      });
      setDetail((d) => (d && d.id === asset.id ? null : d));
      void qc.invalidateQueries({ queryKey: ['assets'] });
      toast.success('已删除');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const batchDelete = async () => {
    const ids = Array.from(selection);
    if (!window.confirm(`确定删除已选的 ${ids.length} 项资产？此操作不可恢复。`)) return;
    const results = await Promise.allSettled(ids.map((id) => api.del(`/api/assets/${id}`)));
    const okIds = new Set(ids.filter((_, i) => results[i].status === 'fulfilled'));
    const failed = ids.length - okIds.size;
    setItems((prev) => prev.filter((i) => !okIds.has(i.id)));
    setTotal((t) => Math.max(0, t - okIds.size));
    setSelection(new Set());
    setDetail((d) => (d && okIds.has(d.id) ? null : d));
    void qc.invalidateQueries({ queryKey: ['assets'] });
    if (failed > 0) toast.error(`${failed} 项删除失败，其余已删除`);
    else toast.success(`已删除 ${okIds.size} 项`);
  };

  const toggleSelect = (id: number) => {
    setSelection((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const filtered = kind !== 'all' || favOnly || q !== '';
  const hasMore = items.length < total;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <h1 className="text-sm font-semibold">资产库</h1>
        <span className="hidden text-xs text-fg-muted xl:inline">所有生成与上传的媒体</span>
        <span className="meta-mono text-fg-muted">共 {total} 项</span>

        <div className="ml-auto flex items-center gap-2">
          {/* 类型分段筛选 */}
          <div className="flex rounded-control border border-line-strong bg-ink-900 p-0.5">
            {kindTabs.map((t) => (
              <button
                key={t.key}
                onClick={() => setKind(t.key)}
                className={cn(
                  'cursor-pointer rounded-[6px] px-2.5 py-1 text-xs transition-colors',
                  kind === t.key ? 'bg-ink-700 text-tungsten-400' : 'text-fg-secondary hover:text-fg',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* 仅收藏 */}
          <Button
            variant="ghost"
            size="icon"
            aria-label="仅显示收藏"
            title="仅显示收藏"
            onClick={() => setFavOnly((v) => !v)}
            className={cn(favOnly && 'bg-ink-800 text-tungsten-400')}
          >
            <Star size={16} fill={favOnly ? 'currentColor' : 'none'} />
          </Button>

          {/* 搜索 */}
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-muted" />
            <Input
              placeholder="搜索提示词…"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="w-48 pl-8"
            />
          </div>

          {/* 上传 */}
          <Button variant="secondary" loading={uploading} onClick={() => fileRef.current?.click()}>
            <Upload size={14} /> 上传
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*,audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = '';
            }}
          />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        {/* 多选工具栏 */}
        {selection.size > 0 && (
          <div className="mb-4 flex items-center gap-3 rounded-card border border-line-strong bg-ink-850 px-4 py-2">
            <span className="text-xs text-fg-secondary">{selection.size} 项已选</span>
            <Button variant="danger" size="sm" onClick={() => void batchDelete()}>
              <Trash2 size={14} /> 批量删除
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelection(new Set())}>
              取消
            </Button>
          </div>
        )}

        {loading && items.length === 0 ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<FolderOpen size={28} />}
            title={filtered ? '没有匹配的资产' : '资产库还是空的'}
            description={
              filtered
                ? '试试更换类型筛选、关闭仅收藏，或清空搜索词。'
                : '生成的图片和视频会自动收录到这里，也可以点击右上角上传本地文件。'
            }
            action={
              !filtered ? (
                <Button variant="secondary" loading={uploading} onClick={() => fileRef.current?.click()}>
                  <Upload size={14} /> 上传文件
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {items.map((a) => (
                <AssetCard
                  key={a.id}
                  asset={a}
                  selected={selection.has(a.id)}
                  selectionActive={selection.size > 0}
                  onToggleSelect={toggleSelect}
                  onToggleFavorite={(asset) => void toggleFavorite(asset)}
                  onOpen={setDetail}
                />
              ))}
            </div>
            {hasMore && (
              <div className="mt-5 flex justify-center">
                <Button variant="secondary" loading={loadingMore} onClick={() => void load(items.length, true)}>
                  加载更多（{items.length}/{total}）
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <AssetDetailDrawer
        asset={detail}
        onClose={() => setDetail(null)}
        onToggleFavorite={(asset) => void toggleFavorite(asset)}
        onDelete={(asset) => void deleteAsset(asset)}
      />
    </div>
  );
}
