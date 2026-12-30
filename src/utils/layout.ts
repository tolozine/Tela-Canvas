import type { CanvasConnection, CanvasGroup, CanvasNode, MediaKind } from '../types';

export function isViewerNode(n: CanvasNode): boolean {
  return (n.type === 'image' || n.type === 'video') && (n.model === 'Viewer' || n.displayMode === 'full');
}

export function isMediaSourceNode(n: CanvasNode): boolean {
  if (n.type === 'load_image') return Boolean(n.filePath || n.mediaUrl);
  if (isViewerNode(n)) return Boolean(n.filePath || n.mediaUrl);
  return false;
}

export function nodeMediaKind(n: CanvasNode): MediaKind {
  if (n.mediaKind && n.mediaKind !== 'unknown') return n.mediaKind;
  if (n.type === 'video') return 'video';
  const src = n.filePath || n.mediaUrl || '';
  const ext = src.split('?')[0].split('.').pop()?.toLowerCase() || '';
  if (['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(ext)) return 'video';
  if (['wav', 'mp3', 'flac', 'm4a', 'ogg', 'aac'].includes(ext)) return 'audio';
  if (['png', 'jpg', 'jpeg', 'webp', 'bmp'].includes(ext)) return 'image';
  return 'image';
}

export interface UpstreamRefItem {
  node: CanvasNode;
  kind: MediaKind;
  token: string;
  filePath: string;
  mediaUrl: string;
}

export function resolveUpstreamInputs(
  targetNode: CanvasNode,
  nodes: CanvasNode[],
  connections: CanvasConnection[]
): { texts: CanvasNode[]; refs: UpstreamRefItem[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = connections.filter((c) => c.to === targetNode.id);
  const texts: CanvasNode[] = [];
  const rawMediaNodes: CanvasNode[] = [];

  for (const c of incoming) {
    const src = byId.get(c.from);
    if (!src) continue;
    if (src.type === 'text') {
      if (src.text && src.text.trim()) texts.push(src);
    } else if (isMediaSourceNode(src)) {
      rawMediaNodes.push(src);
    } else if (!isViewerNode(src) && src.prompt?.trim()) {
      texts.push({...src,text:src.prompt});
    }
  }

  const order = targetNode.referenceOrder || [];
  const orderedMedia = [...rawMediaNodes].sort((a, b) => {
    const ia = order.indexOf(a.id);
    const ib = order.indexOf(b.id);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return 0;
  });

  let imgN = 0;
  let vidN = 0;
  let audN = 0;
  const refs: UpstreamRefItem[] = orderedMedia.map((node) => {
    const kind = nodeMediaKind(node);
    let token = '';
    if (kind === 'video') token = `@视频${++vidN}`;
    else if (kind === 'audio') token = `@音频${++audN}`;
    else token = `@图${++imgN}`;
    return {
      node,
      kind,
      token,
      filePath: node.filePath || '',
      mediaUrl: node.mediaUrl || ''
    };
  });

  return { texts, refs };
}

export function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(60, Math.abs(x2 - x1) * 0.45);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function computeSpawnPosition(
  parent: CanvasNode,
  existingNodes: CanvasNode[],
  _width: number,
  _height: number
): { x: number; y: number } {
  const siblings = existingNodes.filter((n) => n.resultParentId === parent.id);
  const baseX = Math.round(parent.x + parent.width + 88);
  if (siblings.length === 0) {
    return { x: baseX, y: Math.round(parent.y) };
  }
  const lowest = siblings.reduce((maxY, s) => Math.max(maxY, s.y + s.height), parent.y);
  return { x: baseX, y: Math.round(lowest + 28) };
}

export function fitAllViewport(
  nodes: CanvasNode[],
  viewWidth: number,
  viewHeight: number
): { pan: { x: number; y: number }; zoom: number } {
  if (nodes.length === 0 || viewWidth < 100 || viewHeight < 100) {
    return { pan: { x: 80, y: 60 }, zoom: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  const pad = 110;
  const bw = Math.max(200, maxX - minX);
  const bh = Math.max(200, maxY - minY);
  const zoom = Math.min(1.15, Math.max(0.12, Math.min((viewWidth - pad * 2) / bw, (viewHeight - pad * 2) / bh)));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return {
    zoom,
    pan: {
      x: viewWidth / 2 - cx * zoom,
      y: viewHeight / 2 - cy * zoom
    }
  };
}

function estimateNodeHeight(n: CanvasNode): number {
  if (n.height && n.height > 120) return n.height;
  if (n.type === 'text') return 220;
  if (n.type === 'load_image') return 260;
  if (n.type === 'video') return isViewerNode(n) ? 280 : 420;
  return isViewerNode(n) ? 360 : 380;
}

export function autoArrangeNodes(
  nodes: CanvasNode[],
  connections: CanvasConnection[],
  groups: CanvasGroup[],
  mode: 'flow' | 'grid' = 'flow'
): { nodes: CanvasNode[]; groups: CanvasGroup[] } {
  if (nodes.length === 0) return { nodes, groups };

  const GAP_X = 56;
  const GAP_Y = 48;
  const COL_GAP = 110;
  const placed = new Map<string, { x: number; y: number }>();

  const placeGridRows = (list: CanvasNode[], startX: number, startY: number, maxCols = 5): number => {
    if (!list.length) return startY;
    let y = startY;
    for (let i = 0; i < list.length; i += maxCols) {
      const row = list.slice(i, i + maxCols);
      let x = startX;
      let rowH = 0;
      for (const n of row) {
        const w = n.width || 320;
        const h = estimateNodeHeight(n);
        placed.set(n.id, { x: Math.round(x), y: Math.round(y) });
        x += w + GAP_X;
        rowH = Math.max(rowH, h);
      }
      y += rowH + GAP_Y;
    }
    return y;
  };

  if (mode === 'grid') {
    const buckets: CanvasNode[][] = [
      nodes.filter((n) => n.type === 'load_image'),
      nodes.filter((n) => n.adRole === 'master-result'),
      nodes.filter((n) => n.type === 'text'),
      nodes.filter((n) => n.type === 'image' && n.adRole !== 'master-result'),
      nodes.filter((n) => n.type === 'video')
    ];
    const seen = new Set<string>();
    let cursorY = 80;
    for (const bucket of buckets) {
      const unique = bucket.filter((n) => !seen.has(n.id));
      unique.forEach((n) => seen.add(n.id));
      if (unique.length) {
        cursorY = placeGridRows(unique, 80, cursorY, 5) + 40;
      }
    }
    const rest = nodes.filter((n) => !seen.has(n.id));
    if (rest.length) placeGridRows(rest, 80, cursorY, 5);
  } else {
    // 'flow' mode: Band 1 = loose refs & masters; Band 2 = connected DAG columns; Band 3 = other loose nodes
    const validIds = new Set(nodes.map((n) => n.id));
    const adjOut = new Map<string, string[]>();
    const adjIn = new Map<string, string[]>();
    const connectedIds = new Set<string>();

    for (const c of connections) {
      if (!validIds.has(c.from) || !validIds.has(c.to) || c.from === c.to) continue;
      connectedIds.add(c.from);
      connectedIds.add(c.to);
      if (!adjOut.has(c.from)) adjOut.set(c.from, []);
      adjOut.get(c.from)!.push(c.to);
      if (!adjIn.has(c.to)) adjIn.set(c.to, []);
      adjIn.get(c.to)!.push(c.from);
    }

    const looseRefs = nodes.filter((n) => !connectedIds.has(n.id) && n.type === 'load_image');
    const looseMasters = nodes.filter((n) => !connectedIds.has(n.id) && n.adRole === 'master-result');
    const dagNodes = nodes.filter((n) => connectedIds.has(n.id));
    const looseOthers = nodes.filter(
      (n) => !connectedIds.has(n.id) && n.type !== 'load_image' && n.adRole !== 'master-result'
    );

    let cursorY = 80;
    if (looseRefs.length) {
      cursorY = placeGridRows(looseRefs, 80, cursorY, 5) + 36;
    }
    if (looseMasters.length) {
      cursorY = placeGridRows(looseMasters, 80, cursorY, 4) + 36;
    }

    if (dagNodes.length) {
      // Longest-path column rank (cycle-safe)
      const rank = new Map<string, number>();
      dagNodes.forEach((n) => rank.set(n.id, 0));
      for (let iter = 0; iter < Math.min(dagNodes.length, 24); iter++) {
        let changed = false;
        for (const c of connections) {
          if (!rank.has(c.from) || !rank.has(c.to)) continue;
          const nextR = (rank.get(c.from) || 0) + 1;
          if (nextR > (rank.get(c.to) || 0)) {
            rank.set(c.to, nextR);
            changed = true;
          }
        }
        if (!changed) break;
      }

      const maxRank = Math.max(...rank.values());
      const cols: CanvasNode[][] = Array.from({ length: maxRank + 1 }, () => []);
      for (const n of dagNodes) {
        cols[rank.get(n.id) || 0].push(n);
      }

      // Lay out column by column; sort each column by average parent Y to keep wires clean
      let colX = 80;
      let dagBottomY = cursorY;
      for (let r = 0; r <= maxRank; r++) {
        const col = cols[r];
        if (!col.length) continue;
        if (r > 0) {
          col.sort((a, b) => {
            const avgParentY = (n: CanvasNode) => {
              const parents = (adjIn.get(n.id) || []).map((pid) => placed.get(pid)?.y).filter((v): v is number => v !== undefined);
              if (!parents.length) return n.y;
              return parents.reduce((s, v) => s + v, 0) / parents.length;
            };
            return avgParentY(a) - avgParentY(b);
          });
        } else {
          col.sort((a, b) => a.y - b.y);
        }

        let colY = cursorY;
        let maxW = 320;
        for (const n of col) {
          const w = n.width || 320;
          const h = estimateNodeHeight(n);
          // Try to align near first parent's Y when it won't collide with previous node in this column
          const parentYs = (adjIn.get(n.id) || []).map((pid) => placed.get(pid)?.y).filter((v): v is number => v !== undefined);
          const preferredY = parentYs.length ? Math.min(...parentYs) : colY;
          const finalY = Math.max(colY, preferredY);
          placed.set(n.id, { x: Math.round(colX), y: Math.round(finalY) });
          colY = finalY + h + GAP_Y;
          maxW = Math.max(maxW, w);
        }
        dagBottomY = Math.max(dagBottomY, colY);
        colX += maxW + COL_GAP;
      }
      cursorY = dagBottomY + 48;
    }

    if (looseOthers.length) {
      placeGridRows(looseOthers, 80, cursorY, 4);
    }
  }

  const arrangedNodes = nodes.map((n) => {
    const pos = placed.get(n.id);
    return pos ? { ...n, x: pos.x, y: pos.y } : n;
  });

  // Resize adId groups so they neatly enclose their arranged nodes
  const arrangedGroups = groups.map((g) => {
    if (!g.adId) return g;
    const members = arrangedNodes.filter((n) => n.adId === g.adId);
    if (!members.length) return g;
    const minX = Math.min(...members.map((n) => n.x)) - 40;
    const minY = Math.min(...members.map((n) => n.y)) - 56;
    const maxX = Math.max(...members.map((n) => n.x + (n.width || 340))) + 40;
    const maxY = Math.max(...members.map((n) => n.y + estimateNodeHeight(n))) + 40;
    return {
      ...g,
      x: Math.round(minX),
      y: Math.round(minY),
      width: Math.round(maxX - minX),
      height: Math.round(maxY - minY)
    };
  });

  return { nodes: arrangedNodes, groups: arrangedGroups };
}

export const IMAGE_RATIOS: { ratio: string; resolution: string; label: string }[] = [
  { ratio: '1:1', resolution: '768x768', label: '1:1 · 768×768' },
  { ratio: '1:1', resolution: '1024x1024', label: '1:1 · 1024×1024' },
  { ratio: '16:9', resolution: '1280x736', label: '16:9 · 1280×736' },
  { ratio: '9:16', resolution: '736x1280', label: '9:16 · 736×1280' },
  { ratio: '16:9', resolution: '1024x576', label: '16:9 · 1024×576 (快速)' },
  { ratio: '9:16', resolution: '576x1024', label: '9:16 · 576×1024 (快速)' },
  { ratio: '2:3', resolution: '832x1216', label: '2:3 · 832×1216' },
  { ratio: '3:2', resolution: '1216x832', label: '3:2 · 1216×832' },
  { ratio: '1:1', resolution: '512x512', label: '1:1 · 512×512 (快速)' }
];

export const VIDEO_RATIOS: { ratio: string; resolution: string; label: string }[] = [
  { ratio: '16:9', resolution: '1920x1080', label: '16:9 · 1080P' },
  { ratio: '9:16', resolution: '1080x1920', label: '9:16 · 1080P (竖屏)' },
  { ratio: '16:9', resolution: '1280x720', label: '16:9 · 720P' },
  { ratio: '9:16', resolution: '720x1280', label: '9:16 · 720P (竖屏)' },
  { ratio: '16:9', resolution: '832x480', label: '16:9 · 832×480' },
  { ratio: '9:16', resolution: '480x832', label: '9:16 · 480×832' },
  { ratio: '16:9', resolution: '640x384', label: '16:9 · 640×384 (快速)' },
  { ratio: '1:1', resolution: '1024x1024', label: '1:1 · 1080P 方形' },
  { ratio: '1:1', resolution: '768x768', label: '1:1 · 768×768' },
  { ratio: '16:9', resolution: '960x544', label: '16:9 · 960×544' },
  { ratio: '9:16', resolution: '544x960', label: '9:16 · 544×960' }
];

export function normalizePresetResolution(resolution: string | undefined, isVideo: boolean): string {
  const list = isVideo ? VIDEO_RATIOS : IMAGE_RATIOS;
  const raw = String(resolution || '').toLowerCase();
  if (list.some((r) => r.resolution === raw)) return raw;
  if (raw === '1280x720') return '1280x736';
  if (raw === '720x1280') return '736x1280';
  return isVideo ? '832x480' : '768x768';
}

export const VIDEO_DURATIONS: { sec: number; frames: number; label: string }[] = [
  { sec: 1, frames: 22, label: '1 秒' },
  { sec: 2, frames: 56, label: '2.3 秒' },
  { sec: 3, frames: 73, label: '3 秒' },
  { sec: 5, frames: 124, label: '5 秒' },
  { sec: 8, frames: 193, label: '8 秒' },
  { sec: 10, frames: 243, label: '10 秒' },
  { sec: 15, frames: 362, label: '15 秒' },
  { sec: 20, frames: 481, label: '20 秒' },
  { sec: 25, frames: 601, label: '25 秒' },
  { sec: 30, frames: 721, label: '30 秒' },
  { sec: 35, frames: 841, label: '35 秒' },
  { sec: 40, frames: 961, label: '40 秒' },
  { sec: 45, frames: 1081, label: '45 秒' }
];
