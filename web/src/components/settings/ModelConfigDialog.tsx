import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import type { ComfyTemplate, ModelConfigDTO, ModelKind } from '@aigc/shared';
import { api } from '@/lib/api';
import { useProtocols } from '@/lib/queries';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { PROTOCOL_LABELS, PROTOCOL_PRESETS } from '@/lib/protocol-presets';

interface Props {
  open: boolean;
  onClose: () => void;
  kind: ModelKind;
  /** 传入则为编辑，否则为新建 */
  config?: ModelConfigDTO;
}

const KIND_LABELS: Record<ModelKind, string> = { text: '文本', image: '图片', video: '视频' };

const INJECT_KEYS = ['prompt', 'negativePrompt', 'image', 'video', 'seed', 'width', 'height', 'duration'];
const CUSTOM_KEY = '__custom__';

interface InjectRow {
  key: string;
  /** key 是否为自定义输入 */
  custom: boolean;
  nodeId: string;
  field: string;
}

export function ModelConfigDialog({ open, onClose, kind, config }: Props) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={config ? `编辑${KIND_LABELS[kind]}模型` : `添加${KIND_LABELS[kind]}模型`}
      width="max-w-xl"
    >
      {/* Dialog 关闭即卸载，key 保证切换编辑对象时表单重置 */}
      <ConfigForm key={config?.id ?? 'new'} kind={kind} config={config} onClose={onClose} />
    </Dialog>
  );
}

function ConfigForm({ kind, config, onClose }: { kind: ModelKind; config?: ModelConfigDTO; onClose: () => void }) {
  const { data: protocols } = useProtocols();
  const qc = useQueryClient();

  const [name, setName] = useState(config?.name ?? '');
  const [protocol, setProtocol] = useState(config?.protocol ?? '');
  const [baseUrl, setBaseUrl] = useState(config?.baseUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(config?.model ?? '');
  const [paramsText, setParamsText] = useState(() => {
    const p = { ...(config?.params ?? {}) } as Record<string, unknown>;
    delete p.concurrency;
    return Object.keys(p).length ? JSON.stringify(p, null, 2) : '';
  });
  const [concurrency, setConcurrency] = useState(() => {
    const c = config?.params?.concurrency;
    return typeof c === 'number' ? String(c) : '';
  });
  const [workflowText, setWorkflowText] = useState(() =>
    config?.comfyTemplate?.workflow ? JSON.stringify(config.comfyTemplate.workflow, null, 2) : '',
  );
  const [rows, setRows] = useState<InjectRow[]>(() =>
    (config?.comfyTemplate?.inputs ?? []).map((i) => ({
      key: i.key,
      custom: !INJECT_KEYS.includes(i.key),
      nodeId: i.nodeId,
      field: i.field,
    })),
  );

  const kindProtocols = protocols?.[kind] ?? [];

  // 新建时协议列表到达后默认选中第一项并应用预填
  useEffect(() => {
    if (!protocol && kindProtocols.length > 0) {
      const first = kindProtocols[0];
      setProtocol(first);
      const preset = PROTOCOL_PRESETS[first];
      if (preset && !config) setBaseUrl(preset.baseUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kindProtocols.length]);

  const protocolOptions = (kindProtocols.length ? kindProtocols : protocol ? [protocol] : []).map((p) => ({
    value: p,
    label: PROTOCOL_LABELS[p] ?? p,
  }));

  const preset = PROTOCOL_PRESETS[protocol];
  const isComfy = protocol.startsWith('comfyui');

  const onProtocolChange = (p: string) => {
    setProtocol(p);
    const next = PROTOCOL_PRESETS[p];
    if (next) setBaseUrl(next.baseUrl);
  };

  const saveMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      config
        ? api.patch<ModelConfigDTO>(`/api/model-configs/${config.id}`, body)
        : api.post<ModelConfigDTO>('/api/model-configs', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['model-configs'] });
      toast.success(config ? '已保存修改' : '已添加模型');
      onClose();
    },
    onError: (e) => toast.error(e.message || '保存失败'),
  });

  const save = () => {
    if (!name.trim()) {
      toast.error('请填写模型名称');
      return;
    }
    if (!protocol) {
      toast.error('请选择协议');
      return;
    }

    let params: Record<string, unknown> = {};
    if (paramsText.trim()) {
      try {
        const parsed: unknown = JSON.parse(paramsText);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error();
        params = parsed as Record<string, unknown>;
      } catch {
        toast.error('默认参数不是合法的 JSON 对象');
        return;
      }
    }

    if (concurrency.trim()) {
      const c = Number(concurrency);
      if (!Number.isInteger(c) || c < 1) {
        toast.error('并发上限需为不小于 1 的整数');
        return;
      }
      params.concurrency = c;
    } else {
      delete params.concurrency;
    }

    let comfyTemplate: ComfyTemplate | null = null;
    if (isComfy) {
      if (workflowText.trim()) {
        let workflow: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(workflowText);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error();
          workflow = parsed as Record<string, unknown>;
        } catch {
          toast.error('ComfyUI 工作流不是合法的 JSON 对象');
          return;
        }
        comfyTemplate = {
          workflow,
          inputs: rows
            .filter((r) => r.key.trim() && r.nodeId.trim() && r.field.trim())
            .map((r) => ({ key: r.key.trim(), nodeId: r.nodeId.trim(), field: r.field.trim() })),
        };
      } else if (rows.length > 0) {
        toast.error('请先粘贴 ComfyUI 工作流 JSON');
        return;
      }
    }

    const body: Record<string, unknown> = {
      kind,
      name: name.trim(),
      protocol,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      params,
      ...(isComfy ? { comfyTemplate } : {}),
    };
    if (config) {
      // 编辑时留空表示不修改 API Key
      if (apiKey.trim()) body.apiKey = apiKey.trim();
    } else {
      body.apiKey = apiKey.trim();
    }
    saveMutation.mutate(body);
  };

  const updateRow = (idx: number, patch: Partial<InjectRow>) =>
    setRows((rs) => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：万相 2.2" autoFocus />
        </Field>
        <Field label="协议">
          <Select
            value={protocol}
            options={protocolOptions}
            placeholder="选择协议"
            onChange={(e) => onProtocolChange(e.target.value)}
          />
        </Field>
      </div>

      {preset?.hint && <p className="text-[11px] leading-relaxed text-fg-muted">{preset.hint}</p>}

      <Field label="Base URL">
        <Input
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder={preset?.baseUrl || 'https://…'}
          className="meta-mono"
        />
      </Field>

      {!isComfy && (
        <Field label="API Key" hint={config ? '留空则不修改' : undefined}>
          <Input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={config ? '留空则不修改' : 'sk-…'}
            autoComplete="new-password"
          />
        </Field>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="模型名">
          <Input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={preset?.modelPlaceholder || ''}
            className="meta-mono"
          />
        </Field>
        <Field label="并发上限" hint="留空用全局值">
          <Input
            type="number"
            min={1}
            value={concurrency}
            onChange={(e) => setConcurrency(e.target.value)}
            placeholder="如 2"
          />
        </Field>
      </div>

      <Field label="默认参数（JSON）" hint="随每次生成请求合并发送">
        <Textarea
          value={paramsText}
          onChange={(e) => setParamsText(e.target.value)}
          rows={4}
          placeholder={'{\n  "maxDuration": 10\n}'}
          className="font-mono text-xs"
        />
      </Field>

      {isComfy && (
        <div className="space-y-3 rounded-card border border-line bg-ink-850 p-3">
          <div className="text-xs font-medium text-fg-secondary">ComfyUI 模板</div>
          <Field label="工作流 JSON" hint="ComfyUI 导出的 API 格式">
            <Textarea
              value={workflowText}
              onChange={(e) => setWorkflowText(e.target.value)}
              rows={6}
              placeholder="在 ComfyUI 中「导出（API 格式）」后，把 JSON 粘贴到这里"
              className="font-mono text-xs"
            />
          </Field>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-fg-secondary">注入点映射</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setRows((rs) => [...rs, { key: 'prompt', custom: false, nodeId: '', field: 'text' }])}
              >
                <Plus size={14} /> 添加注入点
              </Button>
            </div>
            {rows.length === 0 ? (
              <p className="text-[11px] leading-relaxed text-fg-muted">
                尚未配置注入点。生成时会把提示词、种子等参数写入 workflow[节点 ID].inputs[字段]。
              </p>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-[1fr_1fr_1fr_32px] gap-2 text-[11px] text-fg-muted">
                  <span>参数</span>
                  <span>节点 ID</span>
                  <span>字段</span>
                  <span />
                </div>
                {rows.map((row, i) => (
                  <div key={i} className="grid grid-cols-[1fr_1fr_1fr_32px] items-start gap-2">
                    <div className="space-y-1">
                      <Select
                        value={row.custom ? CUSTOM_KEY : row.key}
                        options={[
                          ...INJECT_KEYS.map((k) => ({ value: k, label: k })),
                          { value: CUSTOM_KEY, label: '自定义' },
                        ]}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === CUSTOM_KEY) updateRow(i, { custom: true, key: '' });
                          else updateRow(i, { custom: false, key: v });
                        }}
                      />
                      {row.custom && (
                        <Input
                          value={row.key}
                          onChange={(e) => updateRow(i, { key: e.target.value })}
                          placeholder="自定义 key"
                          className="h-7 text-xs"
                        />
                      )}
                    </div>
                    <Input
                      value={row.nodeId}
                      onChange={(e) => updateRow(i, { nodeId: e.target.value })}
                      placeholder="如 6"
                      className="meta-mono"
                    />
                    <Input
                      value={row.field}
                      onChange={(e) => updateRow(i, { field: e.target.value })}
                      placeholder="如 text"
                      className="meta-mono"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="删除注入点"
                      onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" onClick={onClose}>
          取消
        </Button>
        <Button variant="primary" loading={saveMutation.isPending} onClick={save}>
          {config ? '保存修改' : '添加模型'}
        </Button>
      </div>
    </div>
  );
}
