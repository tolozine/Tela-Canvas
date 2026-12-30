import React, { useState, useRef } from 'react';
import { Elapsed } from './Elapsed';
import {
  Type, ImagePlus, Sparkles, Film, Play, Square, Upload, Trash2,
  SlidersHorizontal, Maximize2, Download, ChevronLeft, ChevronRight,
  Clock, Volume2, Music, AlertCircle, Link2, Wand2, Clapperboard, Plus
} from 'lucide-react';
import type { CanvasNode, ModelOption } from '../types';
import type { UpstreamRefItem } from '../utils/layout';
import { IMAGE_RATIOS, VIDEO_DURATIONS, VIDEO_RATIOS, isViewerNode, normalizePresetResolution } from '../utils/layout';
import { formatDurationSec } from '../api';

interface Props {
  node: CanvasNode;
  selected: boolean;
  models: ModelOption[];
  upstreamTexts: CanvasNode[];
  upstreamRefs: UpstreamRefItem[];
  onSelect: (id: string, additive: boolean) => void;
  onStartDragNode: (e: React.PointerEvent, id: string) => void;
  onStartResizeNode: (e: React.PointerEvent, id: string) => void;
  onStartWire: (e: React.PointerEvent, fromId: string) => void;
  onCompleteWire: (toId: string) => void;
  onUpdate: (id: string, patch: Partial<CanvasNode>) => void;
  onDelete: (id: string) => void;
  onRunGenerator: (node: CanvasNode) => void;
  onOpenAdNode?: (node: CanvasNode) => void;
  onCancelJob: (jobId: string) => void;
  onUploadToNode: (nodeId: string, file: File) => void;
  onQuickSpawn: (sourceNode: CanvasNode, action: 'edit-image' | 'first-frame' | 'r2v' | 'extend') => void;
  onPreview: (url: string, kind: 'image' | 'video', title: string, meta?: string) => void;
}

export const NodeCard: React.FC<Props> = ({
  node, selected, models, upstreamTexts, upstreamRefs,
  onSelect, onStartDragNode, onStartResizeNode, onStartWire, onCompleteWire,
  onUpdate, onDelete, onRunGenerator, onOpenAdNode, onCancelJob, onUploadToNode, onQuickSpawn, onPreview
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  const viewer = isViewerNode(node);
  const canAcceptInput = !viewer && (node.type === 'image' || node.type === 'video');
  const canEmitOutput = node.type === 'text' || node.type === 'load_image' || viewer;
  const isBusy = node.status === 'running' || node.status === 'queued';

  const availableModels = models.filter((m) => m.kinds.includes(node.type === 'video' ? 'video' : 'image'));

  const insertTokenAtCursor = (token: string) => {
    const el = promptRef.current;
    const cur = node.prompt || '';
    if (!el) {
      onUpdate(node.id, { prompt: `${cur}${cur && !cur.endsWith(' ') ? ' ' : ''}${token} ` });
      return;
    }
    const start = el.selectionStart ?? cur.length;
    const end = el.selectionEnd ?? cur.length;
    const next = cur.slice(0, start) + token + ' ' + cur.slice(end);
    onUpdate(node.id, { prompt: next });
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length + 1;
      el.setSelectionRange(pos, pos);
    });
  };

  const moveRefOrder = (idx: number, delta: number) => {
    const ids = upstreamRefs.map((r) => r.node.id);
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= ids.length) return;
    const [moved] = ids.splice(idx, 1);
    ids.splice(nextIdx, 0, moved);
    onUpdate(node.id, { referenceOrder: ids });
  };

  const headerColor =
    node.type === 'text'
      ? 'text-amber-600 dark:text-amber-400'
      : node.type === 'load_image'
        ? 'text-emerald-600 dark:text-emerald-400'
        : node.type === 'video'
          ? 'text-violet-600 dark:text-violet-400'
          : 'text-sky-600 dark:text-sky-400';

  return (
    <div
      data-node-id={node.id}
      style={{
        transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
        width: node.width,
        minHeight: viewer ? node.height : undefined,
        height: viewer || node.type === 'text' ? node.height : undefined,
        background: 'var(--bg-surface)',
        borderColor: selected ? 'var(--brand)' : 'var(--border-subtle)',
        boxShadow: selected ? '0 0 0 2px var(--brand), var(--card-shadow)' : 'var(--card-shadow)'
      }}
      className="absolute top-0 left-0 rounded-2xl border flex flex-col transition-shadow group/card"
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect(node.id, e.shiftKey || e.ctrlKey || e.metaKey);
      }}
    >
      {/* Selected floating quick-action toolbar on Viewer / Load Media cards */}
      {selected && (viewer || (node.type === 'load_image' && (node.mediaUrl || node.filePath))) && node.status !== 'running' && node.status !== 'queued' && (
        <div
          className="absolute -top-12 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-2 py-1.5 rounded-2xl border whitespace-nowrap backdrop-blur-md"
          style={{
            background: 'color-mix(in srgb, var(--bg-surface) 96%, transparent)',
            borderColor: 'var(--border-subtle)',
            boxShadow: 'var(--float-shadow)'
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {(node.mediaKind || node.type) !== 'video' && node.mediaKind !== 'audio' && (
            <>
              <button
                onClick={() => onQuickSpawn(node, 'edit-image')}
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium hover:bg-black/6 dark:hover:bg-white/8"
              >
                <Wand2 className="w-3.5 h-3.5 text-sky-500" /> 编辑此图
              </button>
              <button
                onClick={() => onQuickSpawn(node, 'first-frame')}
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium hover:bg-black/6 dark:hover:bg-white/8"
              >
                <Clapperboard className="w-3.5 h-3.5 text-violet-500" /> 首帧生视频
              </button>
            </>
          )}
          {(node.mediaKind === 'video' || node.type === 'video') && (
            <>
              <button
                onClick={() => onQuickSpawn(node, 'extend')}
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium hover:bg-black/6 dark:hover:bg-white/8"
              >
                <Plus className="w-3.5 h-3.5 text-violet-500" /> 续写视频
              </button>
              <button
                onClick={() => onQuickSpawn(node, 'r2v')}
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium hover:bg-black/6 dark:hover:bg-white/8"
              >
                <Film className="w-3.5 h-3.5 text-sky-500" /> 作为运镜参考
              </button>
            </>
          )}
          {node.mediaUrl && node.mediaKind !== 'audio' && (
            <button
              onClick={() =>
                onPreview(
                  node.mediaUrl!,
                  node.mediaKind === 'video' || node.type === 'video' ? 'video' : 'image',
                  node.fileName || node.title || node.id,
                  node.elapsedSeconds ? `耗时 ${formatDurationSec(node.elapsedSeconds)}` : undefined
                )
              }
              className="p-1.5 rounded-xl hover:bg-black/6 dark:hover:bg-white/8"
              title="全屏预览"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
          {node.mediaUrl && (
            <a
              href={node.mediaUrl}
              download={node.fileName || `${node.id}.${node.type === 'video' ? 'mp4' : 'png'}`}
              className="p-1.5 rounded-xl hover:bg-black/6 dark:hover:bg-white/8"
              title="下载文件"
            >
              <Download className="w-3.5 h-3.5" />
            </a>
          )}
          <button
            onClick={() => onDelete(node.id)}
            className="p-1.5 rounded-xl hover:bg-red-500/12 hover:text-red-500"
            title="移除节点"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Input Port (left center) */}
      {canAcceptInput && (
        <div
          title="拖线连接到此输入口"
          onPointerUp={(e) => {
            e.stopPropagation();
            onCompleteWire(node.id);
          }}
          className="absolute -left-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 flex items-center justify-center cursor-crosshair transition-transform hover:scale-125 z-20"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--brand)' }}
        >
          <span className="w-2 h-2 rounded-full" style={{ background: 'var(--brand)' }} />
        </div>
      )}

      {/* Output Port (right center) */}
      {canEmitOutput && (
        <div
          title="从此处拖出连线到下游生图或视频节点"
          onPointerDown={(e) => {
            e.stopPropagation();
            onStartWire(e, node.id);
          }}
          className="absolute -right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 flex items-center justify-center cursor-crosshair transition-transform hover:scale-125 z-20"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--brand)' }}
        >
          <span className="w-2 h-2 rounded-full" style={{ background: 'var(--brand)' }} />
        </div>
      )}

      {/* Card Header (drag handle) */}
      <div
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button, input, select')) return;
          onStartDragNode(e, node.id);
        }}
        className="flex items-center justify-between gap-2 px-3 py-2 border-b cursor-grab active:cursor-grabbing rounded-t-2xl"
        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface-soft)' }}
      >
        <div className={`flex items-center gap-1.5 text-xs font-semibold min-w-0 ${headerColor}`}>
          {node.type === 'text' && <Type className="w-3.5 h-3.5 shrink-0" />}
          {node.type === 'load_image' && <ImagePlus className="w-3.5 h-3.5 shrink-0" />}
          {node.type === 'image' && <Sparkles className="w-3.5 h-3.5 shrink-0" />}
          {node.type === 'video' && <Film className="w-3.5 h-3.5 shrink-0" />}
          {node.agentStep && !viewer && <span className="text-[10px] font-bold tabular-nums shrink-0">{node.agentStep}</span>}
          {node.adId && !viewer && <span className="text-[10px] font-bold shrink-0" style={{color:'#7970ce'}}>广告</span>}
          <span className="truncate" style={{ color: 'var(--text-primary)' }}>
            {node.title ||
              (viewer
                ? node.type === 'video' ? '视频结果' : '图片结果'
                : node.type === 'text'
                  ? '文本设定'
                  : node.type === 'load_image'
                    ? '素材资源'
                    : node.type === 'video'
                      ? '视频生成'
                      : '图片生成')}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {viewer && !isBusy && node.elapsedSeconds ? (
            <span className="text-[11px] px-1.5 py-0.5 rounded-md tabular-nums flex items-center gap-1" style={{ background: 'var(--bg-surface)', color: 'var(--text-secondary)' }}>
              <Clock className="w-3 h-3 opacity-60" /> {formatDurationSec(node.elapsedSeconds)}
            </span>
          ) : null}
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(node.id); }}
            className="opacity-0 group-hover/card:opacity-100 p-1 rounded-lg hover:bg-red-500/12 hover:text-red-500 transition-opacity"
            title="删除节点"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* BODY: 1. PLAIN TEXT NODE */}
      {node.type === 'text' && (
        <div className="flex-1 p-2.5 flex flex-col">
          <textarea
            readOnly={!!node.adRole}
            value={node.text || ''}
            onChange={(e) => onUpdate(node.id, { text: e.target.value })}
            onPointerDown={(e) => e.stopPropagation()}
            placeholder="输入可复用的角色设定、场景描述、风格规范… 连线到多个下游节点即可自动继承。"
            className="w-full flex-1 resize-none bg-transparent outline-none text-xs leading-relaxed select-text"
            style={{ color: 'var(--text-primary)' }}
          />
          {node.adRole&&<button className="text-xs text-indigo-500 self-end mt-1" onClick={()=>(onOpenAdNode?onOpenAdNode(node):onRunGenerator(node))}>在广告工作台编辑</button>}
        </div>
      )}

      {/* BODY: 2. LOAD MEDIA NODE */}
      {node.type === 'load_image' && (
        <div
          className="flex-1 p-2.5 flex flex-col gap-2"
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const f = e.dataTransfer.files?.[0];
            if (f) onUploadToNode(node.id, f);
          }}
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*,audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadToNode(node.id, f);
              e.target.value = '';
            }}
          />
          {node.mediaUrl ? (
            <div className="relative flex-1 rounded-xl overflow-hidden bg-black/5 flex items-center justify-center min-h-40">
              {node.mediaKind === 'video' ? (
                <video
                  src={node.mediaUrl}
                  controls
                  playsInline
                  className="w-full h-full max-h-72 object-contain bg-black"
                  onPointerDown={(e) => e.stopPropagation()}
                />
              ) : node.mediaKind === 'audio' ? (
                <div className="w-full p-4 flex flex-col items-center gap-3" onPointerDown={(e) => e.stopPropagation()}>
                  <div className="w-12 h-12 rounded-2xl bg-violet-500/15 text-violet-500 flex items-center justify-center">
                    <Music className="w-6 h-6" />
                  </div>
                  <div className="text-xs font-medium truncate max-w-full">{node.fileName || '音频参考'}</div>
                  <audio src={node.mediaUrl} controls className="w-full h-9" />
                </div>
              ) : (
                <img
                  src={node.mediaUrl}
                  alt={node.fileName || 'media'}
                  draggable={false}
                  className="w-full h-full max-h-72 object-contain"
                  onDoubleClick={() => onPreview(node.mediaUrl!, 'image', node.fileName || '素材')}
                />
              )}
              <button
                onClick={() => fileRef.current?.click()}
                onPointerDown={(e) => e.stopPropagation()}
                className="opacity-0 group-hover/card:opacity-100 absolute top-2 right-2 px-2 py-1 rounded-lg text-[11px] bg-black/65 text-white transition-opacity"
              >
                替换素材
              </button>
            </div>
          ) : (
            <button
              onClick={() => fileRef.current?.click()}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex-1 min-h-40 rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-2 transition-colors hover:border-sky-500"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
            >
              <Upload className="w-6 h-6 opacity-60" />
              <span className="text-xs font-medium">点击上传或拖入图片 / 视频 / 音频</span>
            </button>
          )}
          {(node.fileName || node.mediaWidth) && (
            <div className="flex items-center justify-between text-[11px] px-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
              <span className="truncate">{node.fileName}</span>
              <span className="shrink-0 ml-2">
                {node.mediaWidth ? `${node.mediaWidth}×${node.mediaHeight}` : ''}
                {node.mediaDuration ? ` · ${node.mediaDuration.toFixed(1)}s` : ''}
              </span>
            </div>
          )}
        </div>
      )}

      {/* BODY: 3. VIEWER RESULT CARD (IMAGE OR VIDEO) */}
      {viewer && (
        <div className="flex-1 relative overflow-hidden rounded-b-2xl flex flex-col bg-black/5">
          {isBusy ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-5 shimmer-bg">
              <div className="text-xs font-semibold">{node.phase || '正在生成…'}</div>
              <div className="w-full max-w-52 h-1.5 rounded-full overflow-hidden bg-black/15 dark:bg-white/15">
                <div className="h-full bg-sky-500 transition-all duration-300" style={{ width: `${Math.max(6, node.percent || 6)}%` }} />
              </div>
              <div className="flex items-center gap-2 text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                <span>{node.percent || 0}%</span>
                {node.runningSince || node.elapsedSeconds ? <span>· 已用 <Elapsed start={node.runningSince} seconds={node.elapsedSeconds}/></span> : null}
              </div>
              {node.jobId && (
                <button
                  onClick={(e) => { e.stopPropagation(); onCancelJob(node.jobId!); }}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="mt-1 px-3 py-1 rounded-xl text-xs bg-red-500/15 text-red-600 hover:bg-red-500/25 flex items-center gap-1"
                >
                  <Square className="w-3 h-3" /> 停止生成
                </button>
              )}
            </div>
          ) : node.status === 'error' ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 p-4 text-center">
              <AlertCircle className="w-7 h-7 text-red-500" />
              <div className="text-xs font-medium text-red-500">生成失败</div>
              <div className="text-[11px] break-all max-h-28 overflow-y-auto" style={{ color: 'var(--text-secondary)' }}>
                {node.error || '未知错误'}
              </div>
            </div>
          ) : node.mediaUrl ? (
            <div className="relative flex-1 flex items-center justify-center bg-black/90">
              {node.type === 'video' || node.mediaKind === 'video' ? (
                <video
                  src={node.mediaUrl}
                  controls
                  playsInline
                  loop
                  className="w-full h-full object-contain"
                  onPointerDown={(e) => e.stopPropagation()}
                />
              ) : (
                <img
                  src={node.mediaUrl}
                  alt={node.fileName || 'result'}
                  draggable={false}
                  className="w-full h-full object-contain cursor-zoom-in"
                  onDoubleClick={() =>
                    onPreview(
                      node.mediaUrl!,
                      'image',
                      node.fileName || node.id,
                      node.elapsedSeconds ? `耗时 ${formatDurationSec(node.elapsedSeconds)}` : undefined
                    )
                  }
                />
              )}
              {(node.mediaWidth || node.mediaDuration) && (
                <div className="pointer-events-none absolute bottom-2 left-2 px-2 py-0.5 rounded-lg text-[10px] font-medium bg-black/60 text-white/90 tabular-nums">
                  {node.mediaWidth ? `${node.mediaWidth}×${node.mediaHeight}` : ''}
                  {node.mediaDuration ? ` · ${node.mediaDuration.toFixed(1)}s` : ''}
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
              {node.agentRunId ? '已预留结果位置 · 在助手中执行方案' : '等待输出结果'}
            </div>
          )}
        </div>
      )}

      {/* BODY: 4. IMAGE / VIDEO GENERATOR CARD */}
      {!viewer && (node.type === 'image' || node.type === 'video') && (
        <div className="p-3 flex flex-col gap-2.5 text-xs" onPointerDown={(e) => e.stopPropagation()}>
          {/* Upstream Context Indicators */}
          {upstreamTexts.length > 0 && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px]">
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                已继承 {upstreamTexts.length} 段上游文本设定（自动拼入提示词）
              </span>
            </div>
          )}

          {/* Upstream Ordered Reference Strip */}
          {upstreamRefs.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <span>已连接参考素材（点击插入编号，支持手打「图片1」）</span>
                <span className="tabular-nums">{upstreamRefs.length} 项</span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {upstreamRefs.map((r, idx) => (
                  <div
                    key={r.node.id}
                    className="shrink-0 flex items-center gap-1 p-1 rounded-xl border"
                    style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}
                  >
                    {r.kind === 'audio' ? (
                      <div className="w-7 h-7 rounded-lg bg-violet-500/15 text-violet-500 flex items-center justify-center">
                        <Volume2 className="w-3.5 h-3.5" />
                      </div>
                    ) : r.kind === 'video' ? (
                      <div className="w-7 h-7 rounded-lg bg-sky-500/15 text-sky-500 flex items-center justify-center">
                        <Film className="w-3.5 h-3.5" />
                      </div>
                    ) : (
                      <img src={r.mediaUrl} alt={r.token} className="w-7 h-7 rounded-lg object-cover bg-black/10" />
                    )}
                    <button
                      onClick={() => insertTokenAtCursor(r.token)}
                      className="px-1.5 py-0.5 rounded-md font-semibold text-[11px] hover:bg-sky-500/15 text-sky-600 dark:text-sky-400"
                      title={`点击将 ${r.token} 插入提示词`}
                    >
                      {r.token}
                    </button>
                    <div className="flex flex-col">
                      <button
                        disabled={idx === 0}
                        onClick={() => moveRefOrder(idx, -1)}
                        className="disabled:opacity-25 hover:text-sky-500 leading-none"
                        title="前移"
                      >
                        <ChevronLeft className="w-3 h-3" />
                      </button>
                      <button
                        disabled={idx === upstreamRefs.length - 1}
                        onClick={() => moveRefOrder(idx, 1)}
                        className="disabled:opacity-25 hover:text-sky-500 leading-none"
                        title="后移"
                      >
                        <ChevronRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Prompt Textarea */}
          <textarea
            ref={promptRef}
            rows={4}
            value={node.prompt || ''}
            onChange={(e) => onUpdate(node.id, { prompt: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                onRunGenerator(node);
              }
            }}
            placeholder={
              node.type === 'video'
                ? '描述画面变化、镜头运动与动作细节（多图参考可写 @图1 / 图片1，Ctrl+Enter 运行）…'
                : '描述想要生成的画面（连接多张参考图后可写 @图1 / 图片1，Ctrl+Enter 运行）…'
            }
            className="w-full px-2.5 py-2 rounded-xl border outline-none resize-y text-xs leading-relaxed select-text"
            style={{
              background: 'var(--bg-surface-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />

          {/* Model + Ratio / Resolution */}
          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={availableModels.some((m) => m.id === node.model) ? node.model : (availableModels[0]?.id || 'tela:minimax-h3')}
              onChange={(e) => onUpdate(node.id, { model: e.target.value })}
              className="px-2 py-1.5 rounded-xl border outline-none text-[11px] font-medium truncate"
              style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              {Array.from(
                availableModels.reduce((acc, m) => {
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
            <select
              value={normalizePresetResolution(node.resolution, node.type === 'video')}
              onChange={(e) => {
                const list = node.type === 'video' ? VIDEO_RATIOS : IMAGE_RATIOS;
                const picked = list.find((r) => r.resolution === e.target.value);
                onUpdate(node.id, { resolution: e.target.value, ratio: picked?.ratio || node.ratio });
              }}
              className="px-2 py-1.5 rounded-xl border outline-none text-[11px] tabular-nums"
              style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              {(node.type === 'video' ? VIDEO_RATIOS : IMAGE_RATIOS).map((r) => (
                <option key={r.resolution} value={r.resolution}>{r.label}</option>
              ))}
            </select>
          </div>

          {/* Video-specific row: Mode + Duration + Audio */}
          {node.type === 'video' && (
            <div className="grid grid-cols-3 gap-1.5">
              <select
                value={node.videoMode || 'reference-to-video'}
                onChange={(e) => onUpdate(node.id, { videoMode: e.target.value as CanvasNode['videoMode'] })}
                className="px-2 py-1.5 rounded-xl border outline-none text-[11px]"
                style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                title="视频生成模式"
              >
                <option value="reference-to-video">多素材参考</option>
                <option value="first-frame">首帧生视频</option>
                <option value="first-last-frame">首尾帧过渡</option>
                <option value="extend">视频续写</option>
              </select>
              <select
                value={node.videoDurationSec || VIDEO_DURATIONS.find((d) => d.frames === node.frames)?.sec || 5}
                onChange={(e) => {
                  const sec = Number(e.target.value);
                  const preset = VIDEO_DURATIONS.find((d) => d.sec === sec);
                  const f = preset?.frames || Math.round(sec * 24 + 1);
                  onUpdate(node.id, {
                    frames: f,
                    videoDurationSec: sec,
                    spark: f > 73,
                    stepCache: f > 73 ? 'liteca' : 'off'
                  });
                }}
                className="px-2 py-1.5 rounded-xl border outline-none text-[11px] tabular-nums"
                style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                title="视频时长（HappyWan 最长支持 45 秒）"
              >
                {VIDEO_DURATIONS.map((d) => (
                  <option key={d.sec} value={d.sec}>{d.label}</option>
                ))}
              </select>
              <select
                value={node.audioMode || 'none'}
                onChange={(e) => onUpdate(node.id, { audioMode: e.target.value as CanvasNode['audioMode'] })}
                className="px-2 py-1.5 rounded-xl border outline-none text-[11px]"
                style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <option value="none">无声</option>
                <option value="generate">生成音频</option>
                <option value="forced">沿用原声</option>
              </select>
            </div>
          )}

          {/* Collapsible Advanced Params */}
          {showAdvanced && (
            <div className="p-2.5 rounded-xl border space-y-2" style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}>
              <div className="grid grid-cols-3 gap-1.5">
                <label className="space-y-0.5">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>步数</span>
                  <input
                    type="number"
                    value={node.steps ?? 25}
                    onChange={(e) => onUpdate(node.id, { steps: Number(e.target.value) || 25 })}
                    className="w-full px-2 py-1 rounded-lg border text-[11px] tabular-nums outline-none"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>CFG</span>
                  <input
                    type="number"
                    step="0.5"
                    value={node.cfg ?? 4.5}
                    onChange={(e) => onUpdate(node.id, { cfg: Number(e.target.value) || 4.5 })}
                    className="w-full px-2 py-1 rounded-lg border text-[11px] tabular-nums outline-none"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>种子 (-1随机)</span>
                  <input
                    type="number"
                    value={node.seed ?? -1}
                    onChange={(e) => onUpdate(node.id, { seed: Number(e.target.value) })}
                    className="w-full px-2 py-1 rounded-lg border text-[11px] tabular-nums outline-none"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                </label>
              </div>
              {node.type === 'image' && (
                <label className="flex items-center justify-between text-[11px]">
                  <span style={{ color: 'var(--text-secondary)' }}>参考强度模式</span>
                  <select
                    value={node.refMode || 'match'}
                    onChange={(e) => onUpdate(node.id, { refMode: e.target.value as CanvasNode['refMode'] })}
                    className="px-2 py-1 rounded-lg border text-[11px]"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  >
                    <option value="match">标准参考 (保留结构)</option>
                    <option value="prompt">语义换风 (:prompt)</option>
                  </select>
                </label>
              )}
              {node.type === 'video' && (
                <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(node.spark)}
                    onChange={(e) => onUpdate(node.id, { spark: e.target.checked, stepCache: e.target.checked ? 'liteca' : 'off' })}
                  />
                  启用 Spark 稀疏注意力 + LiteCA 加速（长视频推荐）
                </label>
              )}
              <input
                value={node.negative || ''}
                onChange={(e) => onUpdate(node.id, { negative: e.target.value })}
                placeholder="负向提示词…"
                className="w-full px-2 py-1 rounded-lg border text-[11px] outline-none"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
            </div>
          )}

          {/* Footer: Advanced toggle + Workbench jump (if ad node) + Run single card */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex items-center gap-1 px-2 py-1.5 rounded-xl text-[11px] hover:bg-black/5 dark:hover:bg-white/8"
                style={{ color: showAdvanced ? 'var(--brand)' : 'var(--text-secondary)' }}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" /> 高级参数
              </button>
              {node.adRole && onOpenAdNode && (
                <button
                  onClick={() => onOpenAdNode(node)}
                  className="px-2 py-1.5 rounded-xl text-[11px] hover:bg-black/5 dark:hover:bg-white/8"
                  style={{ color: '#7970ce' }}
                  title="回到广告工作台编辑此镜头"
                >
                  工作台
                </button>
              )}
            </div>
            <button
              onClick={() => onRunGenerator(node)}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold transition-transform active:scale-95 cursor-pointer"
              style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
              title={node.type === 'video' ? '立即单独执行此视频卡片' : '立即单独执行此图片卡片'}
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {node.type === 'video' ? '生成视频' : '生成图片'}
            </button>
          </div>
        </div>
      )}

      {/* Bottom-right Resize Handle */}
      <div
        onPointerDown={(e) => {
          e.stopPropagation();
          onStartResizeNode(e, node.id);
        }}
        className="opacity-0 group-hover/card:opacity-60 hover:opacity-100 absolute right-1 bottom-1 w-3.5 h-3.5 cursor-nwse-resize"
        title="拖动调整卡片大小"
      >
        <svg viewBox="0 0 12 12" className="w-full h-full">
          <path d="M 10 2 L 2 10 M 10 6 L 6 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
};
