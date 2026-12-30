import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.TELA_DATA_DIR
  ? path.resolve(process.env.TELA_DATA_DIR)
  : path.join(ROOT_DIR, 'data');
export const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
export const THREADS_DIR = path.join(DATA_DIR, 'threads');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const OUTPUTS_DIR = path.join(DATA_DIR, 'outputs');

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const AGENT_CONFIG_FILE = path.join(DATA_DIR, 'agent-config.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');

export const MASK_SENTINEL = '••••••••••••';

export async function ensureDataDirs() {
  await Promise.all([
    fs.mkdir(DATA_DIR, { recursive: true }),
    fs.mkdir(PROJECTS_DIR, { recursive: true }),
    fs.mkdir(THREADS_DIR, { recursive: true }),
    fs.mkdir(UPLOADS_DIR, { recursive: true }),
    fs.mkdir(OUTPUTS_DIR, { recursive: true })
  ]);
}

async function readJson(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return typeof fallback === 'function' ? fallback() : structuredClone(fallback);
  }
}

async function writeJsonAtomic(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, filePath);
}

export function defaultSettings() {
  return {
    theme: 'light',
    tela: {
      enabled: false,
      vramBudget: '8gb',
      defaultSteps: 20,
      defaultCfg: 4.5,
      defaultSampler: 'euler',
      defaultShift: '3.0',
      defaultNegative: 'blurry, distorted, low quality, artifacts',
      autoSparkFrames: 49
    },
    comfyui: {
      enabled: false,
      url: 'http://127.0.0.1:8188',
      imageWorkflowJson: '',
      videoWorkflowJson: ''
    },
    cloudProviders: []
  };
}

export async function loadSettingsRaw() {
  const saved = await readJson(SETTINGS_FILE, defaultSettings);
  const base = defaultSettings();
  return {
    theme: saved?.theme === 'dark' ? 'dark' : 'light',
    tela: { ...base.tela, ...(saved?.tela || {}) },
    comfyui: { ...base.comfyui, ...(saved?.comfyui || {}) },
    cloudProviders: Array.isArray(saved?.cloudProviders) ? saved.cloudProviders : []
  };
}

export function maskSettingsForClient(raw) {
  return {
    ...raw,
    cloudProviders: (raw.cloudProviders || []).map((p) => ({
      ...p,
      apiKey: p.apiKey ? MASK_SENTINEL : '',
      secretKey: p.secretKey ? MASK_SENTINEL : ''
    }))
  };
}

export async function saveSettingsPatch(patch) {
  const prev = await loadSettingsRaw();
  const prevMap = new Map((prev.cloudProviders || []).map((p) => [p.id, p]));
  const next = {
    theme: patch.theme !== undefined ? (patch.theme === 'dark' ? 'dark' : 'light') : prev.theme,
    tela: patch.tela ? { ...prev.tela, ...patch.tela } : prev.tela,
    comfyui: patch.comfyui ? { ...prev.comfyui, ...patch.comfyui } : prev.comfyui,
    cloudProviders: Array.isArray(patch.cloudProviders)
      ? patch.cloudProviders.map((p) => {
          const old = prevMap.get(p.id);
          const apiKey = p.apiKey === MASK_SENTINEL ? old?.apiKey || '' : (p.apiKey ?? '');
          const secretKey = p.secretKey === MASK_SENTINEL ? old?.secretKey || '' : (p.secretKey ?? '');
          return { ...p, apiKey, secretKey };
        })
      : prev.cloudProviders
  };
  await writeJsonAtomic(SETTINGS_FILE, next);
  return next;
}

export function defaultAgentConfigRaw() {
  return {
    prefs: {
      model: '',
      effort: 'default',
      imageModel: '',
      videoModel: '',
      autoRun: false,
      instructions: '',
      vision: true,
      canvasContext: true
    },
    profiles: []
  };
}

export async function loadAgentConfigRaw() {
  const saved = await readJson(AGENT_CONFIG_FILE, defaultAgentConfigRaw);
  const base = defaultAgentConfigRaw();
  return {
    prefs: { ...base.prefs, ...(saved?.prefs || {}) },
    profiles: Array.isArray(saved?.profiles) ? saved.profiles : []
  };
}

export async function saveAgentConfigRaw(cfg) {
  await writeJsonAtomic(AGENT_CONFIG_FILE, cfg);
  return cfg;
}

// Projects
function safeId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || crypto.randomUUID();
}

function projectPath(id) {
  return path.join(PROJECTS_DIR, `${safeId(id)}.json`);
}

function pickProjectCover(doc) {
  const nodes = doc?.data?.nodes || [];
  const ad = doc?.data?.ad;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // 1. Prefer selected shot image or locked master image
  if (ad?.shots) {
    for (const s of ad.shots) {
      const n = s.selectedImageId ? byId.get(s.selectedImageId) : null;
      if (n?.mediaUrl && n.mediaKind === 'image') return n.mediaUrl;
    }
  }
  if (ad?.masterFrames) {
    for (const m of ad.masterFrames) {
      const n = m.lockedNodeId ? byId.get(m.lockedNodeId) : null;
      if (n?.mediaUrl && n.mediaKind === 'image') return n.mediaUrl;
    }
  }
  // 2. Latest generated image result or uploaded image
  const imgNode = [...nodes]
    .reverse()
    .find((n) => n.mediaUrl && (n.mediaKind === 'image' || (n.type === 'image' && n.status === 'success')));
  return imgNode?.mediaUrl || '';
}

export async function listProjects() {
  await ensureDataDirs();
  const files = await fs.readdir(PROJECTS_DIR).catch(() => []);
  const summaries = [];
  for (const f of files) {
    if (!f.endsWith('.json') || f.startsWith('._')) continue;
    const doc = await readJson(path.join(PROJECTS_DIR, f), null);
    if (!doc?.id) continue;
    const ad = doc.data?.ad;
    const nodeIds = new Set((doc.data?.nodes || []).map((n) => n.id));
    summaries.push({
      id: doc.id,
      projectTitle: doc.projectTitle || '未命名画布',
      updatedAt: doc.updatedAt || Date.now(),
      nodeCount: doc.data?.nodes?.length || 0,
      connectionCount: doc.data?.connections?.length || 0,
      coverUrl: pickProjectCover(doc),
      hasAd: Boolean(ad && (ad.shots?.length || ad.brief || ad.title)),
      adTitle: ad?.title || '',
      adRatio: ad?.ratio || '',
      adDuration: ad?.duration || 0,
      shotCount: ad?.shots?.length || 0,
      selectedShotCount: (ad?.shots || []).filter((s) => s.selectedImageId && nodeIds.has(s.selectedImageId)).length,
      lockedMasterCount: (ad?.masterFrames || []).filter((m) => m.lockedNodeId && nodeIds.has(m.lockedNodeId)).length
    });
  }
  summaries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (summaries.length === 0) {
    const first = await createProject({
      projectTitle: '默认创作画布',
      data: { pan: { x: 80, y: 60 }, zoom: 1, nodes: [], connections: [], groups: [] }
    });
    return [
      {
        id: first.id,
        projectTitle: first.projectTitle,
        updatedAt: first.updatedAt,
        nodeCount: first.data.nodes.length,
        connectionCount: first.data.connections.length,
        coverUrl: '',
        hasAd: false,
        adTitle: '',
        adRatio: '',
        adDuration: 0,
        shotCount: 0,
        selectedShotCount: 0,
        lockedMasterCount: 0
      }
    ];
  }
  return summaries;
}

export async function renameProject(id, title) {
  const existing = await getProject(id);
  if (!existing) return null;
  existing.projectTitle = String(title || '').trim().slice(0, 120) || existing.projectTitle;
  existing.updatedAt = Date.now();
  await writeJsonAtomic(projectPath(existing.id), existing);
  return existing;
}

export async function duplicateProject(id) {
  const existing = await getProject(id);
  if (!existing) return null;
  const copy = structuredClone(existing);
  delete copy.id;
  copy.projectTitle = `${existing.projectTitle || '未命名画布'} · 副本`;
  if (copy.data?.ad) {
    copy.data.ad.id = crypto.randomUUID();
    copy.data.ad.modifiedAt = Date.now();
  }
  return createProject(copy);
}

export async function getProject(id) {
  const doc = await readJson(projectPath(id), null);
  if (!doc) return null;
  return doc;
}

export async function createProject(input = {}) {
  const id = input.id && !(await getProject(input.id)) ? safeId(input.id) : `proj-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const doc = {
    version: input.version || 2,
    agentRevision: input.agentRevision || 0,
    adGraphRevision: input.adGraphRevision || 0,
    id,
    projectTitle: input.projectTitle || '新建画布',
    updatedAt: Date.now(),
    data: {
      pan: input.data?.pan || { x: 80, y: 60 },
      zoom: input.data?.zoom || 1,
      nodes: Array.isArray(input.data?.nodes) ? input.data.nodes : [],
      connections: Array.isArray(input.data?.connections) ? input.data.connections : [],
      groups: Array.isArray(input.data?.groups) ? input.data.groups : [],
      ...(input.data?.ad ? { ad: input.data.ad } : {})
    }
  };
  await writeJsonAtomic(projectPath(id), doc);
  return doc;
}

export async function saveProject(id, incoming) {
  const existing = await getProject(id);
  const doc = {
    ...(existing || {}),
    ...incoming,
    id: existing?.id || safeId(id),
    version: incoming.version || existing?.version || 2,
    agentRevision: Math.max(existing?.agentRevision || 0, incoming.agentRevision || 0),
    adGraphRevision: Math.max(existing?.adGraphRevision || 0, incoming.adGraphRevision || 0),
    updatedAt: Date.now(),
    data: {
      pan: incoming.data?.pan || existing?.data?.pan || { x: 80, y: 60 },
      zoom: incoming.data?.zoom ?? existing?.data?.zoom ?? 1,
      nodes: Array.isArray(incoming.data?.nodes) ? incoming.data.nodes : (existing?.data?.nodes || []),
      connections: Array.isArray(incoming.data?.connections) ? incoming.data.connections : (existing?.data?.connections || []),
      groups: Array.isArray(incoming.data?.groups) ? incoming.data.groups : (existing?.data?.groups || []),
      ...(incoming.data?.ad !== undefined ? { ad: incoming.data.ad } : existing?.data?.ad ? { ad: existing.data.ad } : {})
    }
  };
  await writeJsonAtomic(projectPath(doc.id), doc);
  return doc;
}

export async function deleteProject(id) {
  await fs.rm(projectPath(id), { force: true });
  await fs.rm(path.join(THREADS_DIR, safeId(id)), { recursive: true, force: true });
}

// Threads
function threadDir(projectId) {
  return path.join(THREADS_DIR, safeId(projectId));
}

function threadPath(projectId, threadId) {
  return path.join(threadDir(projectId), `${safeId(threadId)}.json`);
}

export async function listThreads(projectId) {
  const dir = threadDir(projectId);
  const files = await fs.readdir(dir).catch(() => []);
  const threads = [];
  for (const f of files) {
    if (!f.endsWith('.json') || f.startsWith('._')) continue;
    const t = await readJson(path.join(dir, f), null);
    if (t?.id) threads.push(t);
  }
  threads.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return threads;
}

export async function getThread(projectId, threadId) {
  return readJson(threadPath(projectId, threadId), null);
}

export async function saveThread(thread) {
  thread.updatedAt = Date.now();
  await writeJsonAtomic(threadPath(thread.projectId, thread.id), thread);
  return thread;
}

export async function deleteThread(projectId, threadId) {
  await fs.rm(threadPath(projectId, threadId), { force: true });
}

// History
export async function loadHistory(limit = 160) {
  const items = await readJson(HISTORY_FILE, []);
  return Array.isArray(items) ? items.slice(0, limit) : [];
}

export async function appendHistory(item) {
  const items = await readJson(HISTORY_FILE, []);
  const next = [item, ...(Array.isArray(items) ? items.filter((x) => x.id !== item.id) : [])].slice(0, 400);
  await writeJsonAtomic(HISTORY_FILE, next);
  return item;
}

export async function deleteHistoryItem(id) {
  const items = await readJson(HISTORY_FILE, []);
  const list = Array.isArray(items) ? items : [];
  const next = list.filter((x) => x.id !== id);
  await writeJsonAtomic(HISTORY_FILE, next);
  return { ok: true };
}

// Jobs
let jobsCache = null;

export async function loadJobs() {
  if (jobsCache) return jobsCache;
  const loaded = await readJson(JOBS_FILE, []);
  jobsCache = (Array.isArray(loaded) ? loaded : []).map((j) =>
    j.status === 'running' || j.status === 'queued'
      ? { ...j, status: 'failed', phase: '服务已重启', error: '本地服务重启，未完成的任务已中断' }
      : j
  );
  return jobsCache;
}

export async function persistJobs() {
  if (!jobsCache) return;
  await writeJsonAtomic(JOBS_FILE, jobsCache.slice(0, 120));
}

export async function upsertJob(job) {
  const jobs = await loadJobs();
  const idx = jobs.findIndex((j) => j.id === job.id);
  if (idx >= 0) jobs[idx] = job;
  else jobs.unshift(job);
  if (jobs.length > 120) jobs.length = 120;
  await persistJobs();
  return job;
}
