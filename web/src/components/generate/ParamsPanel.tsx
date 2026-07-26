import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Dices, Minus, Plus } from 'lucide-react';
import type { AssetDTO, ModelConfigDTO } from '@aigc/shared';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { RefPicker } from './RefPicker';
import type { WorkMode } from './ModeSwitcher';
import { cn } from '@/lib/utils';

/** 比例预设：ratio → 具体尺寸 */
export const RATIO_PRESETS: { ratio: string; width: number; height: number }[] = [
  { ratio: '1:1', width: 1024, height: 1024 },
  { ratio: '4:3', width: 1152, height: 864 },
  { ratio: '3:4', width: 864, height: 1152 },
  { ratio: '16:9', width: 1280, height: 720 },
  { ratio: '9:16', width: 720, height: 1280 },
];

interface Props {
  mode: WorkMode;
  /** 已启用、按当前模式过滤后的模型列表 */
  models: ModelConfigDTO[];
  modelsLoading: boolean;
  modelId?: number;
  onModelChange: (id: number) => void;
  ratio: string;
  onRatioChange: (ratio: string) => void;
  duration: number;
  onDurationChange: (n: number) => void;
  seed: string;
  onSeedChange: (s: string) => void;
  count: number;
  onCountChange: (n: number) => void;
  refAsset: AssetDTO | null;
  onRefChange: (a: AssetDTO | null) => void;
  tailAsset: AssetDTO | null;
  onTailChange: (a: AssetDTO | null) => void;
}

function Group({ label, right, children }: { label: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-xs font-medium text-fg-secondary">{label}</span>
        {right}
      </div>
      {children}
    </div>
  );
}

/** 按模式渲染生成参数表单 */
export function ParamsPanel(props: Props) {
  const { mode, models, modelsLoading, modelId, onModelChange } = props;
  const isImageMode = mode === 't2i' || mode === 'i2i';
  const isVideoMode = !isImageMode;

  return (
    <div className="space-y-4">
      {!modelsLoading && models.length === 0 ? (
        <Group label="模型">
          <div className="rounded-control border border-dashed border-line-strong p-3 text-xs leading-relaxed text-fg-muted">
            还没有可用的{isImageMode ? '图片' : '视频'}模型，
            <Link to="/settings" className="text-tungsten-400 transition-colors hover:text-tungsten-300">
              先去模型配置添加模型
            </Link>
          </div>
        </Group>
      ) : (
        <Field label="模型">
          <Select
            value={modelId ?? ''}
            onChange={(e) => onModelChange(Number(e.target.value))}
            placeholder="选择模型"
            disabled={modelsLoading}
            options={models.map((m) => ({ value: m.id, label: m.name }))}
          />
        </Field>
      )}

      {mode === 'i2i' && (
        <RefPicker kind="image" label="参考图" asset={props.refAsset} onChange={props.onRefChange} />
      )}
      {mode === 'i2v' && (
        <>
          <RefPicker kind="image" label="首帧图" asset={props.refAsset} onChange={props.onRefChange} />
          <RefPicker kind="image" label="尾帧图" hint="可选" asset={props.tailAsset} onChange={props.onTailChange} />
        </>
      )}
      {mode === 'v2v' && (
        <RefPicker kind="video" label="输入视频" asset={props.refAsset} onChange={props.onRefChange} />
      )}

      <Group label="比例">
        <div className="flex flex-wrap gap-1.5">
          {RATIO_PRESETS.map((p) => {
            const active = p.ratio === props.ratio;
            const landscape = p.width >= p.height;
            return (
              <button
                key={p.ratio}
                type="button"
                title={`${p.width}×${p.height}`}
                onClick={() => props.onRatioChange(p.ratio)}
                className={cn(
                  'flex cursor-pointer items-center gap-1.5 rounded-[6px] border px-2 py-1.5 transition-colors',
                  active
                    ? 'border-tungsten-500/60 bg-tungsten-500/10 text-tungsten-400'
                    : 'border-line-strong text-fg-secondary hover:bg-ink-800 hover:text-fg',
                )}
              >
                <span
                  className="block rounded-[2px] border border-current opacity-70"
                  style={{
                    width: landscape ? 13 : Math.round((13 * p.width) / p.height),
                    height: landscape ? Math.round((13 * p.height) / p.width) : 13,
                  }}
                />
                <span className="meta-mono">{p.ratio}</span>
              </button>
            );
          })}
        </div>
      </Group>

      {isVideoMode && (
        <Group label="时长" right={<span className="meta-mono text-tungsten-400">{props.duration}s</span>}>
          <input
            type="range"
            min={1}
            max={15}
            step={1}
            value={props.duration}
            onChange={(e) => props.onDurationChange(Number(e.target.value))}
            className="w-full cursor-pointer accent-tungsten-500"
          />
          <div className="mt-0.5 flex justify-between">
            <span className="meta-mono text-fg-muted">1s</span>
            <span className="meta-mono text-fg-muted">15s</span>
          </div>
        </Group>
      )}

      {isImageMode && (
        <Group label="数量" right={<span className="text-[11px] text-fg-muted">每次 1-4 张</span>}>
          <div className="flex h-8.5 w-fit items-center rounded-control border border-line-strong bg-ink-900">
            <button
              type="button"
              disabled={props.count <= 1}
              onClick={() => props.onCountChange(props.count - 1)}
              className="flex h-full w-9 cursor-pointer items-center justify-center text-fg-secondary transition-colors hover:text-fg disabled:cursor-not-allowed disabled:opacity-30"
            >
              <Minus size={14} />
            </button>
            <span className="meta-mono w-8 border-x border-line text-center leading-8 text-fg">{props.count}</span>
            <button
              type="button"
              disabled={props.count >= 4}
              onClick={() => props.onCountChange(props.count + 1)}
              className="flex h-full w-9 cursor-pointer items-center justify-center text-fg-secondary transition-colors hover:text-fg disabled:cursor-not-allowed disabled:opacity-30"
            >
              <Plus size={14} />
            </button>
          </div>
        </Group>
      )}

      <Group label="种子" right={<span className="text-[11px] text-fg-muted">留空为随机</span>}>
        <div className="flex gap-1.5">
          <Input
            type="number"
            min={0}
            placeholder="随机"
            value={props.seed}
            onChange={(e) => props.onSeedChange(e.target.value)}
            className="meta-mono flex-1"
          />
          <button
            type="button"
            title="随机一个种子"
            onClick={() => props.onSeedChange(String(Math.floor(Math.random() * 2 ** 31)))}
            className="flex h-8.5 w-9 shrink-0 cursor-pointer items-center justify-center rounded-control border border-line-strong bg-ink-900 text-fg-secondary transition-colors hover:bg-ink-800 hover:text-fg"
          >
            <Dices size={15} />
          </button>
        </div>
      </Group>
    </div>
  );
}
