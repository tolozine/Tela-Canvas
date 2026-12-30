import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  ROOT_DIR,
  createProject,
  deleteHistoryItem,
  deleteProject,
  duplicateProject,
  ensureDataDirs,
  getProject,
  listProjects,
  loadHistory,
  loadSettingsRaw,
  maskSettingsForClient,
  renameProject,
  saveProject,
  saveSettingsPatch
} from './storage.mjs';
import { handleEventsSse } from './sse.mjs';
import { saveUploadedBuffer, serveMediaFile } from './media.mjs';
import { buildModelOptions, getAdFilmModelInfo, testProviderConnection } from './providers.mjs';
import { cancelJobById, enqueueJob, listAllJobs } from './jobs.mjs';
import { getAdGraph, handleAdAssist, handleAdDraft, handleAdRender, importScriptFile, parseScriptText } from './ads.mjs';
import {
  checkAdPromptsAndRefs,
  checkUploadFilesWithManifest,
  importRuleLibraryScript,
  listRuleLibrary,
  replaceNodeWithCleanRuleRef,
  reviewGeneratedImage,
  runVideoQc
} from './rules.mjs';
import {
  discoverAgentModels,
  getAgentConfig,
  handleAgentAssemble,
  handleAgentCancel,
  handleAgentCopy,
  handleAgentDraft,
  handleAgentExecute,
  handleAgentStop,
  handleAgentTurn,
  handleThreadsEdit,
  handleThreadsGet,
  saveAgentConfig
} from './agent.mjs';

const DIST_DIR = path.join(ROOT_DIR, 'dist');
const HOST = process.env.TELA_HOST || '127.0.0.1';
const PORT = Number(process.env.TELA_PORT || process.env.PORT || 5178);

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2'
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readBodyBuffer(req, maxBytes = 200 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('请求体超过大小限制');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, 32 * 1024 * 1024);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

async function serveDist(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  let fullPath = path.resolve(DIST_DIR, '.' + rel);
  if (!fullPath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  try {
    const stat = await fsp.stat(fullPath);
    if (!stat.isFile()) throw new Error('not file');
  } catch {
    fullPath = path.join(DIST_DIR, 'index.html');
    if (!fs.existsSync(fullPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Frontend dist/ not found. Run npm run build first.');
      return;
    }
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': STATIC_MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
}

async function route(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const { pathname, searchParams } = url;
  const method = (req.method || 'GET').toUpperCase();

  // SSE stream
  if (method === 'GET' && pathname === '/api/events') {
    handleEventsSse(req, res);
    return;
  }

  // Media Range serving
  if ((method === 'GET' || method === 'HEAD') && pathname === '/media/file') {
    await serveMediaFile(req, res, searchParams.get('path') || '');
    return;
  }

  // Health
  if (method === 'GET' && pathname === '/api/health') {
    const settings = await loadSettingsRaw();
    const models = buildModelOptions(settings);
    const { label: adFilmLabel } = await getAdFilmModelInfo();
    return sendJson(res, 200, {
      ok: true,
      tela: {
        ready: false,
        missing: ['Mac 环境通过云端 API / ComfyUI 驱动'],
        telaRoot: ROOT_DIR,
        modelsDir: ''
      },
      adFilmLabel,
      models
    });
  }

  // Settings
  if (pathname === '/api/settings') {
    if (method === 'GET') {
      const raw = await loadSettingsRaw();
      return sendJson(res, 200, { settings: maskSettingsForClient(raw), models: buildModelOptions(raw) });
    }
    if (method === 'PUT') {
      const patch = await readJsonBody(req);
      const saved = await saveSettingsPatch(patch);
      return sendJson(res, 200, { settings: maskSettingsForClient(saved), models: buildModelOptions(saved) });
    }
  }

  // Provider test
  if (method === 'POST' && pathname === '/api/providers/test') {
    const body = await readJsonBody(req);
    const result = await testProviderConnection(body.provider, body.config);
    return sendJson(res, 200, result);
  }

  // Projects
  if (pathname === '/api/projects') {
    if (method === 'GET') {
      return sendJson(res, 200, { projects: await listProjects() });
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const project = await createProject(body);
      return sendJson(res, 200, { project });
    }
  }
  const projDupMatch = pathname.match(/^\/api\/projects\/([^/]+)\/duplicate$/);
  if (method === 'POST' && projDupMatch) {
    const project = await duplicateProject(decodeURIComponent(projDupMatch[1]));
    if (!project) return sendJson(res, 404, { error: '项目不存在' });
    return sendJson(res, 200, { project });
  }
  const projMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projMatch) {
    const id = decodeURIComponent(projMatch[1]);
    if (method === 'GET') {
      const project = await getProject(id);
      if (!project) return sendJson(res, 404, { error: '项目不存在' });
      return sendJson(res, 200, { project });
    }
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const project = await saveProject(id, body);
      return sendJson(res, 200, { project });
    }
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const project = await renameProject(id, body.projectTitle);
      if (!project) return sendJson(res, 404, { error: '项目不存在' });
      return sendJson(res, 200, { project });
    }
    if (method === 'DELETE') {
      await deleteProject(id);
      return sendJson(res, 200, { ok: true });
    }
  }

  // History
  if (method === 'GET' && pathname === '/api/history') {
    const limit = Number(searchParams.get('limit') || 160);
    return sendJson(res, 200, { items: await loadHistory(limit) });
  }
  const histDelMatch = pathname.match(/^\/api\/history\/([^/]+)$/);
  if (method === 'DELETE' && histDelMatch) {
    return sendJson(res, 200, await deleteHistoryItem(decodeURIComponent(histDelMatch[1])));
  }

  // Upload
  if (method === 'POST' && pathname === '/api/upload') {
    const rawName = req.headers['x-file-name'] ? decodeURIComponent(String(req.headers['x-file-name'])) : 'upload.bin';
    const buf = await readBodyBuffer(req);
    const saved = await saveUploadedBuffer(buf, rawName);
    return sendJson(res, 200, saved);
  }

  // Jobs
  if (pathname === '/api/jobs') {
    if (method === 'GET') {
      return sendJson(res, 200, { jobs: await listAllJobs() });
    }
    if (method === 'POST') {
      const payload = await readJsonBody(req);
      const job = await enqueueJob(payload);
      return sendJson(res, 200, { job });
    }
  }
  const cancelMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    const job = await cancelJobById(decodeURIComponent(cancelMatch[1]));
    return sendJson(res, 200, { job });
  }

  // Ad Workbench
  if (method === 'GET' && pathname === '/api/rules/library') {
    return sendJson(res, 200, await listRuleLibrary());
  }
  if (method === 'POST' && pathname === '/api/rules/import') {
    const body = await readJsonBody(req);
    return sendJson(
      res,
      200,
      await importRuleLibraryScript({ fileName: body.fileName, projectId: body.projectId, parseScriptTextFn: parseScriptText })
    );
  }
  if (method === 'POST' && pathname === '/api/rules/check-prompts') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await checkAdPromptsAndRefs(body.projectId));
  }
  if (method === 'POST' && pathname === '/api/rules/check-upload') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await checkUploadFilesWithManifest(body.filePaths || [], body.pipelineMode || ''));
  }
  if (method === 'POST' && pathname === '/api/rules/replace-clean') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await replaceNodeWithCleanRuleRef(body.projectId, body.nodeId, body.cleanRelPath));
  }
  if (method === 'POST' && pathname === '/api/rules/review-image') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await reviewGeneratedImage(body));
  }
  if (method === 'POST' && pathname === '/api/rules/video-qc') {
    const body = await readJsonBody(req);
    const project = await getProject(body.projectId);
    const node = project?.data?.nodes?.find((n) => n.id === body.nodeId);
    if (!node?.filePath) return sendJson(res, 404, { error: '未找到视频文件' });
    const qc = await runVideoQc(node.filePath, body);
    if (qc) {
      node.videoQc = qc;
      await saveProject(project.id, project);
    }
    return sendJson(res, 200, { qc });
  }
  if (method === 'POST' && pathname === '/api/ads/import') {
    const rawName = req.headers['x-file-name'] ? decodeURIComponent(String(req.headers['x-file-name'])) : 'script.txt';
    const buf = await readBodyBuffer(req, 15 * 1024 * 1024);
    const result = await importScriptFile(buf, rawName);
    return sendJson(res, 200, result);
  }
  if (method === 'POST' && pathname === '/api/ads/parse') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, parseScriptText(body.text || ''));
  }
  if (method === 'POST' && pathname === '/api/ads/draft') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAdDraft(body));
  }
  if (method === 'POST' && pathname === '/api/ads/assist') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAdAssist(body));
  }
  if (method === 'POST' && pathname === '/api/ads/render') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAdRender(body));
  }
  if (method === 'GET' && pathname === '/api/ads/graph') {
    return sendJson(res, 200, await getAdGraph(searchParams.get('project') || ''));
  }

  // Agent (Canvas Assistant)
  if (pathname === '/api/agent/config') {
    if (method === 'GET') {
      return sendJson(res, 200, await getAgentConfig(searchParams.get('refresh') === '1'));
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, await saveAgentConfig(body));
    }
  }
  if (method === 'POST' && pathname === '/api/agent/discover') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await discoverAgentModels(body));
  }
  if (pathname === '/api/agent/threads') {
    if (method === 'GET') {
      return sendJson(res, 200, await handleThreadsGet(searchParams.get('project') || '', searchParams.get('id') || undefined));
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, await handleThreadsEdit(body));
    }
  }
  if (method === 'POST' && pathname === '/api/agent/turn') {
    const body = await readJsonBody(req);
    await handleAgentTurn(req, res, body);
    return;
  }
  if (method === 'POST' && pathname === '/api/agent/execute') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAgentExecute(body));
  }
  if (method === 'POST' && pathname === '/api/agent/draft') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAgentDraft(body));
  }
  if (method === 'POST' && pathname === '/api/agent/stop') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAgentStop(body));
  }
  if (method === 'POST' && pathname === '/api/agent/copy') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAgentCopy(body));
  }
  if (method === 'POST' && pathname === '/api/agent/cancel') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAgentCancel(body));
  }
  if (method === 'POST' && pathname === '/api/agent/assemble') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await handleAgentAssemble(body));
  }

  // Unknown API path
  if (pathname.startsWith('/api/')) {
    return sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` });
  }

  // Static frontend (dist/)
  await serveDist(req, res, pathname);
}

await ensureDataDirs();

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    console.error('[Tela Mac Backend Error]', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`\n✨ Tela Canvas Mac 本地工作台已启动`);
  console.log(`   访问地址: http://${HOST}:${PORT}/`);
  console.log(`   数据目录: ${path.join(ROOT_DIR, 'data')}\n`);
});
