import React from 'react';
import {
  Type, ImagePlus, Sparkles, Film, Frame,
  History, ListVideo, Maximize2, Undo2, Redo2, Clapperboard, LayoutGrid
} from 'lucide-react';
import type { NodeType } from '../types';
import { AssistantMark } from '../agent/AssistantMark';

interface Props {
  onOpenAds:()=>void;
  agentOpen:boolean;
  onAgent:()=>void;
  activeDrawer: 'none' | 'history' | 'queue';
  activeJobCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onAddNode: (type: NodeType) => void;
  onAddGroup: () => void;
  onToggleDrawer: (drawer: 'history' | 'queue') => void;
  onArrange: () => void;
  onFitAll: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

export const LeftRail: React.FC<Props> = ({
  activeDrawer, activeJobCount, canUndo, canRedo, agentOpen, onAgent, onOpenAds,
  onAddNode, onAddGroup, onToggleDrawer, onArrange, onFitAll, onUndo, onRedo
}) => {
  const tools: { icon: React.ReactNode; label: string; onClick: () => void; accent?: boolean }[] = [
    { icon: <Type className="w-4 h-4" />, label: '文本节点', onClick: () => onAddNode('text') },
    { icon: <ImagePlus className="w-4 h-4" />, label: '上传素材', onClick: () => onAddNode('load_image') },
    { icon: <Sparkles className="w-4 h-4" />, label: '生图节点', onClick: () => onAddNode('image'), accent: true },
    { icon: <Film className="w-4 h-4" />, label: '视频节点', onClick: () => onAddNode('video'), accent: true },
    { icon: <Frame className="w-4 h-4" />, label: '新建分组', onClick: onAddGroup }
  ];

  return (
    <aside className="fixed left-3 top-1/2 -translate-y-1/2 z-30 flex flex-col gap-2">
      <div
        className="flex flex-col items-center gap-1 p-1.5 rounded-2xl border backdrop-blur-md"
        style={{
          background: 'color-mix(in srgb, var(--bg-surface) 94%, transparent)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--float-shadow)'
        }}
      >
        <button type="button" title="画布助手" aria-label="画布助手" aria-pressed={agentOpen}
          onClick={onAgent} className="ta-launch"><AssistantMark size={28} /></button>
        <button type="button" title="广告工作台" aria-label="广告工作台" onClick={onOpenAds}
          className="w-10 h-10 grid place-items-center rounded-xl hover:bg-indigo-500/12" style={{color:'#7461cf'}}>
          <Clapperboard className="w-4 h-4"/>
        </button>
        <div className="w-6 h-px my-1" style={{ background: 'var(--border-subtle)' }} />
        {tools.map((t) => (
          <button
            key={t.label}
            onClick={t.onClick}
            className="group relative w-10 h-10 rounded-xl flex items-center justify-center transition-all hover:scale-105"
            style={{
              color: t.accent ? 'var(--brand)' : 'var(--text-primary)',
              background: 'transparent'
            }}
            title={t.label}
          >
            <span className="group-hover:bg-black/5 dark:group-hover:bg-white/8 w-10 h-10 rounded-xl flex items-center justify-center">
              {t.icon}
            </span>
            <span
              className="pointer-events-none opacity-0 group-hover:opacity-100 absolute left-13 whitespace-nowrap px-2.5 py-1 rounded-lg text-xs font-medium border transition-opacity"
              style={{
                background: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
                boxShadow: 'var(--card-shadow)'
              }}
            >
              {t.label}
            </span>
          </button>
        ))}

        <div className="w-6 h-px my-1" style={{ background: 'var(--border-subtle)' }} />

        <button
          onClick={() => onToggleDrawer('history')}
          className="group relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors"
          style={{
            background: activeDrawer === 'history' ? 'var(--accent)' : 'transparent',
            color: activeDrawer === 'history' ? 'var(--accent-fg)' : 'var(--text-secondary)'
          }}
          title="历史作品与生成耗时"
        >
          <History className="w-4 h-4" />
        </button>

        <button
          onClick={() => onToggleDrawer('queue')}
          className="group relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors"
          style={{
            background: activeDrawer === 'queue' ? 'var(--accent)' : 'transparent',
            color: activeDrawer === 'queue' ? 'var(--accent-fg)' : 'var(--text-secondary)'
          }}
          title="生成任务队列"
        >
          <ListVideo className="w-4 h-4" />
          {activeJobCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-sky-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
              {activeJobCount}
            </span>
          )}
        </button>

        <div className="w-6 h-px my-1" style={{ background: 'var(--border-subtle)' }} />

        <button
          onClick={onArrange}
          className="group relative w-10 h-10 rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/8 transition-colors cursor-pointer"
          style={{ color: 'var(--brand)' }}
          title="一键整理画布节点 (L)"
        >
          <LayoutGrid className="w-4 h-4" />
          <span
            className="pointer-events-none opacity-0 group-hover:opacity-100 absolute left-13 whitespace-nowrap px-2.5 py-1 rounded-lg text-xs font-medium border transition-opacity"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
              boxShadow: 'var(--card-shadow)'
            }}
          >
            整理画布节点 (L)
          </span>
        </button>
        <button
          onClick={onFitAll}
          className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/8 transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          title="全览所有节点 (F)"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
        <button
          onClick={onUndo}
          disabled={!canUndo}
          className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/8 disabled:opacity-30 transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          title="撤销 (Ctrl+Z)"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={onRedo}
          disabled={!canRedo}
          className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/8 disabled:opacity-30 transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          title="重做 (Ctrl+Y)"
        >
          <Redo2 className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
};
