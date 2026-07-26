import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AssetDTO,
  CanvasDTO,
  ModelConfigDTO,
  SettingsDTO,
  TaskDTO,
  VideoProjectDTO,
} from '@aigc/shared';
import { api } from './api';

export function useModelConfigs(kind?: 'text' | 'image' | 'video') {
  return useQuery({
    queryKey: ['model-configs', kind ?? 'all'],
    queryFn: () => api.get<ModelConfigDTO[]>(`/api/model-configs${kind ? `?kind=${kind}` : ''}`),
  });
}

export function useProtocols() {
  return useQuery({
    queryKey: ['protocols'],
    queryFn: () => api.get<{ text: string[]; image: string[]; video: string[] }>('/api/protocols'),
    staleTime: Infinity,
  });
}

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => api.get<SettingsDTO>('/api/settings') });
}

export function useTasks(params?: { origin?: string; limit?: number }) {
  const search = new URLSearchParams();
  if (params?.origin) search.set('origin', params.origin);
  if (params?.limit) search.set('limit', String(params.limit));
  const qs = search.toString();
  return useQuery({
    queryKey: ['tasks', qs],
    queryFn: () => api.get<TaskDTO[]>(`/api/tasks${qs ? `?${qs}` : ''}`),
  });
}

export function useAssets(params: { kind?: string; favorite?: boolean; q?: string; limit?: number; offset?: number }) {
  const search = new URLSearchParams();
  if (params.kind) search.set('kind', params.kind);
  if (params.favorite) search.set('favorite', '1');
  if (params.q) search.set('q', params.q);
  search.set('limit', String(params.limit ?? 60));
  search.set('offset', String(params.offset ?? 0));
  return useQuery({
    queryKey: ['assets', search.toString()],
    queryFn: () => api.get<{ items: AssetDTO[]; total: number }>(`/api/assets?${search}`),
  });
}

export function useAsset(id: number | null | undefined) {
  return useQuery({
    queryKey: ['asset', id],
    queryFn: () => api.get<AssetDTO>(`/api/assets/${id}`),
    enabled: id != null,
  });
}

export function useCanvases() {
  return useQuery({ queryKey: ['canvases'], queryFn: () => api.get<CanvasDTO[]>('/api/canvases') });
}

export function useVideoProjects() {
  return useQuery({
    queryKey: ['video-projects'],
    queryFn: () => api.get<VideoProjectDTO[]>('/api/video-projects'),
  });
}

export function useVideoProject(id: number | null) {
  return useQuery({
    queryKey: ['video-project', id],
    queryFn: () => api.get<VideoProjectDTO>(`/api/video-projects/${id}`),
    enabled: id != null,
  });
}

export function useGenerate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      type: string;
      modelConfigId: number;
      input: Record<string, unknown>;
      origin?: string;
      originRef?: string;
    }) => api.post<TaskDTO>('/api/generate', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });
}
