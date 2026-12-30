import React, { useRef } from 'react';
import {
  Download, Upload, Sun, Moon, Settings2,
  Cpu, Sparkles, LayoutGrid
} from 'lucide-react';
import type { HealthInfo } from '../types';

interface Props {
  projectCount: number;
  theme: 'light' | 'dark';
  health: HealthInfo | null;
  saving: boolean;
  onOpenProjects: () => void;
  onImportJson: (file: File) => void;
  onExportJson: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export const TopBar: React.FC<Props> = ({
  projectCount, theme, health, saving,
  onOpenProjects, onImportJson, onExportJson, onToggleTheme, onOpenSettings
}) => {
  const importRef = useRef<HTMLInputElement>(null);

  return (
    <header style={{right:'calc(12px + var(--agent-space))',containerType:'inline-size'}} className="tela-top fixed top-3 left-3 z-40 pointer-events-none flex items-center justify-between gap-3">
      {/* Left brand + projects entry */}
      <div
        className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-2xl border backdrop-blur-md"
        style={{
          background: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--float-shadow)'
        }}
      >
        <div className="flex items-center gap-2 pr-2 border-r" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="w-7 h-7 rounded-xl flex items-center justify-center bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-sm">
            <Sparkles className="w-4 h-4" />
          </div>
          <span className="font-semibold text-sm tracking-tight">Tela Canvas</span>
        </div>

        <button
          onClick={onOpenProjects}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
          style={{ color: 'var(--text-primary)' }}
          title="打开全部项目列表管理页面"
        >
          <LayoutGrid className="w-3.5 h-3.5 text-sky-500" />
          <span className="tela-label">项目列表</span>
          <span className="text-[10.5px] px-1.5 py-0.2 rounded-md tabular-nums" style={{ background: 'var(--bg-surface-soft)', color: 'var(--text-secondary)' }}>
            {projectCount}
          </span>
        </button>

        {saving && (
          <span className="text-[11px] px-1.5 py-0.5 rounded-md tabular-nums" style={{ color: 'var(--text-muted)' }}>
            保存中…
          </span>
        )}

        <div className="flex items-center gap-1 pl-2 border-l" style={{ borderColor: 'var(--border-subtle)' }}>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportJson(f);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => importRef.current?.click()}
            className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            title="导入画布 JSON（兼容 广告片.json 格式）"
          >
            <Upload className="w-3.5 h-3.5" /> <span className="tela-label">导入 JSON</span>
          </button>
          <button
            onClick={onExportJson}
            className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            title="导出当前项目为 JSON"
          >
            <Download className="w-3.5 h-3.5" /> <span className="tela-label">导出</span>
          </button>
        </div>
      </div>

      {/* Right GPU status + provider settings + theme */}
      <div
        className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-2xl border backdrop-blur-md"
        style={{
          background: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--float-shadow)'
        }}
      >
        <div className="flex items-center gap-1.5 text-xs px-2 py-1 rounded-xl" style={{ background: 'var(--bg-surface-soft)' }}>
          <span className={`w-2 h-2 rounded-full ${health?.ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />
          <Cpu className="w-3.5 h-3.5 opacity-60" />
          <span className="font-medium tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {health?.ok ? '后端已连接' : '正在连接后端'}
          </span>
          <span className="text-[11px] pl-1" style={{ color: 'var(--text-muted)' }}>
            {health?.models ? `${health.models.length} 模型` : ''}
          </span>
        </div>

        <button
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          style={{ color: 'var(--text-primary)' }}
          title="查看工作台后端的模型与接入选项"
        >
          <Settings2 className="w-3.5 h-3.5" /> <span className="tela-label">模型与接入</span>
        </button>

        <button
          onClick={onToggleTheme}
          className="p-1.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          title={theme === 'light' ? '切换到深色画布' : '切换到浅色画布'}
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
};
