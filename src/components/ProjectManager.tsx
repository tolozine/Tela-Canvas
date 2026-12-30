import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Check, CheckSquare, Clapperboard, Copy, Download, FolderKanban,
  Layers, LayoutGrid, Lock, Pencil, Plus, Search, Square, Trash2, Upload, X
} from 'lucide-react';
import type { ProjectSummary } from '../types';

interface Props {
  projects: ProjectSummary[];
  currentProjectId: string;
  onClose: () => void;
  onOpenProject: (id: string, openAds?: boolean) => Promise<void>;
  onCreateProject: (openAds?: boolean) => Promise<void>;
  onRenameProject: (id: string, title: string) => Promise<void>;
  onDuplicateProject: (id: string) => Promise<void>;
  onDeleteProjects: (ids: string[]) => Promise<void>;
  onExportProject: (id: string) => Promise<void>;
  onImportJson: (file: File) => Promise<void>;
}

function formatTime(ts: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  const now = new Date();
  const diffMin = Math.floor((now.getTime() - ts) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `今天 ${hh}:${mm}`;
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${mo}-${da} ${hh}:${mm}`;
}

export const ProjectManager: React.FC<Props> = ({
  projects, currentProjectId, onClose, onOpenProject, onCreateProject,
  onRenameProject, onDuplicateProject, onDeleteProjects, onExportProject, onImportJson
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'ad' | 'canvas'>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'title' | 'nodes'>('updated');
  const [batchMode, setBatchMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = projects.filter((p) => {
      if (filter === 'ad' && !p.hasAd) return false;
      if (filter === 'canvas' && p.hasAd) return false;
      if (!q) return true;
      return (
        p.projectTitle.toLowerCase().includes(q) ||
        (p.adTitle || '').toLowerCase().includes(q)
      );
    });
    list = [...list].sort((a, b) => {
      if (sortBy === 'title') return a.projectTitle.localeCompare(b.projectTitle, 'zh-CN');
      if (sortBy === 'nodes') return (b.nodeCount || 0) - (a.nodeCount || 0);
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    return list;
  }, [projects, query, filter, sortBy]);

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const commitRename = async (id: string) => {
    const clean = editDraft.trim();
    setEditingId(null);
    if (!clean) return;
    const orig = projects.find((p) => p.id === id);
    if (orig && orig.projectTitle === clean) return;
    setBusyId(id);
    try {
      await onRenameProject(id, clean);
    } finally {
      setBusyId(null);
    }
  };

  const handleBatchDelete = async () => {
    if (!checkedIds.length) return;
    if (!window.confirm(`确认删除选中的 ${checkedIds.length} 个项目？此操作不可恢复。`)) return;
    setBusyId('__batch__');
    try {
      await onDeleteProjects(checkedIds);
      setCheckedIds([]);
      setBatchMode(false);
    } finally {
      setBusyId(null);
    }
  };

  const handleSingleDelete = async (p: ProjectSummary) => {
    if (!window.confirm(`确认删除项目「${p.projectTitle}」？此操作不可恢复。`)) return;
    setBusyId(p.id);
    try {
      await onDeleteProjects([p.id]);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-label="项目管理"
      className="fixed inset-0 z-48 flex flex-col overflow-hidden"
      style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)', isolation: 'isolate' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !editingId) onClose();
      }}
    >
      {/* Header */}
      <header
        className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-b shrink-0"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-3">
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border hover:bg-black/5 dark:hover:bg-white/8 cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <ArrowLeft className="w-4 h-4" /> 返回画布
          </button>
          <div className="flex items-center gap-2 pl-2 border-l" style={{ borderColor: 'var(--border-subtle)' }}>
            <LayoutGrid className="w-4 h-4 text-sky-500" />
            <h1 className="text-base font-semibold">项目管理</h1>
            <span
              className="text-xs px-2 py-0.5 rounded-lg tabular-nums"
              style={{ background: 'var(--bg-surface-soft)', color: 'var(--text-secondary)' }}
            >
              共 {projects.length} 个画布
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) await onImportJson(f);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => {
              setBatchMode((v) => !v);
              setCheckedIds([]);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border hover:bg-black/5 dark:hover:bg-white/8 cursor-pointer"
            style={{
              borderColor: batchMode ? 'var(--brand)' : 'var(--border-subtle)',
              color: batchMode ? 'var(--brand)' : 'var(--text-primary)'
            }}
          >
            <CheckSquare className="w-3.5 h-3.5" /> {batchMode ? '退出批量管理' : '批量管理'}
          </button>
          <button
            onClick={() => importRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border hover:bg-black/5 dark:hover:bg-white/8 cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Upload className="w-3.5 h-3.5" /> 导入 JSON
          </button>
          <button
            onClick={() => void onCreateProject(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border hover:bg-black/5 dark:hover:bg-white/8 cursor-pointer"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <Clapperboard className="w-3.5 h-3.5 text-indigo-500" /> 新建广告项目
          </button>
          <button
            onClick={() => void onCreateProject(false)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Plus className="w-3.5 h-3.5" /> 新建空白画布
          </button>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/8 cursor-pointer"
            title="关闭项目管理"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Toolbar: Search, Filter, Sort, Batch Bar */}
      <div
        className="px-6 py-3 border-b shrink-0 flex flex-wrap items-center justify-between gap-3"
        style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl border w-full sm:w-72"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <Search className="w-3.5 h-3.5 opacity-50 shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索项目名称或广告名称…"
              className="w-full text-xs bg-transparent outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {query && (
              <button onClick={() => setQuery('')} className="opacity-60 hover:opacity-100 cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-xl border" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            {(
              [
                ['all', `全部 (${projects.length})`],
                ['ad', `广告项目 (${projects.filter((p) => p.hasAd).length})`],
                ['canvas', `纯画布 (${projects.filter((p) => !p.hasAd).length})`]
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                style={{
                  background: filter === k ? 'var(--accent)' : 'transparent',
                  color: filter === k ? 'var(--accent-fg)' : 'var(--text-secondary)'
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>排序：</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'updated' | 'title' | 'nodes')}
            className="px-2.5 py-1.5 rounded-xl border text-xs outline-none cursor-pointer"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <option value="updated">最近修改</option>
            <option value="title">按名称排序</option>
            <option value="nodes">节点数量最多</option>
          </select>
        </div>
      </div>

      {/* Batch Action Strip */}
      {batchMode && (
        <div
          className="px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
          style={{ background: 'color-mix(in srgb, var(--brand) 10%, var(--bg-surface))', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-3 text-xs font-medium">
            <span>已选择 <strong>{checkedIds.length}</strong> / {visible.length} 个项目</span>
            <button
              onClick={() => setCheckedIds(visible.map((p) => p.id))}
              className="underline cursor-pointer"
            >
              全选当前列表
            </button>
            {checkedIds.length > 0 && (
              <button onClick={() => setCheckedIds([])} className="underline opacity-75 cursor-pointer">
                取消选择
              </button>
            )}
          </div>
          <button
            disabled={!checkedIds.length || busyId === '__batch__'}
            onClick={() => void handleBatchDelete()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-500 text-white disabled:opacity-45 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> 批量删除所选（{checkedIds.length}）
          </button>
        </div>
      )}

      {/* Project Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-6">
        <div className="max-w-[1640px] mx-auto">
          {visible.length === 0 ? (
            <div
              className="rounded-2xl border border-dashed py-16 px-6 text-center space-y-3"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
            >
              <FolderKanban className="w-8 h-8 mx-auto opacity-40" />
              <p className="text-sm font-medium">没有匹配的项目</p>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {query ? '试试更换搜索关键词，或清除筛选条件。' : '点击右上角新建空白画布或广告项目开始创作。'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {visible.map((p) => {
                const isCurrent = p.id === currentProjectId;
                const isChecked = checkedIds.includes(p.id);
                const isEditing = editingId === p.id;
                const isBusy = busyId === p.id || busyId === '__batch__';

                return (
                  <article
                    key={p.id}
                    className="group rounded-2xl border flex flex-col overflow-hidden transition-shadow hover:shadow-md"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: isChecked
                        ? 'var(--brand)'
                        : isCurrent
                          ? 'color-mix(in srgb, var(--brand) 55%, var(--border-subtle))'
                          : 'var(--border-subtle)',
                      opacity: isBusy ? 0.65 : 1
                    }}
                  >
                    {/* Cover Preview */}
                    <div
                      className="relative aspect-[16/10] overflow-hidden cursor-pointer flex items-center justify-center border-b"
                      style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}
                      onClick={() => {
                        if (batchMode) toggleCheck(p.id);
                        else void onOpenProject(p.id, false);
                      }}
                    >
                      {p.coverUrl ? (
                        <img src={p.coverUrl} alt={p.projectTitle} loading="lazy" className="w-full h-full object-cover" />
                      ) : (
                        <div className="flex flex-col items-center gap-1.5 opacity-40">
                          {p.hasAd ? <Clapperboard className="w-8 h-8" /> : <Layers className="w-8 h-8" />}
                          <span className="text-[11px]">{p.nodeCount ? `${p.nodeCount} 个节点` : '空白画布'}</span>
                        </div>
                      )}

                      {/* Top Badges */}
                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                        {isCurrent && (
                          <span className="px-2 py-0.5 rounded-lg text-[10.5px] font-semibold bg-sky-500 text-white shadow-xs">
                            当前打开
                          </span>
                        )}
                        {p.hasAd && (
                          <span className="px-2 py-0.5 rounded-lg text-[10.5px] font-medium bg-indigo-600/90 text-white shadow-xs">
                            广告{p.adRatio ? ` · ${p.adRatio}` : ''}{p.adDuration ? ` · ${p.adDuration}s` : ''}
                          </span>
                        )}
                      </div>

                      {batchMode && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCheck(p.id);
                          }}
                          className="absolute top-2.5 right-2.5 p-1 rounded-lg bg-white/90 dark:bg-slate-900/90 shadow cursor-pointer"
                        >
                          {isChecked ? (
                            <CheckSquare className="w-4 h-4 text-sky-500" />
                          ) : (
                            <Square className="w-4 h-4 opacity-60" />
                          )}
                        </button>
                      )}
                    </div>

                    {/* Info Body */}
                    <div className="p-3.5 flex-1 flex flex-col gap-2">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            autoFocus
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onBlur={() => void commitRename(p.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitRename(p.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="flex-1 min-w-0 px-2 py-1 text-xs rounded-lg border outline-none"
                            style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--brand)', color: 'var(--text-primary)' }}
                          />
                          <button
                            onMouseDown={(e) => {
                              e.preventDefault();
                              void commitRename(p.id);
                            }}
                            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="min-w-0">
                          <h2
                            className="text-sm font-semibold truncate cursor-pointer"
                            title={p.projectTitle}
                            onDoubleClick={() => {
                              setEditingId(p.id);
                              setEditDraft(p.projectTitle);
                            }}
                          >
                            {p.projectTitle}
                          </h2>
                          {p.adTitle && p.adTitle !== p.projectTitle && (
                            <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                              策划：{p.adTitle}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        <span className="px-1.5 py-0.5 rounded-md" style={{ background: 'var(--bg-surface-soft)' }}>
                          {p.nodeCount} 节点 · {p.connectionCount} 连线
                        </span>
                        {!!p.shotCount && (
                          <span className="px-1.5 py-0.5 rounded-md" style={{ background: 'var(--bg-surface-soft)' }}>
                            分镜 {p.selectedShotCount || 0}/{p.shotCount}
                          </span>
                        )}
                        {!!p.lockedMasterCount && (
                          <span className="px-1.5 py-0.5 rounded-md flex items-center gap-1 text-emerald-600 dark:text-emerald-400" style={{ background: 'var(--bg-surface-soft)' }}>
                            <Lock className="w-2.5 h-2.5" /> 母版 {p.lockedMasterCount}/4
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] mt-auto pt-1" style={{ color: 'var(--text-muted)' }}>
                        更新于 {formatTime(p.updatedAt)}
                      </div>
                    </div>

                    {/* Footer Actions */}
                    <div
                      className="px-3 py-2 border-t flex items-center justify-between gap-1.5"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface-soft)' }}
                    >
                      <div className="flex items-center gap-1.5">
                        <button
                          disabled={isBusy}
                          onClick={() => void onOpenProject(p.id, false)}
                          className="px-2.5 py-1 rounded-lg text-xs font-medium border hover:bg-black/5 dark:hover:bg-white/8 cursor-pointer"
                          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                        >
                          打开画布
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => void onOpenProject(p.id, true)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 cursor-pointer"
                          title="打开并直接进入广告工作台"
                        >
                          <Clapperboard className="w-3 h-3" /> 工作台
                        </button>
                      </div>

                      <div className="flex items-center gap-0.5">
                        <button
                          disabled={isBusy}
                          onClick={() => {
                            setEditingId(p.id);
                            setEditDraft(p.projectTitle);
                          }}
                          className="p-1.5 rounded-lg hover:bg-black/6 dark:hover:bg-white/8 cursor-pointer"
                          title="重命名"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyId(p.id);
                            try {
                              await onDuplicateProject(p.id);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="p-1.5 rounded-lg hover:bg-black/6 dark:hover:bg-white/8 cursor-pointer"
                          title="复制项目副本"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => void onExportProject(p.id)}
                          className="p-1.5 rounded-lg hover:bg-black/6 dark:hover:bg-white/8 cursor-pointer"
                          title="导出 JSON"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => void handleSingleDelete(p)}
                          className="p-1.5 rounded-lg hover:bg-red-500/15 hover:text-red-500 cursor-pointer"
                          title="删除项目"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
