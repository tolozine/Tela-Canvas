import type { AudioMode, CanvasConnection, CanvasGroup, CanvasNode } from '../types';

export type AdStage = 0 | 1 | 2 | 3 | 4 | 5;
export interface AdReference {
  nodeId: string;
  kind: 'image' | 'video' | 'audio';
  role: string;
}
export interface AdAssetSpec {
  id: string;
  label: string;
  fileName: string;
  rawPath: string;
  usage: string;
  boundary: string;
  allowedShots: string;
  prohibited?: boolean;
}
export interface AdMasterFrame {
  id: string;
  category?: 'cast' | 'product' | 'environment' | 'style';
  title: string;
  prompt: string;
  injectMode?: 'auto' | 'all' | 'off';
  refIds?: string[];
  refs: AdReference[];
  lockedNodeId?: string;
}
export interface AdShot {
  id: string;
  title: string;
  start: number | null;
  duration: number | null;
  visual: string;
  motion: string;
  audio: string;
  dialogue: string;
  original: string;
  imagePrompt: string;
  videoPrompt: string;
  negativePrompt?: string;
  pipelineMode?: string;
  cameraVisible?: boolean;
  lightZones?: string;
  confirmed: boolean;
  refs: AdReference[];
  selectedImageId?: string;
}
export interface AdPlan {
  id: string;
  modifiedAt: number;
  title: string;
  brief: string;
  sellingPoint: string;
  audience: string;
  constraints: string;
  negativePrompt?: string;
  assetSpecs?: AdAssetSpec[];
  masterFrames?: AdMasterFrame[];
  ruleSource?: string;
  duration: number;
  ratio: string;
  refs: AdReference[];
  filmRefs: AdReference[];
  excludedFilmRefs?: string[];
  source?: {name: string; text: string};
  warnings: string[];
  shots: AdShot[];
  shotsConfirmed: boolean;
  imageModel: string;
  filmDirection: string;
  filmResolution: string;
  audioMode: AudioMode;
  renderSteps: number;
}
export interface ImportedBrief {
  title?: string;
  brief?: string;
  sellingPoint?: string;
  audience?: string;
  constraints?: string;
  negativePrompt?: string;
  duration?: number;
  ratio?: string;
  assets?: AdAssetSpec[];
  masterFrames?: AdMasterFrame[];
  ruleSource?: string;
}
export interface ImportedScript {
  source: NonNullable<AdPlan['source']>;
  warnings: string[];
  method: 'table' | 'marked' | 'draft';
  shots: (Omit<AdShot,'confirmed'|'refs'> & { confirmed?: boolean; refs?: AdReference[] })[];
  plan?: ImportedBrief;
  addedNodes?: CanvasNode[];
  checkReport?: { ok: boolean; output: string } | null;
}
export interface RuleLibraryInfo {
  available: boolean;
  scripts: {
    fileName: string;
    episodeId: string;
    title: string;
    duration: number;
    ratio: string;
    shotCount: number;
    hasShotSpec: boolean;
  }[];
  manifestSummary: {
    appVersion?: string;
    phoneModel?: string;
    forbiddenRawCount: number;
    cleanRefCount: number;
    blockedRefCount: number;
  } | null;
}
export interface RuleShotCheck {
  shotId: string;
  title: string;
  pipelineMode: string;
  status: 'PASS' | 'WARNING' | 'BLOCKED';
  errors: string[];
  warnings: string[];
  replacements: { nodeId: string; originalName: string; cleanRelPath: string }[];
}
export interface RulePromptCheckReport {
  ok: boolean;
  summary: { total: number; passed: number; warned: number; blocked: number };
  shots: RuleShotCheck[];
}
export interface ImageReviewReport {
  status: 'PASS' | 'REVISE' | 'BLOCKED';
  summary: string;
  items: { check: string; verdict: string; evidence: string }[];
  minimalFix: string;
  modelName?: string;
  reviewedAt?: number;
}
export type AdRole = 'brief' | 'shot' | 'prompts' | 'image' | 'film' | 'image-result' | 'film-result' | 'master-result';
export interface AdAssistPatch {
  briefFields?: Partial<Pick<AdPlan, 'title' | 'brief' | 'sellingPoint' | 'audience' | 'constraints' | 'negativePrompt' | 'filmDirection'>>;
  shotUpdates?: (Partial<Pick<AdShot, 'title' | 'duration' | 'visual' | 'motion' | 'dialogue' | 'audio' | 'imagePrompt' | 'videoPrompt' | 'negativePrompt'>> & { id: string })[];
  masterUpdates?: { id: string; prompt: string }[];
}
export interface AdAssistResponse {
  reply: string;
  patch: AdAssistPatch | null;
  modelName?: string;
}

export interface AdGraphPatch {
  projectId:string;
  revision:number;
  nodes:CanvasNode[];
  connections:CanvasConnection[];
  groups:CanvasGroup[];
}

export function emptyAd(title: string): AdPlan {
  return {
    id: crypto.randomUUID(), modifiedAt: Date.now(), title: title === '默认创作画布' ? '新建广告' : title,
    brief: '', sellingPoint: '', audience: '', constraints: '', duration: 15, ratio: '16:9',
    refs: [], filmRefs: [], warnings: [], shots: [], shotsConfirmed: false,
    imageModel: 'tela:minimax-h3', filmResolution: '832x480', audioMode: 'generate', renderSteps: 20,
    filmDirection: ''
  };
}

export function emptyShot(index: number): AdShot {
  return {
    id: crypto.randomUUID(), title: '镜头 '+index, start: null, duration: null,
    visual:'', motion:'', audio:'', dialogue:'', original:'',
    imagePrompt:'', videoPrompt:'', confirmed:false, refs:[]
  };
}

export function uniqueRefs(refs: AdReference[]) {
  return [...new Map(refs.map(ref => [ref.nodeId,ref])).values()];
}

export function prettyTime(value: number) {
  const minutes = Math.floor(value / 60);
  const seconds = Number((value % 60).toFixed(3)).toString().padStart(2,'0');
  return String(minutes).padStart(2,'0')+':'+(seconds.includes('.') && seconds.split('.')[0].length===1?'0':'')+seconds;
}

export function shotRanges(shots: AdShot[]) {
  let cursor = 0;
  return shots.map(shot => {
    const start = shot.start ?? cursor;
    const end = start + (shot.duration ?? 0);
    cursor = end;
    return {start,end,shot};
  });
}

export function ensureMasterFrames(ad: AdPlan): AdMasterFrame[] {
  const ratioLabel = ad.ratio === '9:16' ? '9:16 竖屏构图' : ad.ratio === '1:1' ? '1:1 方形构图' : '16:9 横屏构图';
  const existing = new Map((ad.masterFrames || []).map((m) => [m.id, m]));
  const defs: AdMasterFrame[] = [
    {
      id: 'MASTER_CAST',
      category: 'cast',
      title: '角色母版 (MASTER_CAST)',
      injectMode: 'auto',
      prompt: `${ratioLabel}，写实商业广告人物定妆母图。正面与半侧面清晰呈现主角年龄、脸型五官、发型、穿搭配色与标志性手持物，统一锁定全片演员身份。${ad.audience ? '受众与人物调性：' + ad.audience.slice(0, 120) + '。' : ''}`,
      refs: [],
      lockedNodeId: ''
    },
    {
      id: 'MASTER_PRODUCT',
      category: 'product',
      title: '产品母版 (MASTER_PRODUCT)',
      injectMode: 'auto',
      prompt: `${ratioLabel}，写实商业产品标准外观母图。严格锁定核心产品外形、比例、材质与关键硬件细节：${(ad.sellingPoint || ad.title || '核心产品').slice(0, 220)}。无多余文字水印。`,
      refs: [],
      lockedNodeId: ''
    },
    {
      id: 'MASTER_ROOM_TV',
      category: 'environment',
      title: '环境母版 (MASTER_ROOM_TV)',
      injectMode: 'auto',
      prompt: `${ratioLabel}，写实电影固定机位环境全景母图。统一锁定空间建筑结构、墙面材质、家具位置与恒定基础环境灯光，作为全片场景空间底板。`,
      refs: [],
      lockedNodeId: ''
    },
    {
      id: 'MASTER_STYLE',
      category: 'style',
      title: '风格母版 (MASTER_STYLE)',
      injectMode: 'auto',
      prompt: `${ratioLabel}，商业广告电影视觉风格与影调基准帧。锁定全片统一色彩科学、光影对比度、35mm 电影镜头自然景深与写实商业摄影质感，高光克制、暗部保留细节。`,
      refs: [],
      lockedNodeId: ''
    }
  ];
  return defs.map((d) => {
    const prev = existing.get(d.id);
    if (!prev) return d;
    return {
      ...d,
      ...prev,
      category: prev.category || d.category,
      injectMode: prev.injectMode || 'auto',
      refs: Array.isArray(prev.refs) ? prev.refs : []
    };
  });
}
