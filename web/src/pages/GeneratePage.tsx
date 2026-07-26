import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Wand2 } from 'lucide-react';
import type { AssetDTO, GenerateInput, TaskDTO } from '@aigc/shared';
import { useGenerate, useModelConfigs } from '@/lib/queries';
import { Button } from '@/components/ui/Button';
import { MODES, ModeSwitcher, type WorkMode } from '@/components/generate/ModeSwitcher';
import { PromptBox } from '@/components/generate/PromptBox';
import { ParamsPanel, RATIO_PRESETS } from '@/components/generate/ParamsPanel';
import { ResultFeed } from '@/components/generate/ResultFeed';

const STORAGE_KEY = 'generate-state';

interface Persisted {
  mode?: WorkMode;
  modelIds?: Partial<Record<WorkMode, number>>;
  ratio?: string;
  duration?: number;
  seed?: string;
  count?: number;
}

function loadPersisted(): Persisted {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Persisted;
  } catch {
    /* 损坏的存档直接忽略 */
  }
  return {};
}

/** 生成工作台：左侧参数区 + 右侧结果流 */
export default function GeneratePage() {
  const [init] = useState(loadPersisted);
  const [mode, setMode] = useState<WorkMode>(() =>
    MODES.some((m) => m.value === init.mode) ? (init.mode as WorkMode) : 't2i',
  );
  const [prompt, setPrompt] = useState('');
  const [negative, setNegative] = useState('');
  const [modelIds, setModelIds] = useState<Partial<Record<WorkMode, number>>>(() => init.modelIds ?? {});
  const [ratio, setRatio] = useState(() =>
    RATIO_PRESETS.some((p) => p.ratio === init.ratio) ? (init.ratio as string) : '1:1',
  );
  const [duration, setDuration] = useState(() =>
    typeof init.duration === 'number' ? Math.min(15, Math.max(1, init.duration)) : 5,
  );
  const [seed, setSeed] = useState(() => (typeof init.seed === 'string' ? init.seed : ''));
  const [count, setCount] = useState(() =>
    typeof init.count === 'number' ? Math.min(4, Math.max(1, init.count)) : 1,
  );
  const [refAsset, setRefAsset] = useState<AssetDTO | null>(null);
  const [tailAsset, setTailAsset] = useState<AssetDTO | null>(null);

  const generate = useGenerate();

  const isImageMode = mode === 't2i' || mode === 'i2i';
  const isVideoMode = !isImageMode;
  const needsRef = mode === 'i2i' || mode === 'i2v' || mode === 'v2v';
  const refKind = mode === 'v2v' ? 'video' : 'image';

  const { data: modelData, isLoading: modelsLoading } = useModelConfigs(isImageMode ? 'image' : 'video');
  const models = useMemo(
    () => (modelData ?? []).filter((m) => m.enabled).sort((a, b) => a.sort - b.sort),
    [modelData],
  );
  const modelId = modelIds[mode];

  /* 资产库「复用参数」带入：读取一次性 prefill 并清除 */
  useEffect(() => {
    try {
      const raw = localStorage.getItem('generate-prefill');
      if (!raw) return;
      localStorage.removeItem('generate-prefill');
      const p = JSON.parse(raw) as {
        mode?: WorkMode;
        prompt?: string;
        negativePrompt?: string;
        seed?: number;
        width?: number;
        height?: number;
        duration?: number;
      };
      if (p.mode && MODES.some((m) => m.value === p.mode)) setMode(p.mode);
      if (typeof p.prompt === 'string') setPrompt(p.prompt);
      if (typeof p.negativePrompt === 'string') setNegative(p.negativePrompt);
      if (p.seed != null) setSeed(String(p.seed));
      if (typeof p.duration === 'number') setDuration(Math.min(15, Math.max(1, Math.round(p.duration))));
      if (p.width && p.height) {
        const match = RATIO_PRESETS.find(
          (r) => Math.abs(r.width / r.height - p.width! / p.height!) < 0.05,
        );
        if (match) setRatio(match.ratio);
      }
    } catch {
      /* 损坏的 prefill 忽略 */
    }
  }, []);

  /* 持久化最近使用的模式与参数 */
  useEffect(() => {
    const data: Persisted = { mode, modelIds, ratio, duration, seed, count };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* 存储不可用时静默 */
    }
  }, [mode, modelIds, ratio, duration, seed, count]);

  /* 当前模式没有有效模型时，自动选中第一个可用模型 */
  useEffect(() => {
    if (!models.length) return;
    setModelIds((prev) => {
      const cur = prev[mode];
      if (cur != null && models.some((m) => m.id === cur)) return prev;
      return { ...prev, [mode]: models[0].id };
    });
  }, [models, mode]);

  /* 切换模式后清掉类型不匹配的参考素材 */
  useEffect(() => {
    setRefAsset((prev) => (prev && prev.kind !== refKind ? null : prev));
  }, [refKind]);

  const disabledReason = useMemo(() => {
    if (modelId == null) return models.length ? '请选择模型' : '请先添加并启用模型';
    if (mode === 'i2i' && !refAsset) return '请选择参考图';
    if (mode === 'i2v' && !refAsset) return '请选择首帧图';
    if (mode === 'v2v' && !refAsset) return '请选择输入视频';
    if ((mode === 't2i' || mode === 't2v' || mode === 'i2i') && !prompt.trim()) return '请输入提示词';
    return null;
  }, [modelId, models.length, mode, refAsset, prompt]);

  const submit = () => {
    if (disabledReason || modelId == null) return;
    const preset = RATIO_PRESETS.find((p) => p.ratio === ratio) ?? RATIO_PRESETS[0];
    const input: GenerateInput = {
      aspectRatio: preset.ratio,
      width: preset.width,
      height: preset.height,
    };
    if (prompt.trim()) input.prompt = prompt.trim();
    if (negative.trim()) input.negativePrompt = negative.trim();
    if (isVideoMode) input.duration = duration;
    if (seed.trim() !== '' && Number.isFinite(Number(seed))) input.seed = Number(seed);
    if (isImageMode) input.count = count;
    if (needsRef && refAsset) input.refAssetIds = [refAsset.id];
    if (mode === 'i2v' && tailAsset) input.tailAssetId = tailAsset.id;

    generate.mutate(
      {
        type: mode,
        modelConfigId: modelId,
        input: input as unknown as Record<string, unknown>,
        origin: 'workbench',
      },
      {
        onSuccess: () => toast.success('任务已提交'),
        onError: (err) => toast.error(err instanceof Error ? err.message : '提交失败'),
      },
    );
  };

  const rerun = (task: TaskDTO) => {
    if (task.modelConfigId == null) {
      toast.error('原任务缺少模型配置，无法再次生成');
      return;
    }
    generate.mutate(
      {
        type: task.type,
        modelConfigId: task.modelConfigId,
        input: task.input as unknown as Record<string, unknown>,
        origin: 'workbench',
      },
      {
        onSuccess: () => toast.success('任务已提交'),
        onError: (err) => toast.error(err instanceof Error ? err.message : '提交失败'),
      },
    );
  };

  const useAsRef = (asset: AssetDTO, m: 'i2i' | 'i2v') => {
    setMode(m);
    setRefAsset(asset);
    toast.success(m === 'i2i' ? '已设为参考图' : '已设为首帧图');
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <h1 className="text-sm font-semibold">生成工作台</h1>
        <span className="text-xs text-fg-muted">文生图 · 图生图 · 视频生成</span>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[340px] shrink-0 flex-col border-r border-line">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            <ModeSwitcher value={mode} onChange={setMode} />
            <PromptBox
              prompt={prompt}
              onPromptChange={setPrompt}
              negative={negative}
              onNegativeChange={setNegative}
            />
            <ParamsPanel
              mode={mode}
              models={models}
              modelsLoading={modelsLoading}
              modelId={modelId}
              onModelChange={(id) => setModelIds((prev) => ({ ...prev, [mode]: id }))}
              ratio={ratio}
              onRatioChange={setRatio}
              duration={duration}
              onDurationChange={setDuration}
              seed={seed}
              onSeedChange={setSeed}
              count={count}
              onCountChange={setCount}
              refAsset={refAsset}
              onRefChange={setRefAsset}
              tailAsset={tailAsset}
              onTailChange={setTailAsset}
            />
          </div>
          <div className="shrink-0 border-t border-line p-4">
            <Button
              variant="primary"
              size="lg"
              className="w-full"
              disabled={!!disabledReason}
              loading={generate.isPending}
              onClick={submit}
            >
              {!generate.isPending && <Wand2 size={16} />}
              开始生成
            </Button>
            {disabledReason && (
              <p className="mt-2 text-center text-xs text-fg-muted">{disabledReason}</p>
            )}
          </div>
        </aside>
        <section className="min-w-0 flex-1 overflow-y-auto p-4">
          <ResultFeed onRerun={rerun} onUseAsRef={useAsRef} />
        </section>
      </div>
    </div>
  );
}
