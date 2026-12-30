import React, { useRef, useState, useEffect } from 'react';
import { Type, ImagePlus, Sparkles, Film, Frame, Maximize2, X, LayoutGrid, Workflow } from 'lucide-react';
import type { CanvasConnection, CanvasGroup, CanvasNode, ModelOption, NodeType } from '../types';
import { bezierPath, resolveUpstreamInputs } from '../utils/layout';
import { NodeCard } from './NodeCard';

interface Props {
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  groups: CanvasGroup[];
  pan: { x: number; y: number };
  zoom: number;
  selectedIds: string[];
  models: ModelOption[];
  onPanZoomChange: (pan: { x: number; y: number }, zoom: number) => void;
  onSelectIds: (ids: string[]) => void;
  onUpdateNodes: (updater: (prev: CanvasNode[]) => CanvasNode[], recordHistory?: boolean) => void;
  onUpdateGroups: (updater: (prev: CanvasGroup[]) => CanvasGroup[]) => void;
  onConnect: (fromId: string, toId: string) => void;
  onDeleteConnection: (connId: string) => void;
  onDeleteNode: (id: string) => void;
  onAddNodeAt: (type: NodeType, worldX: number, worldY: number) => void;
  onAddGroupAt: (worldX: number, worldY: number) => void;
  onArrange: (mode: 'flow' | 'grid') => void;
  onFitAll: () => void;
  onRunGenerator: (node: CanvasNode) => void;
  onOpenAdNode?: (node: CanvasNode) => void;
  onCancelJob: (jobId: string) => void;
  onUploadToNode: (nodeId: string, file: File) => void;
  onDropFilesOnCanvas: (files: File[], worldX: number, worldY: number) => void;
  onQuickSpawn: (sourceNode: CanvasNode, action: 'edit-image' | 'first-frame' | 'r2v' | 'extend') => void;
  onPreview: (url: string, kind: 'image' | 'video', title: string, meta?: string) => void;
}

export const CanvasBoard: React.FC<Props> = ({
  nodes, connections, groups, pan, zoom, selectedIds, models,
  onPanZoomChange, onSelectIds, onUpdateNodes, onUpdateGroups,
  onConnect, onDeleteConnection, onDeleteNode, onAddNodeAt, onAddGroupAt,
  onArrange, onFitAll, onRunGenerator, onOpenAdNode, onCancelJob, onUploadToNode, onDropFilesOnCanvas,
  onQuickSpawn, onPreview
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [selectedConnId, setSelectedConnId] = useState<string | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ screenX: number; screenY: number; worldX: number; worldY: number } | null>(null);

  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [wiring, setWiring] = useState<{ fromId: string; x2: number; y2: number } | null>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});

  useEffect(() => {
    const world = worldRef.current;
    if (!world || typeof ResizeObserver === 'undefined') return;
    const measureAll = () => {
      const next: Record<string, number> = {};
      world.querySelectorAll<HTMLElement>('[data-node-id]').forEach((el) => {
        const id = el.getAttribute('data-node-id');
        if (id && el.offsetHeight > 0) next[id] = el.offsetHeight;
      });
      setMeasuredHeights((prev) => {
        const keys = Object.keys(next);
        if (keys.length === Object.keys(prev).length && keys.every((k) => prev[k] === next[k])) return prev;
        return next;
      });
    };
    const ro = new ResizeObserver(measureAll);
    world.querySelectorAll<HTMLElement>('[data-node-id]').forEach((el) => ro.observe(el));
    measureAll();
    return () => ro.disconnect();
  }, [nodes]);

  const dragRef = useRef<{
    mode: 'pan' | 'nodes' | 'resize' | 'group' | 'marquee' | 'wire' | null;
    startClientX: number;
    startClientY: number;
    startPan: { x: number; y: number };
    moved: boolean;
    nodeStarts?: Map<string, { x: number; y: number }>;
    resizeId?: string;
    resizeStart?: { w: number; h: number };
    groupId?: string;
    groupStart?: { x: number; y: number };
    wireFromId?: string;
  }>({ mode: null, startClientX: 0, startClientY: 0, startPan: { x: 0, y: 0 }, moved: false });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        setSpaceDown(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const sx = clientX - (rect?.left || 0);
    const sy = clientY - (rect?.top || 0);
    return { x: (sx - pan.x) / zoom, y: (sy - pan.y) / zoom };
  };

  const handleWheel = (e: React.WheelEvent) => {
    const target = e.target as HTMLElement;
    if (!e.ctrlKey && target.closest('textarea')) return;
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const nextZoom = Math.min(2.6, Math.max(0.12, zoom * factor));
    const worldX = (mx - pan.x) / zoom;
    const worldY = (my - pan.y) / zoom;
    onPanZoomChange(
      { x: mx - worldX * nextZoom, y: my - worldY * nextZoom },
      nextZoom
    );
  };

  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    setContextMenu(null);
    setSelectedConnId(null);
    if (e.button === 2) return;

    if (e.shiftKey && e.button === 0 && !spaceDown) {
      const w = toWorld(e.clientX, e.clientY);
      dragRef.current = { mode: 'marquee', startClientX: e.clientX, startClientY: e.clientY, startPan: pan, moved: false };
      setMarquee({ x1: w.x, y1: w.y, x2: w.x, y2: w.y });
      return;
    }

    if (e.button === 0 || e.button === 1) {
      onSelectIds([]);
      dragRef.current = { mode: 'pan', startClientX: e.clientX, startClientY: e.clientY, startPan: { ...pan }, moved: false };
    }
  };

  const handleStartDragNode = (e: React.PointerEvent, id: string) => {
    setContextMenu(null);
    if (spaceDown || e.button === 1) {
      dragRef.current = { mode: 'pan', startClientX: e.clientX, startClientY: e.clientY, startPan: { ...pan }, moved: false };
      return;
    }
    const idsToMove = selectedIds.includes(id) ? selectedIds : [id];
    if (!selectedIds.includes(id)) onSelectIds([id]);
    const nodeStarts = new Map<string, { x: number; y: number }>();
    for (const n of nodes) {
      if (idsToMove.includes(n.id)) nodeStarts.set(n.id, { x: n.x, y: n.y });
    }
    dragRef.current = {
      mode: 'nodes',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPan: pan,
      moved: false,
      nodeStarts
    };
  };

  const handleStartResizeNode = (e: React.PointerEvent, id: string) => {
    const n = nodes.find((item) => item.id === id);
    if (!n) return;
    dragRef.current = {
      mode: 'resize',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPan: pan,
      moved: false,
      resizeId: id,
      resizeStart: { w: n.width, h: n.height }
    };
  };

  const handleStartWire = (e: React.PointerEvent, fromId: string) => {
    const w = toWorld(e.clientX, e.clientY);
    dragRef.current = {
      mode: 'wire',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPan: pan,
      moved: true,
      wireFromId: fromId
    };
    setWiring({ fromId, x2: w.x, y2: w.y });
  };

  const handleCompleteWire = (toId: string) => {
    if (dragRef.current.mode === 'wire' && dragRef.current.wireFromId) {
      onConnect(dragRef.current.wireFromId, toId);
      dragRef.current.mode = null;
      setWiring(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const st = dragRef.current;
    if (!st.mode) return;
    const dx = e.clientX - st.startClientX;
    const dy = e.clientY - st.startClientY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) st.moved = true;

    if (st.mode === 'pan') {
      onPanZoomChange({ x: st.startPan.x + dx, y: st.startPan.y + dy }, zoom);
    } else if (st.mode === 'nodes' && st.nodeStarts) {
      const wx = dx / zoom;
      const wy = dy / zoom;
      onUpdateNodes(
        (prev) =>
          prev.map((n) => {
            const init = st.nodeStarts!.get(n.id);
            return init ? { ...n, x: Math.round(init.x + wx), y: Math.round(init.y + wy) } : n;
          }),
        false
      );
    } else if (st.mode === 'resize' && st.resizeId && st.resizeStart) {
      const nw = Math.max(240, Math.round(st.resizeStart.w + dx / zoom));
      const nh = Math.max(180, Math.round(st.resizeStart.h + dy / zoom));
      onUpdateNodes(
        (prev) => prev.map((n) => (n.id === st.resizeId ? { ...n, width: nw, height: nh } : n)),
        false
      );
    } else if (st.mode === 'group' && st.groupId && st.groupStart) {
      const wx = dx / zoom;
      const wy = dy / zoom;
      if(st.nodeStarts?.size){
        onUpdateNodes(prev=>prev.map(n=>{
          const origin=st.nodeStarts!.get(n.id);
          return origin?{...n,x:Math.round(origin.x+wx),y:Math.round(origin.y+wy)}:n;
        }));
      }
      onUpdateGroups((prev) =>
        prev.map((g) => (g.id === st.groupId ? { ...g, x: Math.round(st.groupStart!.x + wx), y: Math.round(st.groupStart!.y + wy) } : g))
      );
    } else if (st.mode === 'marquee') {
      const w = toWorld(e.clientX, e.clientY);
      setMarquee((prev) => (prev ? { ...prev, x2: w.x, y2: w.y } : null));
    } else if (st.mode === 'wire') {
      const w = toWorld(e.clientX, e.clientY);
      setWiring((prev) => (prev ? { ...prev, x2: w.x, y2: w.y } : null));
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const st = dragRef.current;
    if (!st.mode) return;

    if (st.mode === 'marquee' && marquee) {
      const minX = Math.min(marquee.x1, marquee.x2);
      const maxX = Math.max(marquee.x1, marquee.x2);
      const minY = Math.min(marquee.y1, marquee.y2);
      const maxY = Math.max(marquee.y1, marquee.y2);
      const hits = nodes
        .filter((n) => n.x + n.width >= minX && n.x <= maxX && n.y + n.height >= minY && n.y <= maxY)
        .map((n) => n.id);
      onSelectIds(hits);
      setMarquee(null);
    } else if (st.mode === 'wire' && st.wireFromId) {
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const card = el?.closest('[data-node-id]') as HTMLElement | null;
      const toId = card?.getAttribute('data-node-id');
      if (toId && toId !== st.wireFromId) {
        onConnect(st.wireFromId, toId);
      }
      setWiring(null);
    } else if ((st.mode === 'nodes' || st.mode === 'resize') && st.moved) {
      onUpdateNodes((prev) => [...prev], true);
    }
    st.mode = null;
  };

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const dotSize = 23 * zoom * Math.pow(2,Math.ceil(Math.log2(.72 / zoom)));

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full overflow-hidden ${spaceDown ? 'cursor-grab' : 'cursor-default'}`}
      style={{
        backgroundColor: 'var(--bg-canvas)',
        backgroundImage: `radial-gradient(var(--bg-dot) .95px, transparent 1.15px)`,
        backgroundSize: `${dotSize}px ${dotSize}px`,
        backgroundPosition: `${pan.x % dotSize}px ${pan.y % dotSize}px`
      }}
      onWheel={handleWheel}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onContextMenu={(e) => {
        e.preventDefault();
        const w = toWorld(e.clientX, e.clientY);
        setContextMenu({ screenX: e.clientX, screenY: e.clientY, worldX: w.x, worldY: w.y });
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0) {
          const w = toWorld(e.clientX, e.clientY);
          onDropFilesOnCanvas(files, w.x, w.y);
        }
      }}
    >
      <div
        ref={worldRef}
        className="absolute top-0 left-0 origin-top-left"
        style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }}
      >
        {groups.map((g) => (
          <div
            key={g.id}
            style={{
              transform: `translate3d(${g.x}px, ${g.y}px, 0)`,
              width: g.width,
              height: g.height,
              borderColor: 'var(--border-strong)',
              background: 'rgba(148, 163, 184, 0.06)'
            }}
            className="absolute top-0 left-0 rounded-3xl border-2 border-dashed"
          >
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                if ((e.target as Element).closest('button,input'))return;
                const grouped=nodes.filter(n=>n.x>=g.x&&n.y>=g.y&&n.x+n.width<=g.x+g.width+2&&n.y+n.height/2<=g.y+g.height);
                dragRef.current = {
                  mode: 'group',
                  nodeStarts:new Map(grouped.map(n=>[n.id,{x:n.x,y:n.y}])),
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startPan: pan,
                  moved: false,
                  groupId: g.id,
                  groupStart: { x: g.x, y: g.y }
                };
              }}
              className="flex items-center justify-between px-4 py-2 cursor-grab"
            >
              {g.id.startsWith('group-')&&nodes.some(n=>'group-'+n.agentRunId===g.id)&&
                <span className="shrink-0 mr-2 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-orange-500/12 text-orange-500">Agent</span>}
              <input
                value={g.title}
                onChange={(e) =>
                  onUpdateGroups((prev) => prev.map((it) => (it.id === g.id ? { ...it, title: e.target.value } : it)))
                }
                onPointerDown={(e) => e.stopPropagation()}
                className="bg-transparent outline-none text-xs font-semibold mr-auto"
                style={{ color: 'var(--text-secondary)' }}
              />
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onUpdateGroups((prev) => prev.filter((it) => it.id !== g.id));
                }}
                className="p-1 rounded-lg hover:bg-black/10"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}

        <svg className="overflow-visible pointer-events-none absolute top-0 left-0" width={1} height={1}>
          {connections.map((c) => {
            const src = byId.get(c.from);
            const dst = byId.get(c.to);
            if (!src || !dst) return null;
            const x1 = src.x + src.width;
            const y1 = src.y + (measuredHeights[src.id] ?? src.height) / 2;
            const x2 = dst.x;
            const y2 = dst.y + (measuredHeights[dst.id] ?? dst.height) / 2;
            const d = bezierPath(x1, y1, x2, y2);
            const active = selectedConnId === c.id || selectedIds.includes(c.from) || selectedIds.includes(c.to);
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            return (
              <g key={c.id}>
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  className="pointer-events-auto cursor-pointer"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedConnId((prev) => (prev === c.id ? null : c.id));
                  }}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={active ? 'var(--wire-active)' : 'var(--wire)'}
                  strokeWidth={active ? 2.5 : 1.75}
                  strokeOpacity={active ? 0.95 : 0.55}
                />
                {selectedConnId === c.id && (
                  <g
                    transform={`translate(${mx}, ${my})`}
                    className="pointer-events-auto cursor-pointer"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onDeleteConnection(c.id);
                      setSelectedConnId(null);
                    }}
                  >
                    <circle r={11} fill="#ef4444" />
                    <path d="M -4 -4 L 4 4 M 4 -4 L -4 4" stroke="#ffffff" strokeWidth={2} strokeLinecap="round" />
                  </g>
                )}
              </g>
            );
          })}

          {wiring && (() => {
            const src = byId.get(wiring.fromId);
            if (!src) return null;
            const x1 = src.x + src.width;
            const y1 = src.y + (measuredHeights[src.id] ?? src.height) / 2;
            return (
              <path
                d={bezierPath(x1, y1, wiring.x2, wiring.y2)}
                fill="none"
                stroke="var(--wire-active)"
                strokeWidth={2.5}
                strokeDasharray="6 4"
              />
            );
          })()}
        </svg>

        {nodes.map((node) => {
          const { texts, refs } = resolveUpstreamInputs(node, nodes, connections);
          return (
            <NodeCard
              key={node.id}
              node={node}
              selected={selectedIds.includes(node.id)}
              models={models}
              upstreamTexts={texts}
              upstreamRefs={refs}
              onSelect={(id, additive) => {
                if (additive) {
                  onSelectIds(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
                } else if (!selectedIds.includes(id)) {
                  onSelectIds([id]);
                }
              }}
              onStartDragNode={handleStartDragNode}
              onStartResizeNode={handleStartResizeNode}
              onStartWire={handleStartWire}
              onCompleteWire={handleCompleteWire}
              onUpdate={(id, patch) =>
                onUpdateNodes((prev) => prev.map((n) => (n.id === id ? { ...n, ...patch } : n)), false)
              }
              onDelete={onDeleteNode}
              onRunGenerator={onRunGenerator}
              onOpenAdNode={onOpenAdNode}
              onCancelJob={onCancelJob}
              onUploadToNode={onUploadToNode}
              onQuickSpawn={onQuickSpawn}
              onPreview={onPreview}
            />
          );
        })}

        {marquee && (
          <div
            style={{
              left: Math.min(marquee.x1, marquee.x2),
              top: Math.min(marquee.y1, marquee.y2),
              width: Math.abs(marquee.x2 - marquee.x1),
              height: Math.abs(marquee.y2 - marquee.y1)
            }}
            className="absolute border-2 border-sky-500 bg-sky-500/12 rounded-lg pointer-events-none"
          />
        )}
      </div>

      {contextMenu && (
        <div
          style={{
            left: contextMenu.screenX,
            top: contextMenu.screenY,
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            boxShadow: 'var(--float-shadow)'
          }}
          className="fixed z-50 w-44 rounded-2xl border p-1.5 text-xs space-y-0.5"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {[
            { icon: <Type className="w-3.5 h-3.5 text-amber-500" />, label: '新建文本设定', fn: () => onAddNodeAt('text', contextMenu.worldX, contextMenu.worldY) },
            { icon: <ImagePlus className="w-3.5 h-3.5 text-emerald-500" />, label: '新建素材节点', fn: () => onAddNodeAt('load_image', contextMenu.worldX, contextMenu.worldY) },
            { icon: <Sparkles className="w-3.5 h-3.5 text-sky-500" />, label: '新建生图节点', fn: () => onAddNodeAt('image', contextMenu.worldX, contextMenu.worldY) },
            { icon: <Film className="w-3.5 h-3.5 text-violet-500" />, label: '新建视频节点', fn: () => onAddNodeAt('video', contextMenu.worldX, contextMenu.worldY) },
            { icon: <Frame className="w-3.5 h-3.5" />, label: '新建分组框', fn: () => onAddGroupAt(contextMenu.worldX, contextMenu.worldY) },
            { icon: <Workflow className="w-3.5 h-3.5 text-sky-500" />, label: '按流程整理节点 (L)', fn: () => onArrange('flow') },
            { icon: <LayoutGrid className="w-3.5 h-3.5 text-indigo-500" />, label: '按分类网格平铺', fn: () => onArrange('grid') },
            { icon: <Maximize2 className="w-3.5 h-3.5" />, label: '全览所有节点 (F)', fn: onFitAll }
          ].map((item) => (
            <button
              key={item.label}
              onClick={() => {
                item.fn();
                setContextMenu(null);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/8 text-left font-medium"
            >
              {item.icon} {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
