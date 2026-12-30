import type { AdPlan, AdRole } from './ads/types';

export type NodeType = 'text' | 'load_image' | 'image' | 'video';
export type MediaKind = 'image' | 'video' | 'audio' | 'unknown';
export type VideoMode = 'reference-to-video' | 'first-frame' | 'first-last-frame' | 'extend';
export type AudioMode = 'none' | 'generate' | 'forced';
export type RefMode = 'match' | 'prompt';
export type NodeStatus = 'idle' | 'queued' | 'running' | 'success' | 'error';

export type CloudProtocol =
  | 'openai-compat'
  | 'volcengine-ark'
  | 'kling'
  | 'gemini'
  | 'minimax'
  | 'dashscope'
  | 'fal'
  | 'custom-http';

export interface CloudModelEntry {
  id: string;
  label?: string;
  kind: 'image' | 'video';
  imageMode?: 'images-api' | 'chat-completions';
  videoEndpoint?: string;
  pollEndpoint?: string;
}

export interface CloudProvider {
  id: string;
  name: string;
  protocol: CloudProtocol;
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  secretKey?: string;
  authHeader?: string;
  authPrefix?: string;
  extraHeadersJson?: string;
  customImageEndpoint?: string;
  customVideoEndpoint?: string;
  customPollEndpoint?: string;
  customImageBodyTemplate?: string;
  customVideoBodyTemplate?: string;
  models: CloudModelEntry[];
}

export interface CanvasNode {
  id: string;
  agentRunId?: string;
  agentStep?: string;
  agentOutputRev?: number;
  runningSince?: number;
  adId?: string;
  adRole?: AdRole;
  adShotId?: string;
  type: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  title?: string;
  model?: string;
  displayMode?: 'full' | 'generator';
  resultParentId?: string;
  text?: string;
  mediaKind?: MediaKind;
  filePath?: string;
  fileName?: string;
  mediaUrl?: string;
  mediaWidth?: number;
  mediaHeight?: number;
  mediaDuration?: number;
  prompt?: string;
  negative?: string;
  ratio?: string;
  resolution?: string;
  steps?: number;
  cfg?: number;
  seed?: number;
  refMode?: RefMode;
  videoMode?: VideoMode;
  videoDurationSec?: number;
  frames?: number;
  audioMode?: AudioMode;
  spark?: boolean;
  stepCache?: 'off' | 'liteca';
  referenceOrder?: string[];
  status?: NodeStatus;
  jobId?: string;
  phase?: string;
  percent?: number;
  error?: string;
  elapsedSeconds?: number;
  createdAt?: number;
  usedPrompt?: string;
  videoQc?: {
    ok: boolean;
    width?: number;
    height?: number;
    fps?: number;
    duration?: number;
    video_codec?: string;
    has_audio?: boolean;
    audio_codec?: string | null;
    black_segments?: { start: number; end: number; duration: number }[];
    errors?: string[];
  };
}

export interface CanvasConnection {
  id: string;
  from: string;
  to: string;
  adId?: string;
}

export interface CanvasGroup {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  adId?: string;
}

export interface ProjectData {
  pan: { x: number; y: number };
  zoom: number;
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  groups: CanvasGroup[];
  ad?: AdPlan;
}

export interface ProjectDoc {
  version: number;
  agentRevision?: number;
  adGraphRevision?: number;
  id: string;
  projectTitle: string;
  updatedAt: number;
  exportedAt?: number;
  data: ProjectData;
}

export interface ProjectSummary {
  id: string;
  projectTitle: string;
  updatedAt: number;
  nodeCount: number;
  connectionCount: number;
  coverUrl?: string;
  hasAd?: boolean;
  adTitle?: string;
  adRatio?: string;
  adDuration?: number;
  shotCount?: number;
  selectedShotCount?: number;
  lockedMasterCount?: number;
}

export interface ModelOption {
  id: string;
  provider: 'tela' | 'comfyui' | 'cloud';
  providerId?: string;
  protocol?: CloudProtocol;
  group?: string;
  label: string;
  shortLabel?: string;
  kinds: ('image' | 'video')[];
  enabled: boolean;
}

export interface AppSettings {
  theme: 'light' | 'dark';
  tela: {
    enabled: boolean;
    vramBudget: string;
    defaultSteps: number;
    defaultCfg: number;
    defaultSampler: string;
    defaultShift: string;
    defaultNegative: string;
    autoSparkFrames: number;
  };
  comfyui: {
    enabled: boolean;
    url: string;
    imageWorkflowJson: string;
    videoWorkflowJson: string;
  };
  cloudProviders: CloudProvider[];
}

export interface HealthInfo {
  ok: boolean;
  gpu?: { name: string; totalGb: number; freeGb: number };
  tela?: { ready: boolean; missing: string[]; telaRoot: string; modelsDir: string };
  adFilmLabel?: string;
  models: ModelOption[];
}

export interface HistoryItem {
  id: string;
  fileName: string;
  filePath: string;
  url: string;
  kind: MediaKind;
  sizeBytes: number;
  mtimeMs: number;
  elapsedSeconds: number;
  recipe: {
    prompt: string;
    negative: string;
    model: string;
    seed: string;
    steps: string;
    cfg: string;
    sizeText: string;
    framesCount: number;
    references: string[];
    video: boolean;
  } | null;
}

export interface JobRecord {
  id: string;
  projectId: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: 'image' | 'video';
  model: string;
  lane?: 'local' | 'cloud';
  prompt: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  percent: number;
  step: number;
  totalSteps: number;
  createdAt: number;
  startedAt: number;
  finishedAt: number;
  elapsedSeconds: number;
  error: string;
  logs: string[];
  result: {
    fileName: string;
    filePath: string;
    url: string;
    kind: MediaKind;
    width: number;
    height: number;
    duration: number;
    elapsedSeconds: number;
    seed: number;
  } | null;
}
