import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Film, Image as ImageIcon, ListPlus, Pencil, PlugZap, Plus, Trash2, Type } from 'lucide-react';
import type { ModelConfigDTO, ModelKind, SettingsDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useModelConfigs, useSettings } from '@/lib/queries';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Badge, Spinner } from '@/components/ui/misc';
import { ModelConfigDialog } from '@/components/settings/ModelConfigDialog';
import { BulkImportDialog } from '@/components/settings/BulkImportDialog';
import { PROTOCOL_LABELS } from '@/lib/protocol-presets';
import { cn } from '@/lib/utils';

const SECTIONS: { kind: ModelKind; title: string; icon: typeof Type }[] = [
  { kind: 'text', title: '文本模型', icon: Type },
  { kind: 'image', title: '图片模型', icon: ImageIcon },
  { kind: 'video', title: '视频模型', icon: Film },
];

type DefaultField = 'defaultTextModelId' | 'defaultImageModelId' | 'defaultVideoModelId';

const DEFAULT_FIELDS: { kind: ModelKind; field: DefaultField; label: string }[] = [
  { kind: 'text', field: 'defaultTextModelId', label: '默认文本模型' },
  { kind: 'image', field: 'defaultImageModelId', label: '默认图片模型' },
  { kind: 'video', field: 'defaultVideoModelId', label: '默认视频模型' },
];

function Switch({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      title={checked ? '已启用，点击停用' : '已停用，点击启用'}
      className={cn(
        'relative h-4.5 w-8 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-tungsten-500' : 'bg-ink-700',
      )}
    >
      <span
        className={cn(
          'absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full transition-transform',
          checked ? 'translate-x-3.5 bg-ink-950' : 'bg-fg-secondary',
        )}
      />
    </button>
  );
}

export default function SettingsPage() {
  const qc = useQueryClient();
  const { data: configs, isLoading } = useModelConfigs();
  const { data: settings } = useSettings();

  const [dialog, setDialog] = useState<{ kind: ModelKind; config?: ModelConfigDTO } | null>(null);
  const [bulkKind, setBulkKind] = useState<ModelKind | null>(null);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [conc, setConc] = useState('');

  useEffect(() => {
    if (settings) setConc(String(settings.maxGlobalConcurrency));
  }, [settings]);

  const patchSettings = useMutation({
    mutationFn: (body: Partial<SettingsDTO>) => api.patch<SettingsDTO>('/api/settings', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      toast.success('已保存');
    },
    onError: (e) => toast.error(e.message || '保存设置失败'),
  });

  const toggleEnabled = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      api.patch<ModelConfigDTO>(`/api/model-configs/${id}`, { enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['model-configs'] }),
    onError: (e) => toast.error(e.message || '更新状态失败'),
  });

  const deleteConfig = useMutation({
    mutationFn: (id: number) => api.del(`/api/model-configs/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['model-configs'] });
      toast.success('已删除');
    },
    onError: (e) => toast.error(e.message || '删除失败'),
  });

  const remove = (c: ModelConfigDTO) => {
    if (window.confirm(`确定删除模型「${c.name}」吗？删除后无法恢复。`)) {
      deleteConfig.mutate(c.id);
    }
  };

  const test = async (c: ModelConfigDTO) => {
    setTestingId(c.id);
    try {
      const r = await api.post<{ ok: boolean; message: string; latencyMs: number }>(
        `/api/model-configs/${c.id}/test`,
      );
      if (r.ok) toast.success(`${r.message} · ${r.latencyMs}ms`);
      else toast.error(r.message || '连接失败');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '连接测试失败');
    } finally {
      setTestingId(null);
    }
  };

  const commitConcurrency = () => {
    if (!settings) return;
    const n = Math.round(Number(conc));
    if (!Number.isFinite(n) || n < 1 || n > 16) {
      toast.error('全局并发上限需在 1-16 之间');
      setConc(String(settings.maxGlobalConcurrency));
      return;
    }
    if (n !== settings.maxGlobalConcurrency) patchSettings.mutate({ maxGlobalConcurrency: n });
  };

  const list = configs ?? [];

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <h1 className="text-sm font-semibold">模型配置</h1>
        <span className="text-xs text-fg-muted">接入你的生成模型</span>
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-3xl space-y-5">
          {/* 默认模型 */}
          <section className="rounded-card border border-line bg-ink-900 p-4">
            <div className="mb-3">
              <h2 className="text-sm font-semibold">默认模型</h2>
              <p className="mt-0.5 text-xs text-fg-muted">生成时未指定模型将使用这里的默认值</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {DEFAULT_FIELDS.map(({ kind, field, label }) => {
                const opts = list
                  .filter((c) => c.kind === kind && c.enabled)
                  .map((c) => ({ value: c.id, label: c.name }));
                return (
                  <Field key={field} label={label}>
                    <Select
                      value={settings?.[field] != null ? String(settings[field]) : ''}
                      options={[{ value: '', label: '未设置' }, ...opts]}
                      onChange={(e) =>
                        patchSettings.mutate({
                          [field]: e.target.value ? Number(e.target.value) : null,
                        } as Partial<SettingsDTO>)
                      }
                      disabled={!settings}
                    />
                  </Field>
                );
              })}
              <Field label="全局并发上限" hint="1-16">
                <Input
                  type="number"
                  min={1}
                  max={16}
                  value={conc}
                  onChange={(e) => setConc(e.target.value)}
                  onBlur={commitConcurrency}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  disabled={!settings}
                />
              </Field>
            </div>
          </section>

          {/* 三类模型列表 */}
          {isLoading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : (
            SECTIONS.map(({ kind, title, icon: Icon }) => {
              const items = list.filter((c) => c.kind === kind).sort((a, b) => a.sort - b.sort);
              return (
                <section key={kind} className="overflow-hidden rounded-card border border-line bg-ink-900">
                  <div className="flex items-center justify-between border-b border-line px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Icon size={15} className="text-fg-muted" />
                      <h2 className="text-sm font-semibold">{title}</h2>
                      <span className="meta-mono text-fg-muted">{items.length}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button variant="ghost" size="sm" onClick={() => setBulkKind(kind)}>
                        <ListPlus size={14} /> 批量导入
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setDialog({ kind })}>
                        <Plus size={14} /> 添加模型
                      </Button>
                    </div>
                  </div>
                  {items.length === 0 ? (
                    <p className="px-4 py-6 text-center text-xs text-fg-muted">
                      还没有接入{title}，点击右上角「添加模型」开始配置。
                    </p>
                  ) : (
                    <div className="divide-y divide-line">
                      {items.map((c) => (
                        <div key={c.id} className="flex items-center gap-3 px-4 py-3">
                          <Switch
                            checked={c.enabled}
                            disabled={toggleEnabled.isPending}
                            onChange={(enabled) => toggleEnabled.mutate({ id: c.id, enabled })}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  'truncate text-sm font-medium',
                                  !c.enabled && 'text-fg-muted',
                                )}
                              >
                                {c.name}
                              </span>
                              <Badge>{PROTOCOL_LABELS[c.protocol] ?? c.protocol}</Badge>
                            </div>
                            <div className="meta-mono mt-0.5 truncate text-fg-muted">{c.model || '—'}</div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              loading={testingId === c.id}
                              onClick={() => test(c)}
                            >
                              {testingId !== c.id && <PlugZap size={14} />} 测试连接
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDialog({ kind, config: c })}
                            >
                              <Pencil size={14} /> 编辑
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-danger hover:text-danger"
                              onClick={() => remove(c)}
                            >
                              <Trash2 size={14} /> 删除
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      </div>

      {dialog && (
        <ModelConfigDialog open onClose={() => setDialog(null)} kind={dialog.kind} config={dialog.config} />
      )}
      {bulkKind && <BulkImportDialog open onClose={() => setBulkKind(null)} kind={bulkKind} />}
    </div>
  );
}
