import { useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, ChevronRight, Languages, Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import { Field, Textarea } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';

interface Props {
  prompt: string;
  onPromptChange: (v: string) => void;
  negative: string;
  onNegativeChange: (v: string) => void;
}

/** 提示词输入：主提示词 + 可折叠负面提示词 + AI 扩写 / 翻译 */
export function PromptBox({ prompt, onPromptChange, negative, onNegativeChange }: Props) {
  const [showNegative, setShowNegative] = useState(false);
  const [busy, setBusy] = useState<'expand' | 'translate' | null>(null);

  const runLlm = async (mode: 'expand' | 'translate') => {
    if (!prompt.trim()) {
      toast.error('请先输入提示词');
      return;
    }
    setBusy(mode);
    try {
      const res = await api.post<{ text: string }>('/api/llm/expand', { text: prompt, mode });
      onPromptChange(res.text);
      toast.success(mode === 'expand' ? '已扩写' : '已翻译');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '请求失败');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2">
      <Field label="提示词">
        <Textarea
          rows={4}
          autoFocus
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          placeholder="描述你想生成的画面…"
        />
      </Field>
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setShowNegative((v) => !v)}
          className="flex cursor-pointer items-center gap-0.5 text-xs text-fg-muted transition-colors hover:text-fg-secondary"
        >
          {showNegative ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          负面提示词
        </button>
        <div className="flex gap-0.5">
          <Button
            variant="ghost"
            size="sm"
            loading={busy === 'expand'}
            disabled={busy !== null}
            onClick={() => void runLlm('expand')}
          >
            {busy !== 'expand' && <Sparkles size={14} />}
            AI 扩写
          </Button>
          <Button
            variant="ghost"
            size="sm"
            loading={busy === 'translate'}
            disabled={busy !== null}
            onClick={() => void runLlm('translate')}
          >
            {busy !== 'translate' && <Languages size={14} />}
            译为英文
          </Button>
        </div>
      </div>
      {showNegative && (
        <Textarea
          rows={2}
          value={negative}
          onChange={(e) => onNegativeChange(e.target.value)}
          placeholder="不希望出现的内容…"
        />
      )}
    </div>
  );
}
