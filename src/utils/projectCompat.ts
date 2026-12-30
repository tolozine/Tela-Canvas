import type { CanvasConnection, CanvasGroup, CanvasNode, ProjectDoc } from '../types';
import type { AdPlan, AdRole } from '../ads/types';

const adRoles:AdRole[]=['brief','shot','prompts','image','film','image-result','film-result'];

function importedAd(value:unknown):AdPlan|undefined {
  if(!value||typeof value!=='object')return;
  const ad=value as AdPlan;
  if(typeof ad.id!=='string'||typeof ad.title!=='string'||typeof ad.modifiedAt!=='number'||
      !Array.isArray(ad.refs)||!Array.isArray(ad.filmRefs)||!Array.isArray(ad.shots)||!Array.isArray(ad.warnings)||
      ad.shots.length>32||ad.shots.some(shot=>!shot||!Array.isArray(shot.refs)||typeof shot.visual!=='string'||
        typeof shot.imagePrompt!=='string'||typeof shot.videoPrompt!=='string'))return;
  return ad;
}

export function normalizeImportedProject(raw: unknown): ProjectDoc {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const data = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>;
  const rawNodes = Array.isArray(data.nodes) ? data.nodes : [];
  const rawConns = Array.isArray(data.connections) ? data.connections : [];
  const rawGroups = Array.isArray(data.groups) ? data.groups : [];
  const ad=importedAd(data.ad);

  const nodes: CanvasNode[] = rawNodes.map((item, idx) => {
    const n = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawType = String(n.type || 'image');
    const type: CanvasNode['type'] =
      rawType === 'text' || rawType === 'load_image' || rawType === 'video' ? rawType : 'image';
    const isViewer = n.model === 'Viewer' || n.displayMode === 'full';

    const imagesArr = Array.isArray(n.images) ? n.images.filter((x): x is string => typeof x === 'string') : [];
    const videosArr = Array.isArray(n.videos) ? n.videos.filter((x): x is string => typeof x === 'string') : [];
    const mediaUrl =
      (typeof n.mediaUrl === 'string' && n.mediaUrl) ||
      (typeof n.videoUrl === 'string' && n.videoUrl) ||
      (typeof n.audioUrl === 'string' && n.audioUrl) ||
      (typeof n.loadResourceUrl === 'string' && n.loadResourceUrl) ||
      videosArr[0] ||
      imagesArr[0] ||
      '';

    let mediaKind: CanvasNode['mediaKind'] = 'image';
    if (n.mediaKind === 'video' || n.mediaKind === 'audio' || n.mediaKind === 'image') {
      mediaKind = n.mediaKind;
    } else if (n.loadResourceType === 'video' || type === 'video' || videosArr.length > 0) {
      mediaKind = 'video';
    } else if (n.loadResourceType === 'audio' || (typeof n.audioUrl === 'string' && n.audioUrl)) {
      mediaKind = 'audio';
    }

    const width = Number(n.width) || (isViewer ? 320 : type === 'text' ? 360 : 350);
    const height = Number(n.height) || (isViewer ? 320 : type === 'text' ? 240 : type === 'video' ? 420 : 360);

    const resMeta = (n.loadResourceMeta && typeof n.loadResourceMeta === 'object'
      ? n.loadResourceMeta
      : null) as { width?: number; height?: number } | null;

    const durSec = Number(n.videoDurationSec) || 5;
    const frames =
      Number(n.frames) ||
      (durSec >= 15 ? 362 : durSec >= 10 ? 243 : durSec >= 5 ? 124 : durSec >= 3 ? 73 : 22);

    return {
      id: String(n.id || `node-${Date.now()}-${idx}`),
      ...(ad&&n.adId===ad.id&&adRoles.includes(n.adRole as AdRole)?{
        adId:ad.id,adRole:n.adRole as AdRole,adShotId:typeof n.adShotId==='string'?n.adShotId:undefined
      }:{}),
      type,
      x: Number(n.x) || 0,
      y: Number(n.y) || 0,
      width: Math.min(900, Math.max(220, width)),
      height: Math.min(1200, Math.max(160, height)),
      title: typeof n.title === 'string' ? n.title : undefined,
      model: isViewer
        ? 'Viewer'
        : type === 'text'
          ? 'Plain Text'
          : type === 'load_image'
            ? 'Load Image'
            : typeof n.model === 'string' && (n.model.startsWith('tela:') || n.model.startsWith('comfyui:') || n.model.startsWith('cloud:') || n.model.startsWith('api:'))
              ? n.model
              : 'tela:minimax-h3',
      displayMode: isViewer ? 'full' : 'generator',
      resultParentId: typeof n.resultParentId === 'string' ? n.resultParentId : undefined,
      text: typeof n.text === 'string' ? n.text : '',
      prompt: typeof n.prompt === 'string' ? n.prompt : '',
      negative: typeof n.negative === 'string' ? n.negative : 'blurry, distorted, low quality, artifacts',
      ratio: typeof n.ratio === 'string' ? n.ratio : type === 'video' ? '16:9' : '1:1',
      resolution:
        typeof n.resolution === 'string' && /^\d+x\d+$/i.test(n.resolution)
          ? n.resolution
          : type === 'video'
            ? n.ratio === '9:16'
              ? '480x832'
              : '832x480'
            : n.ratio === '9:16'
              ? '736x1280'
              : '768x768',
      steps: Number(n.steps) || 25,
      cfg: Number(n.cfg) || 4.5,
      seed: typeof n.seed === 'number' ? n.seed : -1,
      refMode: n.refMode === 'prompt' ? 'prompt' : 'match',
      videoMode:
        n.videoMode === 'first-frame' || n.videoMode === 'first-last-frame' || n.videoMode === 'extend'
          ? n.videoMode
          : 'reference-to-video',
      videoDurationSec: durSec,
      frames,
      audioMode: n.audioMode === 'generate' || n.audioMode === 'forced' ? n.audioMode : 'none',
      spark: typeof n.spark === 'boolean' ? n.spark : frames > 73,
      stepCache: n.stepCache === 'liteca' ? 'liteca' : frames > 73 ? 'liteca' : 'off',
      referenceOrder: Array.isArray(n.referenceOrder)
        ? n.referenceOrder.filter((x): x is string => typeof x === 'string')
        : [],
      mediaKind,
      filePath: typeof n.filePath === 'string' ? n.filePath : '',
      fileName: typeof n.fileName === 'string' ? n.fileName : '',
      mediaUrl,
      mediaWidth: Number(n.mediaWidth || resMeta?.width || 0),
      mediaHeight: Number(n.mediaHeight || resMeta?.height || 0),
      mediaDuration: Number(n.mediaDuration || 0),
      elapsedSeconds: Number(n.elapsedSeconds || 0),
      status: isViewer && mediaUrl ? 'success' : 'idle'
    };
  });

  const connections: CanvasConnection[] = rawConns
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c, idx) => ({
      id: String(c.id || `c-${Date.now()}-${idx}`),
      from: String(c.from || ''),
      to: String(c.to || ''),
      ...(ad&&c.adId===ad.id?{adId:ad.id}:{})
    }))
    .filter((c) => c.from && c.to);

  const groups: CanvasGroup[] = rawGroups
    .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === 'object'))
    .map((g, idx) => ({
      id: String(g.id || `g-${Date.now()}-${idx}`),
      title: String(g.title || '分组'),
      x: Number(g.x) || 0,
      y: Number(g.y) || 0,
      width: Number(g.width) || 600,
      height: Number(g.height) || 400,
      color: typeof g.color === 'string' ? g.color : '#64748b',
      ...(ad&&g.adId===ad.id?{adId:ad.id}:{})
    }));

  const pan = (data.pan && typeof data.pan === 'object' ? data.pan : { x: 80, y: 60 }) as { x?: number; y?: number };

  return {
    version: 1,
    id: `proj-${Date.now()}`,
    projectTitle: String(obj.projectTitle || '导入的画布项目'),
    updatedAt: Date.now(),
    data: {
      pan: { x: Number(pan.x) || 80, y: Number(pan.y) || 60 },
      zoom: typeof data.zoom === 'number' && data.zoom > 0.05 && data.zoom < 5 ? data.zoom : 0.8,
      nodes,
      connections,
      groups,
      ...(ad?{ad}:{})
    }
  };
}
