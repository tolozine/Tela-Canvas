import React, { useState } from 'react';
import { X, Clock, Plus, Square, Film, Image as ImageIcon, Search, RefreshCw, Trash2 } from 'lucide-react';
import type { HistoryItem, JobRecord } from '../types';
import { formatDurationSec } from '../api';
import { Elapsed } from './Elapsed';

interface Props {
  mode: 'history' | 'queue';
  history: HistoryItem[];
  jobs: JobRecord[];
  onClose: () => void;
  onRefreshHistory: () => void;
  onAddHistoryToCanvas: (item: HistoryItem) => void;
  onDeleteHistory?: (id: string) => void;
  onPreviewMedia: (url: string, kind: 'image' | 'video', title: string, meta?: string) => void;
  onCancelJob: (id: string) => void;
}

export const SideDrawer: React.FC<Props> = ({
  mode, history, jobs, onClose, onRefreshHistory,
  onAddHistoryToCanvas, onDeleteHistory, onPreviewMedia, onCancelJob
}) => {
  const [query, setQuery] = useState('');
  const [filterKind, setFilterKind] = useState<'all' | 'image' | 'video'>('all');

  const filtered = history.filter((item) => {
    if (filterKind !== 'all' && item.kind !== filterKind) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      item.fileName.toLowerCase().includes(q) ||
      (item.recipe?.prompt || '').toLowerCase().includes(q)
    );
  });

  return (
    <aside
      className="fixed left-18 top-18 bottom-4 w-84 z-30 rounded-2xl border flex flex-col overflow-hidden backdrop-blur-md"
      style={{
        background: 'color-mix(in srgb, var(--bg-surface) 95%, transparent)',
        borderColor: 'var(--border-subtle)',
        boxShadow: 'var(--float-shadow)'
      }}
    >
      <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="font-semibold text-sm flex items-center gap-2">
          {mode === 'history' ? '历史作品库' : '生成任务队列'}
          <span className="text-xs px-1.5 py-0.5 rounded-md tabular-nums" style={{ background: 'var(--bg-surface-soft)', color: 'var(--text-secondary)' }}>
            {mode === 'history' ? filtered.length : jobs.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {mode === 'history' && (
            <button onClick={onRefreshHistory} className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/8" title="刷新历史">
              <RefreshCw className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
            </button>
          )}
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/8">
            <X className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
          </button>
        </div>
      </div>

      {mode === 'history' ? (
        <>
          <div className="p-3 space-y-2 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border" style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}>
              <Search className="w-3.5 h-3.5 opacity-50" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索文件名或提示词…"
                className="w-full text-xs bg-transparent outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
            <div className="flex gap-1">
              {(['all', 'image', 'video'] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setFilterKind(k)}
                  className="flex-1 py-1 rounded-lg text-xs font-medium transition-colors"
                  style={{
                    background: filterKind === k ? 'var(--accent)' : 'var(--bg-surface-soft)',
                    color: filterKind === k ? 'var(--accent-fg)' : 'var(--text-secondary)'
                  }}
                >
                  {k === 'all' ? '全部' : k === 'image' ? '图片' : '视频'}
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-3 grid grid-cols-2 gap-2.5 content-start">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="group rounded-xl border overflow-hidden flex flex-col transition-all hover:shadow-md"
                style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}
              >
                <div
                  className="relative aspect-square bg-black/10 overflow-hidden cursor-pointer"
                  onClick={() =>
                    onPreviewMedia(
                      item.url,
                      item.kind === 'video' ? 'video' : 'image',
                      item.fileName,
                      `耗时 ${formatDurationSec(item.elapsedSeconds)}${item.recipe?.prompt ? ` · ${item.recipe.prompt.slice(0, 80)}` : ''}`
                    )
                  }
                >
                  {item.kind === 'video' ? (
                    <video
                      src={item.url}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                      onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                      onMouseLeave={(e) => { e.currentTarget.pause(); e.currentTarget.currentTime = 0; }}
                    />
                  ) : (
                    <img src={item.url} alt={item.fileName} loading="lazy" className="w-full h-full object-cover" />
                  )}
                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-black/60 text-white flex items-center gap-1">
                    {item.kind === 'video' ? <Film className="w-2.5 h-2.5" /> : <ImageIcon className="w-2.5 h-2.5" />}
                    {item.kind === 'video' ? 'MP4' : 'PNG'}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddHistoryToCanvas(item);
                    }}
                    className="opacity-0 group-hover:opacity-100 absolute bottom-1.5 right-1.5 px-2 py-1 rounded-lg text-[11px] font-medium bg-sky-500 text-white shadow flex items-center gap-1 transition-opacity"
                    title="放入画布"
                  >
                    <Plus className="w-3 h-3" /> 入画布
                  </button>
                </div>
                <div className="px-2 py-1.5 flex items-center justify-between gap-1">
                  <span className="text-[11px] flex items-center gap-1 tabular-nums font-medium" style={{ color: 'var(--text-secondary)' }}>
                    <Clock className="w-3 h-3 opacity-60" />
                    耗时 {formatDurationSec(item.elapsedSeconds)}
                  </span>
                  {onDeleteHistory && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteHistory(item.id);
                      }}
                      className="p-1 rounded-md opacity-60 hover:opacity-100 hover:bg-red-500/15 hover:text-red-500 transition-colors"
                      title="删除历史记录"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            {filtered.length === 0 && (
              <div className="col-span-2 py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                暂无匹配的历史作品
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {jobs.length === 0 && (
            <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              当前没有生成任务
            </div>
          )}
          {jobs.map((job) => (
            <div
              key={job.id}
              className="rounded-xl border p-3 space-y-2"
              style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold truncate">{job.kind === 'video' ? '视频生成' : '图片生成'} · {job.model}</span>
                {(job.status === 'running' || job.status === 'queued') && (
                  <button
                    onClick={() => onCancelJob(job.id)}
                    className="px-2 py-0.5 rounded-md text-[11px] bg-red-500/12 text-red-600 hover:bg-red-500/20 flex items-center gap-1"
                  >
                    <Square className="w-2.5 h-2.5" /> 停止
                  </button>
                )}
              </div>
              <div className="text-[11px] line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                {job.prompt || '（无提示词）'}
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span style={{ color: job.status === 'failed' ? '#ef4444' : 'var(--text-secondary)' }}>
                    {job.phase}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    <Elapsed start={job.status==='running'?job.startedAt:0} seconds={job.elapsedSeconds}/>
                  </span>
                </div>
                {(job.status === 'running' || job.status === 'queued') && (
                  <div className="h-1.5 rounded-full overflow-hidden bg-black/10 dark:bg-white/10">
                    <div className="h-full bg-sky-500 transition-all duration-300" style={{ width: `${Math.max(4, job.percent)}%` }} />
                  </div>
                )}
                {job.error && (
                  <div className="text-[11px] text-red-500 break-all">{job.error}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
};
