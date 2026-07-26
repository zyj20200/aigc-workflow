import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Wand2 } from 'lucide-react';
import type { VideoProjectDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Input';

interface Props {
  project: VideoProjectDTO;
  /** 剧本生成成功后切到分镜步骤 */
  onGenerated: () => void;
}

type EditablePatch = Partial<Pick<VideoProjectDTO, 'idea' | 'style' | 'targetDuration' | 'script'>>;

/** 常用风格预设（可下拉选择，也可自由输入） */
const STYLE_PRESETS = [
  '电影感写实，暖色调',
  '赛博朋克插画风',
  '日系动漫风格',
  '国风水墨',
  '3D 皮克斯动画',
  '手绘水彩插画',
  '黑白胶片纪实',
  '像素艺术复古',
  '蒸汽波霓虹',
  '纪录片自然光',
];

function clampTarget(v: string | number): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 30;
  return Math.min(600, Math.max(5, n));
}

/** 第一步：创意输入 + AI 生成剧本与分镜 + 剧本手工编辑 */
export function ScriptStep({ project, onGenerated }: Props) {
  const qc = useQueryClient();
  const [idea, setIdea] = useState(project.idea);
  const [style, setStyle] = useState(project.style);
  const [target, setTarget] = useState(String(project.targetDuration || 30));
  const [script, setScript] = useState(project.script);
  const [generating, setGenerating] = useState(false);
  /** 正在聚焦编辑的字段名：服务端数据刷新时跳过该字段的同步，避免覆盖输入 */
  const focusedRef = useRef<string | null>(null);
  const ideaTimer = useRef<number | null>(null);

  useEffect(() => {
    if (focusedRef.current !== 'idea') setIdea(project.idea);
  }, [project.idea]);
  useEffect(() => {
    if (focusedRef.current !== 'style') setStyle(project.style);
  }, [project.style]);
  useEffect(() => {
    if (focusedRef.current !== 'target') setTarget(String(project.targetDuration || 30));
  }, [project.targetDuration]);
  useEffect(() => {
    if (focusedRef.current !== 'script') setScript(project.script);
  }, [project.script]);
  useEffect(
    () => () => {
      if (ideaTimer.current != null) window.clearTimeout(ideaTimer.current);
    },
    [],
  );

  const save = async (patch: EditablePatch) => {
    try {
      const row = await api.patch<VideoProjectDTO>(`/api/video-projects/${project.id}`, patch);
      qc.setQueryData(['video-project', project.id], row);
      void qc.invalidateQueries({ queryKey: ['video-projects'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    }
  };

  const onIdeaChange = (v: string) => {
    setIdea(v);
    if (ideaTimer.current != null) window.clearTimeout(ideaTimer.current);
    ideaTimer.current = window.setTimeout(() => {
      ideaTimer.current = null;
      void save({ idea: v });
    }, 800);
  };

  const onIdeaBlur = () => {
    focusedRef.current = null;
    if (ideaTimer.current != null) {
      window.clearTimeout(ideaTimer.current);
      ideaTimer.current = null;
    }
    if (idea !== project.idea) void save({ idea });
  };

  const onTargetBlur = () => {
    focusedRef.current = null;
    const clamped = clampTarget(target);
    setTarget(String(clamped));
    if (clamped !== project.targetDuration) void save({ targetDuration: clamped });
  };

  const generate = async () => {
    if (!idea.trim()) {
      toast.error('请先填写创意/主题');
      return;
    }
    if (
      project.shots.length > 0 &&
      !window.confirm('重新生成将覆盖现有剧本与分镜表，确定继续？')
    ) {
      return;
    }
    setGenerating(true);
    try {
      const row = await api.post<VideoProjectDTO>(`/api/video-projects/${project.id}/script`, {
        idea: idea.trim(),
        style: style.trim(),
        targetDuration: clampTarget(target),
      });
      qc.setQueryData(['video-project', project.id], row);
      void qc.invalidateQueries({ queryKey: ['video-projects'] });
      toast.success(`已生成 ${row.shots.length} 个分镜`);
      onGenerated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '剧本生成失败');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Field label="创意/主题">
        <Textarea
          rows={3}
          value={idea}
          placeholder="例：一只机器猫在雨夜的城市屋顶追逐一群霓虹蝴蝶，最终在天台温室找到归宿……"
          onFocus={() => {
            focusedRef.current = 'idea';
          }}
          onChange={(e) => onIdeaChange(e.target.value)}
          onBlur={onIdeaBlur}
        />
      </Field>

      <div className="grid grid-cols-[1fr_150px] gap-3">
        <Field label="风格" hint="可下拉选择或自由输入">
          <Input
            list="video-style-presets"
            value={style}
            placeholder="如：赛博朋克插画风"
            onFocus={() => {
              focusedRef.current = 'style';
            }}
            onChange={(e) => setStyle(e.target.value)}
            onBlur={() => {
              focusedRef.current = null;
              if (style !== project.style) void save({ style: style.trim() });
            }}
          />
          <datalist id="video-style-presets">
            {STYLE_PRESETS.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </Field>
        <Field label="目标总时长" hint="5-600 秒">
          <div className="relative">
            <Input
              type="number"
              min={5}
              max={600}
              value={target}
              onFocus={() => {
                focusedRef.current = 'target';
              }}
              onChange={(e) => setTarget(e.target.value)}
              onBlur={onTargetBlur}
              className="pr-8"
            />
            <span className="meta-mono absolute right-3 top-1/2 -translate-y-1/2 text-fg-muted">s</span>
          </div>
        </Field>
      </div>

      <Button variant="primary" loading={generating} onClick={() => void generate()}>
        {!generating && <Wand2 size={15} />}
        AI 生成剧本与分镜
      </Button>

      <Field label="剧本" hint="可直接手写或修改剧本；分镜表在下一步单独编辑">
        <Textarea
          rows={10}
          value={script}
          placeholder="AI 生成后会填充到这里，也可以直接手写……"
          onFocus={() => {
            focusedRef.current = 'script';
          }}
          onChange={(e) => setScript(e.target.value)}
          onBlur={() => {
            focusedRef.current = null;
            if (script !== project.script) void save({ script });
          }}
        />
      </Field>
    </div>
  );
}
