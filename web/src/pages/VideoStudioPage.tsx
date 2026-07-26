import { Fragment, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChevronRight, Clapperboard, Pencil, Plus, Trash2 } from 'lucide-react';
import type { VideoProjectDTO } from '@aigc/shared';
import { api } from '@/lib/api';
import { useVideoProject, useVideoProjects } from '@/lib/queries';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge, EmptyState, Spinner } from '@/components/ui/misc';
import { ScriptStep } from '@/components/video/ScriptStep';
import { StoryboardStep } from '@/components/video/StoryboardStep';
import { AssembleStep } from '@/components/video/AssembleStep';
import { cn, formatTime } from '@/lib/utils';

type Step = 1 | 2 | 3;

const STEPS: { n: Step; label: string }[] = [
  { n: 1, label: '剧本' },
  { n: 2, label: '分镜' },
  { n: 3, label: '合成' },
];

/** 视频工作流：项目列表 + 剧本/分镜/合成三步 */
export default function VideoStudioPage() {
  const qc = useQueryClient();
  const { data: projects, isLoading: listLoading } = useVideoProjects();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [step, setStep] = useState<Step>(1);
  const [creating, setCreating] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [renamingListId, setRenamingListId] = useState<number | null>(null);
  const [listNameDraft, setListNameDraft] = useState('');

  const { data: project } = useVideoProject(selectedId);

  /* 自动选中第一个项目；被删除后自动切换 */
  useEffect(() => {
    if (!projects) return;
    if (selectedId == null || !projects.some((p) => p.id === selectedId)) {
      setSelectedId(projects[0]?.id ?? null);
    }
  }, [projects, selectedId]);

  /* 资产库「设为首帧生成视频」带入：?firstFrame=<assetId>
     → 在当前（或新建的）项目里追加一个以该图为首帧的图生视频分镜，跳到分镜步骤 */
  useEffect(() => {
    if (!projects) return;
    const params = new URLSearchParams(window.location.search);
    const frameId = Number(params.get('firstFrame'));
    if (!Number.isFinite(frameId) || frameId <= 0) return;
    window.history.replaceState(null, '', '/video'); // 消费一次即清除，防止重复添加

    void (async () => {
      try {
        let pid = projects[0]?.id ?? null;
        if (selectedId != null && projects.some((p) => p.id === selectedId)) pid = selectedId;
        if (pid == null) {
          const created = await api.post<VideoProjectDTO>('/api/video-projects', { name: '未命名项目' });
          pid = created.id;
        }
        const full = await api.get<VideoProjectDTO>(`/api/video-projects/${pid}`);
        const shot = {
          id: Math.random().toString(36).slice(2, 10),
          prompt: '',
          duration: 5,
          mode: 'i2v' as const,
          firstFrameAssetId: frameId,
          chainTail: false,
          modelConfigId: null,
          taskId: null,
          candidateAssetIds: [],
          selectedAssetId: null,
        };
        const row = await api.patch<VideoProjectDTO>(`/api/video-projects/${pid}`, {
          shots: [...full.shots, shot],
        });
        qc.setQueryData(['video-project', pid], row);
        await qc.invalidateQueries({ queryKey: ['video-projects'] });
        setSelectedId(pid);
        setStep(2);
        toast.success('已用所选图片创建图生视频分镜，补个画面描述就能生成');
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '带入首帧失败');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);

  const totalDuration = useMemo(
    () => (project?.shots ?? []).reduce((sum, s) => sum + s.duration, 0),
    [project?.shots],
  );

  const createProject = async () => {
    setCreating(true);
    try {
      const row = await api.post<VideoProjectDTO>('/api/video-projects', { name: '未命名项目' });
      qc.setQueryData(['video-project', row.id], row);
      await qc.invalidateQueries({ queryKey: ['video-projects'] });
      setSelectedId(row.id);
      setStep(1);
      toast.success('已创建');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setCreating(false);
    }
  };

  const removeProject = async (p: VideoProjectDTO) => {
    if (!window.confirm(`删除项目「${p.name}」？此操作不可恢复。`)) return;
    try {
      await api.del(`/api/video-projects/${p.id}`);
      if (selectedId === p.id) setSelectedId(null);
      void qc.invalidateQueries({ queryKey: ['video-projects'] });
      toast.success('已删除');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const commitName = async () => {
    setEditingName(false);
    if (!project) return;
    const name = nameDraft.trim();
    if (!name || name === project.name) return;
    try {
      const row = await api.patch<VideoProjectDTO>(`/api/video-projects/${project.id}`, { name });
      qc.setQueryData(['video-project', project.id], row);
      void qc.invalidateQueries({ queryKey: ['video-projects'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重命名失败');
    }
  };

  const commitListRename = async (p: VideoProjectDTO) => {
    setRenamingListId(null);
    const name = listNameDraft.trim();
    if (!name || name === p.name) return;
    try {
      const row = await api.patch<VideoProjectDTO>(`/api/video-projects/${p.id}`, { name });
      qc.setQueryData(['video-project', p.id], row);
      void qc.invalidateQueries({ queryKey: ['video-projects'] });
      toast.success('已重命名');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重命名失败');
    }
  };

  const list = projects ?? [];

  return (
    <div className="flex h-full">
      {/* 左栏：项目列表 */}
      <aside className="flex w-56 shrink-0 flex-col border-r border-line">
        <div className="border-b border-line p-3">
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            loading={creating}
            onClick={() => void createProject()}
          >
            {!creating && <Plus size={14} />}
            新建项目
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {listLoading ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : list.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-fg-muted">暂无项目</p>
          ) : (
            list.map((p) => (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && renamingListId !== p.id) setSelectedId(p.id);
                }}
                className={cn(
                  'group relative mb-1 cursor-pointer rounded-[8px] px-2.5 py-2 transition-colors',
                  p.id === selectedId ? 'bg-ink-800' : 'hover:bg-ink-850',
                )}
              >
                {renamingListId === p.id ? (
                  <Input
                    autoFocus
                    value={listNameDraft}
                    onChange={(e) => setListNameDraft(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={() => void commitListRename(p)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') setRenamingListId(null);
                    }}
                    className="h-6 px-1.5 text-xs"
                  />
                ) : (
                  <div
                    className={cn(
                      'truncate pr-10 text-xs font-medium',
                      p.id === selectedId ? 'text-fg' : 'text-fg-secondary',
                    )}
                    title="双击重命名"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setRenamingListId(p.id);
                      setListNameDraft(p.name);
                    }}
                  >
                    {p.name}
                  </div>
                )}
                <div className="meta-mono mt-0.5 text-fg-muted">
                  {formatTime(p.updatedAt)} · {p.shots.length} 镜
                </div>
                {renamingListId !== p.id && (
                  <span className="absolute right-1.5 top-1.5 flex opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      title="重命名"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenamingListId(p.id);
                        setListNameDraft(p.name);
                      }}
                      className="cursor-pointer rounded p-1 text-fg-muted hover:text-fg"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      title="删除项目"
                      onClick={(e) => {
                        e.stopPropagation();
                        void removeProject(p);
                      }}
                      className="cursor-pointer rounded p-1 text-fg-muted hover:text-danger"
                    >
                      <Trash2 size={13} />
                    </button>
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </aside>

      {/* 主区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {!listLoading && list.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState
              icon={<Clapperboard size={32} />}
              title="还没有视频项目"
              description="从一个创意开始：AI 生成剧本与分镜，逐镜生成视频，最后合成成片。"
              action={
                <Button variant="primary" loading={creating} onClick={() => void createProject()}>
                  {!creating && <Plus size={14} />}
                  新建项目
                </Button>
              }
            />
          </div>
        ) : !project ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner />
          </div>
        ) : (
          <>
            <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
              {editingName ? (
                <Input
                  autoFocus
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={() => void commitName()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                      setNameDraft(project.name);
                      setEditingName(false);
                    }
                  }}
                  className="h-7 w-56 text-sm"
                />
              ) : (
                <span className="flex min-w-0 items-center gap-1.5">
                  <h1
                    className="cursor-text truncate text-sm font-semibold"
                    title="双击重命名"
                    onDoubleClick={() => {
                      setNameDraft(project.name);
                      setEditingName(true);
                    }}
                  >
                    {project.name}
                  </h1>
                  <button
                    type="button"
                    title="重命名项目"
                    onClick={() => {
                      setNameDraft(project.name);
                      setEditingName(true);
                    }}
                    className="shrink-0 cursor-pointer rounded p-1 text-fg-muted transition-colors hover:text-fg"
                  >
                    <Pencil size={13} />
                  </button>
                </span>
              )}
              <span className="shrink-0 text-xs text-fg-muted">从剧本到成片</span>
              <span className="flex-1" />
              <span className="meta-mono shrink-0 text-fg-muted">分镜总时长 {totalDuration}s</span>
              {totalDuration > 15 && <Badge tone="accent">将分段生成后拼接</Badge>}
            </header>

            {/* 步骤条：可自由点击切换 */}
            <nav className="flex shrink-0 items-center gap-1 border-b border-line px-5 py-2">
              {STEPS.map((s, i) => (
                <Fragment key={s.n}>
                  {i > 0 && <ChevronRight size={14} className="mx-1 text-fg-muted" />}
                  <button
                    type="button"
                    onClick={() => setStep(s.n)}
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-xs transition-colors',
                      step === s.n
                        ? 'bg-tungsten-500/12 text-tungsten-400'
                        : 'text-fg-secondary hover:bg-ink-800 hover:text-fg',
                    )}
                  >
                    <span
                      className={cn(
                        'meta-mono flex h-4.5 w-4.5 items-center justify-center rounded-full border',
                        step === s.n
                          ? 'border-tungsten-500/60 text-tungsten-400'
                          : 'border-line-strong text-fg-muted',
                      )}
                    >
                      {s.n}
                    </span>
                    {s.label}
                  </button>
                </Fragment>
              ))}
            </nav>

            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              {step === 1 && (
                <ScriptStep key={project.id} project={project} onGenerated={() => setStep(2)} />
              )}
              {step === 2 && <StoryboardStep key={project.id} project={project} />}
              {step === 3 && <AssembleStep key={project.id} project={project} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
