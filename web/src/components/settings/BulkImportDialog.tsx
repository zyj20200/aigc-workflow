import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ListChecks, Search } from 'lucide-react';
import type { ModelKind } from '@aigc/shared';
import { api } from '@/lib/api';
import { useProtocols } from '@/lib/queries';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { PROTOCOL_LABELS, PROTOCOL_PRESETS } from '@/lib/protocol-presets';

interface Props {
  open: boolean;
  onClose: () => void;
  kind: ModelKind;
}

const KIND_LABELS: Record<ModelKind, string> = { text: '文本', image: '图片', video: '视频' };

export function BulkImportDialog({ open, onClose, kind }: Props) {
  return (
    <Dialog open={open} onClose={onClose} title={`批量导入${KIND_LABELS[kind]}模型`} width="max-w-xl">
      <ImportForm kind={kind} onClose={onClose} />
    </Dialog>
  );
}

function ImportForm({ kind, onClose }: { kind: ModelKind; onClose: () => void }) {
  const { data: protocols } = useProtocols();
  const qc = useQueryClient();

  const [protocol, setProtocol] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');

  const kindProtocols = protocols?.[kind] ?? [];

  // 协议列表到达后默认选中第一个 openai-* 协议并预填 Base URL
  useEffect(() => {
    if (!protocol && kindProtocols.length > 0) {
      const first = kindProtocols.find((p) => p.startsWith('openai-')) ?? kindProtocols[0];
      setProtocol(first);
      const preset = PROTOCOL_PRESETS[first];
      if (preset) setBaseUrl(preset.baseUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kindProtocols.length]);

  const protocolOptions = kindProtocols.map((p) => ({ value: p, label: PROTOCOL_LABELS[p] ?? p }));

  const onProtocolChange = (p: string) => {
    setProtocol(p);
    const preset = PROTOCOL_PRESETS[p];
    if (preset) setBaseUrl(preset.baseUrl);
  };

  const fetchModels = useMutation({
    mutationFn: () =>
      api.post<{ models: string[] }>('/api/model-configs/list-remote', {
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      }),
    onSuccess: (r) => {
      setModels(r.models);
      setSelected(new Set());
      setFilter('');
      if (r.models.length === 0) toast.info('该服务未返回任何模型');
    },
    onError: (e) => toast.error(e.message || '获取模型列表失败'),
  });

  const bulkImport = useMutation({
    mutationFn: () =>
      api.post<{ created: number; skipped: number }>('/api/model-configs/bulk', {
        kind,
        protocol,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        models: [...selected],
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['model-configs'] });
      toast.success(`已添加 ${r.created} 个模型${r.skipped > 0 ? `，跳过 ${r.skipped} 个已存在` : ''}`);
      onClose();
    },
    onError: (e) => toast.error(e.message || '批量导入失败'),
  });

  const filtered = useMemo(() => {
    if (!models) return [];
    const q = filter.trim().toLowerCase();
    return q ? models.filter((m) => m.toLowerCase().includes(q)) : models;
  }, [models, filter]);

  const toggle = (m: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });

  const fetchList = () => {
    if (!baseUrl.trim()) {
      toast.error('请先填写 Base URL');
      return;
    }
    fetchModels.mutate();
  };

  const submit = () => {
    if (!protocol) {
      toast.error('请选择协议');
      return;
    }
    if (selected.size === 0) {
      toast.error('请先勾选要添加的模型');
      return;
    }
    bulkImport.mutate();
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="协议">
          <Select
            value={protocol}
            options={protocolOptions}
            placeholder="选择协议"
            onChange={(e) => onProtocolChange(e.target.value)}
          />
        </Field>
        <Field label="API Key" hint="可选">
          <Input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="sk-…"
            autoComplete="new-password"
          />
        </Field>
      </div>

      <Field label="Base URL">
        <Input
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder={PROTOCOL_PRESETS[protocol]?.baseUrl || 'https://…'}
          className="meta-mono"
        />
      </Field>

      <Button variant="secondary" size="sm" loading={fetchModels.isPending} onClick={fetchList}>
        {!fetchModels.isPending && <ListChecks size={14} />} 获取模型列表
      </Button>

      {models && (
        <div className="space-y-2">
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-muted" />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="搜索模型…"
              className="pl-7.5"
            />
          </div>
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="cursor-pointer text-tungsten-400 hover:text-tungsten-300"
                onClick={() => setSelected((s) => new Set([...s, ...filtered]))}
              >
                全选
              </button>
              <button
                type="button"
                className="cursor-pointer text-fg-muted hover:text-fg"
                onClick={() => setSelected(new Set())}
              >
                清空
              </button>
            </div>
            <span className="meta-mono text-fg-muted">
              已选 {selected.size} / 共 {models.length}
            </span>
          </div>
          {filtered.length === 0 ? (
            <p className="rounded-control border border-line bg-ink-850 px-3 py-4 text-center text-xs text-fg-muted">
              {models.length === 0 ? '该服务未返回任何模型' : '没有匹配的模型'}
            </p>
          ) : (
            <div className="max-h-64 overflow-y-auto rounded-control border border-line bg-ink-850">
              {filtered.map((m) => (
                <label
                  key={m}
                  className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs hover:bg-ink-800"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(m)}
                    onChange={() => toggle(m)}
                    className="accent-tungsten-500"
                  />
                  <span className="meta-mono truncate">{m}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" onClick={onClose}>
          取消
        </Button>
        <Button
          variant="primary"
          disabled={selected.size === 0}
          loading={bulkImport.isPending}
          onClick={submit}
        >
          添加所选 ({selected.size})
        </Button>
      </div>
    </div>
  );
}
