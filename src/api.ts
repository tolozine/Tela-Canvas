import type { AppSettings, HealthInfo, HistoryItem, JobRecord, ModelOption, ProjectDoc, ProjectSummary } from './types';

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.headers.get('content-type')?.includes('json')) {
    throw new Error('工作台接口未返回 JSON。请检查 /api 是否已转给后端。');
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  health: () => req<HealthInfo>('/api/health'),
  getSettings: () => req<{ settings: AppSettings; models: ModelOption[] }>('/api/settings'),
  saveSettings: (settings: Partial<AppSettings>) =>
    req<{ settings: AppSettings; models: ModelOption[] }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    }),
  testProvider: (provider: string, config?: unknown) =>
    req<{ ok: boolean; message: string; discoveredModels?: string[] }>('/api/providers/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, config })
    }),
  listProjects: () => req<{ projects: ProjectSummary[] }>('/api/projects'),
  getProject: (id: string) => req<{ project: ProjectDoc }>(`/api/projects/${encodeURIComponent(id)}`),
  createProject: (doc: Partial<ProjectDoc>) =>
    req<{ project: ProjectDoc }>('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc)
    }),
  saveProject: (id: string, doc: ProjectDoc) =>
    req<{ project: ProjectDoc }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc)
    }),
  renameProject: (id: string, projectTitle: string) =>
    req<{ project: ProjectDoc }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectTitle })
    }),
  duplicateProject: (id: string) =>
    req<{ project: ProjectDoc }>(`/api/projects/${encodeURIComponent(id)}/duplicate`, { method: 'POST' }),
  deleteProject: (id: string) =>
    req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listHistory: (limit = 120) => req<{ items: HistoryItem[] }>(`/api/history?limit=${limit}`),
  deleteHistory: (id: string) =>
    req<{ ok: boolean }>(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  uploadFile: async (file: File) => {
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'x-file-name': encodeURIComponent(file.name) },
      body: file
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `上传失败 (${res.status})`);
    return data as {
      fileName: string;
      filePath: string;
      url: string;
      kind: 'image' | 'video' | 'audio' | 'unknown';
      width: number;
      height: number;
      duration: number;
    };
  },
  listJobs: () => req<{ jobs: JobRecord[] }>('/api/jobs'),
  enqueueJob: (payload: Record<string, unknown>) =>
    req<{ job: JobRecord }>('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  cancelJob: (id: string) =>
    req<{ job: JobRecord }>(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
};

export function formatDurationSec(sec: number): string {
  if (!sec || sec <= 0) return '';
  if (sec < 60) return `${sec.toFixed(1)} 秒`;
  const m = Math.floor(Math.round(sec) / 60);
  const s = Math.round(sec) % 60;
  return `${m}分${s < 10 ? '0' : ''}${s}秒`;
}
