import React, { useState } from 'react';
import { Sparkles, Film, ArrowUp, Volume2 } from 'lucide-react';
import type { CanvasNode, ModelOption } from '../types';
import { nodeMediaKind } from '../utils/layout';
import { AssistantMark } from '../agent/AssistantMark';

interface Props {
  onAskAssistant:(text:string)=>void;
  selectedMediaNodes: CanvasNode[];
  models: ModelOption[];
  onQuickGenerate: (opts: {
    kind: 'image' | 'video';
    prompt: string;
    model: string;
    videoMode: 'reference-to-video' | 'first-frame' | 'first-last-frame';
    sourceNodes: CanvasNode[];
  }) => void;
}

export const FloatingBar: React.FC<Props> = ({ selectedMediaNodes, models, onQuickGenerate, onAskAssistant }) => {
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<'image' | 'video'>('image');
  const [model, setModel] = useState('tela:minimax-h3');

  if (selectedMediaNodes.length === 0) return null;

  const hasAv = selectedMediaNodes.some((n) => {
    const k = nodeMediaKind(n);
    return k === 'video' || k === 'audio';
  });
  const effectiveKind: 'image' | 'video' = hasAv ? 'video' : kind;

  let imgN = 0;
  let vidN = 0;
  let audN = 0;
  const chips = selectedMediaNodes.map((n) => {
    const k = nodeMediaKind(n);
    const token = k === 'video' ? `@视频${++vidN}` : k === 'audio' ? `@音频${++audN}` : `@图${++imgN}`;
    return { node: n, k, token };
  });

  const filteredModels = models.filter((m) => m.kinds.includes(effectiveKind));

  const submit = () => {
    if (!prompt.trim()) return;
    onQuickGenerate({
      kind: effectiveKind,
      prompt: prompt.trim(),
      model: filteredModels.some((m) => m.id === model) ? model : 'tela:minimax-h3',
      videoMode: 'reference-to-video',
      sourceNodes: selectedMediaNodes
    });
    setPrompt('');
  };

  return (
    <div style={{left:'calc((100% - var(--agent-space)) / 2)',width:'calc(100% - var(--agent-space))'}} className="fixed bottom-4 -translate-x-1/2 z-30 max-w-2xl px-4 pointer-events-none">
      <div
        className="pointer-events-auto rounded-3xl border p-3 space-y-2 backdrop-blur-md"
        style={{
          background: 'color-mix(in srgb, var(--bg-surface) 95%, transparent)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--float-shadow)'
        }}
      >
        {/* Selected reference chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {chips.map(({ node, k, token }) => (
            <button
              key={node.id}
              onClick={() => setPrompt((p) => `${p}${p && !p.endsWith(' ') ? ' ' : ''}${token} `)}
              className="shrink-0 flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-xl border text-xs font-medium hover:border-sky-500 transition-colors"
              style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}
              title={`点击插入 ${token}`}
            >
              {k === 'audio' ? (
                <span className="w-6 h-6 rounded-lg bg-violet-500/15 text-violet-500 flex items-center justify-center">
                  <Volume2 className="w-3.5 h-3.5" />
                </span>
              ) : k === 'video' ? (
                <span className="w-6 h-6 rounded-lg bg-sky-500/15 text-sky-500 flex items-center justify-center">
                  <Film className="w-3.5 h-3.5" />
                </span>
              ) : (
                <img src={node.mediaUrl} alt={token} className="w-6 h-6 rounded-lg object-cover" />
              )}
              <span className="text-sky-600 dark:text-sky-400">{token}</span>
            </button>
          ))}
          <button className="text-[12px] rounded-xl px-2 py-1.5 ml-auto shrink-0 inline-flex gap-1.5 items-center font-medium hover:bg-orange-500/10"
            title="把选中的素材和输入内容带到画布助手" onClick={()=>onAskAssistant(prompt)}>
            <AssistantMark size={18}/>问助手
          </button>
        </div>

        {/* Input + Send */}
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="基于选中素材输入指令（如：图片1的人物坐在图片2的船上），Enter 立即连线生成…"
            className="flex-1 bg-transparent outline-none resize-none text-sm leading-relaxed select-text px-1"
            style={{ color: 'var(--text-primary)' }}
          />
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex p-0.5 rounded-xl border" style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}>
              <button
                disabled={hasAv}
                onClick={() => setKind('image')}
                className="px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1 disabled:opacity-40"
                style={{
                  background: effectiveKind === 'image' ? 'var(--bg-surface)' : 'transparent',
                  color: effectiveKind === 'image' ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                <Sparkles className="w-3 h-3" /> 生图
              </button>
              <button
                onClick={() => setKind('video')}
                className="px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1"
                style={{
                  background: effectiveKind === 'video' ? 'var(--bg-surface)' : 'transparent',
                  color: effectiveKind === 'video' ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                <Film className="w-3 h-3" /> 视频
              </button>
            </div>
            <select
              value={filteredModels.some((m) => m.id === model) ? model : 'tela:minimax-h3'}
              onChange={(e) => setModel(e.target.value)}
              className="px-2 py-1.5 rounded-xl border text-xs outline-none max-w-36 truncate"
              style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              {Array.from(
                filteredModels.reduce((acc, m) => {
                  const g = m.group || '本地引擎';
                  if (!acc.has(g)) acc.set(g, []);
                  acc.get(g)!.push(m);
                  return acc;
                }, new Map<string, ModelOption[]>())
              ).map(([groupName, list]) => (
                <optgroup key={groupName} label={groupName}>
                  {list.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button
              onClick={submit}
              disabled={!prompt.trim()}
              className="w-9 h-9 rounded-xl flex items-center justify-center disabled:opacity-35 transition-transform active:scale-95"
              style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
              title="Enter 生成"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
