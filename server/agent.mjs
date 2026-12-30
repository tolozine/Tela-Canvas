import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  OUTPUTS_DIR,
  deleteThread,
  getProject,
  getThread,
  listThreads,
  loadAgentConfigRaw,
  loadSettingsRaw,
  saveAgentConfigRaw,
  saveProject,
  saveThread
} from './storage.mjs';
import { broadcastEvent } from './sse.mjs';
import { buildModelOptions } from './providers.mjs';
import { callLlm, discoverLocalModels, discoverProfileModels } from './llm.mjs';
import { cancelJobById, enqueueJob } from './jobs.mjs';
import { fileToDataUrl, mediaUrlForPath, probeMedia, resolveSafeMediaPath, toPortableMediaPath } from './media.mjs';
import { getRulesSystemContext } from './rules.mjs';

const execFileAsync = promisify(execFile);
const turnControllers = new Map();
const runStopFlags = new Map();

let cachedLocalModels = [];
let lastLocalProbe = 0;

export async function getAgentConfig(refresh = false) {
  const raw = await loadAgentConfigRaw();
  const settings = await loadSettingsRaw();
  const genModels = buildModelOptions(settings);

  if (refresh || Date.now() - lastLocalProbe > 30000) {
    cachedLocalModels = await discoverLocalModels();
    lastLocalProbe = Date.now();
  }

  const sources = (settings.cloudProviders || [])
    .filter((p) => p.enabled && ['openai-compat', 'volcengine-ark', 'gemini'].includes(p.protocol))
    .map((p) => ({
      id: p.id,
      type: p.protocol === 'gemini' ? 'gemini' : 'chat',
      name: p.name,
      baseUrl: p.baseUrl
    }));

  const models = [...cachedLocalModels];
  const publicProfiles = (raw.profiles || []).map((p) => {
    const src = p.sourceId ? sources.find((s) => s.id === p.sourceId) : null;
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(src?.baseUrl || p.baseUrl || '');
    for (const m of p.models || []) {
      if (!m.id) continue;
      models.push({
        id: `api:${p.id}:${m.id}`,
        key: m.id,
        name: m.name || m.id,
        group: p.name || src?.name || '云端对话服务',
        local: isLocal,
        type: p.type || 'chat',
        vision: Boolean(m.vision)
      });
    }
    return {
      id: p.id,
      type: p.type,
      name: p.name,
      baseUrl: src?.baseUrl || p.baseUrl,
      ...(p.sourceId ? { sourceId: p.sourceId } : {}),
      hasKey: Boolean(p.apiKey || src),
      models: p.models || []
    };
  });

  const prefs = { ...raw.prefs };
  if (!prefs.model && models[0]) prefs.model = models[0].id;
  if (!prefs.imageModel) prefs.imageModel = genModels.find((m) => m.kinds.includes('image'))?.id || 'tela:minimax-h3';
  if (!prefs.videoModel) prefs.videoModel = genModels.find((m) => m.kinds.includes('video'))?.id || 'tela:minimax-h3';

  return { prefs, models, profiles: publicProfiles, sources };
}

export async function saveAgentConfig(patch) {
  const raw = await loadAgentConfigRaw();
  const prevMap = new Map((raw.profiles || []).map((p) => [p.id, p]));
  const next = {
    prefs: patch.prefs ? { ...raw.prefs, ...patch.prefs } : raw.prefs,
    profiles: Array.isArray(patch.profiles)
      ? patch.profiles.map((p) => {
          const old = prevMap.get(p.id);
          const apiKey = p.clearKey ? '' : (p.apiKey || old?.apiKey || '');
          return {
            id: p.id,
            type: p.type,
            name: p.name,
            baseUrl: p.baseUrl,
            ...(p.sourceId ? { sourceId: p.sourceId } : {}),
            apiKey,
            models: Array.isArray(p.models) ? p.models : []
          };
        })
      : raw.profiles
  };
  await saveAgentConfigRaw(next);
  return getAgentConfig(false);
}

export async function discoverAgentModels(profile) {
  const models = await discoverProfileModels(profile);
  return { models };
}

function summarizeThreads(list) {
  return list.map((t) => ({
    id: t.id,
    title: t.title || '新对话',
    updatedAt: t.updatedAt || Date.now(),
    count: t.messages?.length || 0,
    busy: Boolean(t.messages?.some((m) => m.pending || ['running', 'stopping', 'assembling'].includes(m.run?.status)))
  }));
}

export async function handleThreadsGet(projectId, threadId) {
  const list = await listThreads(projectId);
  const thread = threadId ? list.find((t) => t.id === threadId) || null : (list[0] || null);
  return { thread, threads: summarizeThreads(list) };
}

export async function handleThreadsEdit(body) {
  const { projectId, threadId, action, title } = body;
  if (action === 'delete') {
    await deleteThread(projectId, threadId);
  } else if (action === 'rename') {
    const t = await getThread(projectId, threadId);
    if (t) {
      t.title = String(title || '').trim().slice(0, 80) || t.title;
      await saveThread(t);
    }
  }
  const list = await listThreads(projectId);
  return { thread: list[0] || null, threads: summarizeThreads(list) };
}

function nodeRefKind(node) {
  if (node.type === 'text') return 'text';
  if (node.mediaKind === 'audio') return 'audio';
  if (node.mediaKind === 'video' || (node.type === 'video' && node.mediaUrl)) return 'video';
  if (node.mediaKind === 'image' || node.mediaUrl) return 'image';
  return null;
}

function buildRefsFromIds(project, refIds = []) {
  const refs = [];
  const counts = { image: 0, video: 0, audio: 0, text: 0 };
  const labels = { image: '图', video: '视频', audio: '音频', text: '文本' };
  for (const id of refIds) {
    const node = project.data.nodes.find((n) => n.id === id);
    if (!node) continue;
    const kind = nodeRefKind(node);
    if (!kind) continue;
    counts[kind]++;
    refs.push({
      id: node.id,
      key: `R${refs.length + 1}`,
      kind,
      label: `@${labels[kind]}${counts[kind]}`,
      title: node.title || node.fileName || labels[kind],
      width: node.mediaWidth,
      height: node.mediaHeight
    });
  }
  return refs;
}

function parsePlanSteps(text, prefs) {
  const match = text.match(/```(?:tela-plan|json)\s*([\s\S]*?)```/i);
  if (!match) return { cleanText: text, steps: undefined };
  try {
    const parsed = JSON.parse(match[1].trim());
    const rawSteps = Array.isArray(parsed) ? parsed : parsed.steps;
    if (!Array.isArray(rawSteps) || rawSteps.length === 0) return { cleanText: text, steps: undefined };
    const steps = rawSteps.slice(0, 16).map((s, idx) => {
      const kind = ['text', 'image', 'video'].includes(s.kind) ? s.kind : 'image';
      const isVideo = kind === 'video';
      return {
        key: s.key || `S${idx + 1}`,
        kind,
        title: String(s.title || `步骤 ${idx + 1}`).slice(0, 60),
        prompt: String(s.prompt || ''),
        inputs: Array.isArray(s.inputs) ? s.inputs.map(String) : [],
        ratio: s.ratio || (isVideo ? '16:9' : '1:1'),
        resolution: s.resolution || (isVideo ? '832x480' : '1024x1024'),
        seconds: Number(s.seconds) || 5,
        videoMode: s.videoMode || 'reference-to-video',
        audioMode: s.audioMode || 'none',
        model: kind === 'text' ? 'Plain Text' : (s.model || (isVideo ? prefs.videoModel : prefs.imageModel) || 'tela:minimax-h3')
      };
    });
    const cleanText = text.replace(match[0], '').trim() || '已为你整理好创作方案，可直接调整步骤或在画布执行。';
    return { cleanText, steps };
  } catch {
    return { cleanText: text, steps: undefined };
  }
}

export async function handleAgentTurn(req, res, body) {
  const { projectId, threadId, message, refIds = [], mode = 'auto', model, vision, canvasContext } = body;
  const project = await getProject(projectId);
  if (!project) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '项目不存在' }));
    return;
  }

  const cfg = await getAgentConfig(false);
  const refs = buildRefsFromIds(project, refIds);
  let thread = threadId ? await getThread(projectId, threadId) : null;
  if (!thread) {
    thread = {
      id: `thr-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      projectId,
      title: String(message || '新对话').trim().slice(0, 28) || '新对话',
      updatedAt: Date.now(),
      messages: []
    };
  }

  const userMsg = {
    id: `msg-${crypto.randomUUID()}`,
    createdAt: Date.now(),
    role: 'user',
    text: String(message || ''),
    mode,
    refs
  };
  const assistantMsg = {
    id: `msg-${crypto.randomUUID()}`,
    createdAt: Date.now() + 1,
    role: 'assistant',
    text: '',
    mode,
    refs,
    pending: true
  };
  thread.messages.push(userMsg, assistantMsg);
  await saveThread(thread);

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive'
  });
  const sendLine = (obj) => {
    try {
      res.write(`${JSON.stringify(obj)}\n`);
    } catch {
      // client closed
    }
  };

  sendLine({ type: 'start', thread });
  const pingTimer = setInterval(() => sendLine({ type: 'ping' }), 15000);

  const ctrl = new AbortController();
  const key = `${projectId}:${thread.id}`;
  turnControllers.set(key, ctrl);
  req.on('close', () => ctrl.abort());

  try {
    sendLine({ type: 'phase', text: '正在整理上下文…' });

    const wantsPlan = ['plan', 'image', 'video'].includes(mode) || (mode === 'auto' && /生成|画一|做一|视频|分镜|海报|主视觉|首帧|扩图|修图/.test(message));
    const rulesCtx = await getRulesSystemContext();
    const systemParts = [
      '你是 Tela Canvas 无限画布创作助手，用简洁清晰的中文回复。',
      rulesCtx,
      cfg.prefs.instructions ? `用户长期创作偏好：${cfg.prefs.instructions}` : '',
      wantsPlan
        ? [
            '如果用户要求生成图片、生成视频、或规划多步创作流程，请在回答末尾附上一个 ```tela-plan JSON代码块，格式为：',
            '{"steps":[{"key":"S1","kind":"image|video|text","title":"步骤标题","prompt":"详细的英文或中文画面/动作提示词","inputs":["R1"],"ratio":"16:9|9:16|1:1","resolution":"1024x1024|1344x768|832x480","seconds":5,"videoMode":"reference-to-video|first-frame|first-last-frame|extend","audioMode":"none|generate"}]}',
            '其中 inputs 可引用用户附带的 R1/R2... 或前面步骤的 S1/S2...。纯聊天问答时不要输出代码块。'
          ].join('\n')
        : ''
    ].filter(Boolean);

    const historyMessages = thread.messages
      .slice(-10, -2)
      .filter((m) => m.text)
      .map((m) => ({ role: m.role, text: m.text }));

    const contextLines = [];
    if (refs.length) {
      contextLines.push(
        '用户引用的画布节点：\n' +
          refs
            .map((r) => {
              const n = project.data.nodes.find((x) => x.id === r.id);
              return `- ${r.key} (${r.label}, ${r.kind}): ${r.title}${n?.text ? ` | 内容: ${n.text.slice(0, 300)}` : ''}`;
            })
            .join('\n')
      );
    }
    if (canvasContext && project.data.nodes.length) {
      const summary = project.data.nodes
        .slice(0, 15)
        .map((n) => `[${n.type}] ${n.title || n.fileName || n.id}`)
        .join(', ');
      contextLines.push(`当前画布概况（${project.data.nodes.length} 个节点）：${summary}`);
    }

    const images = [];
    if (vision) {
      for (const r of refs.filter((x) => x.kind === 'image').slice(0, 4)) {
        const n = project.data.nodes.find((x) => x.id === r.id);
        if (n?.filePath) {
          try {
            images.push(await fileToDataUrl(n.filePath));
          } catch {
            // skip
          }
        }
      }
      assistantMsg.previewCount = images.length;
    }

    const userFullText = [contextLines.join('\n\n'), String(message || '')].filter(Boolean).join('\n\n');
    sendLine({ type: 'phase', text: '正在思考回答…' });

    const { text: rawReply, modelName } = await callLlm({
      modelId: model || cfg.prefs.model,
      messages: [
        { role: 'system', text: systemParts.join('\n\n') },
        ...historyMessages,
        { role: 'user', text: userFullText, images }
      ],
      onDelta: (accumulated) => sendLine({ type: 'text', text: accumulated }),
      signal: ctrl.signal
    });

    const { cleanText, steps } = parsePlanSteps(rawReply, cfg.prefs);
    assistantMsg.text = cleanText;
    assistantMsg.modelName = modelName;
    assistantMsg.model = model || cfg.prefs.model;
    assistantMsg.pending = false;
    if (steps?.length) assistantMsg.steps = steps;
    await saveThread(thread);
    broadcastEvent('agent-thread', { projectId, threadId: thread.id, updatedAt: thread.updatedAt });
    sendLine({ type: 'done', thread, patch: null });
  } catch (e) {
    assistantMsg.pending = false;
    assistantMsg.error = e instanceof Error ? e.message : String(e);
    await saveThread(thread);
    broadcastEvent('agent-thread', { projectId, threadId: thread.id, updatedAt: thread.updatedAt });
    sendLine({ type: 'done', thread, patch: null });
  } finally {
    clearInterval(pingTimer);
    turnControllers.delete(key);
    res.end();
  }
}

export async function handleAgentCancel(body) {
  const key = `${body.projectId}:${body.threadId}`;
  const ctrl = turnControllers.get(key);
  if (ctrl) ctrl.abort();
  return { ok: true };
}

export async function handleAgentDraft(body) {
  const { projectId, threadId, messageId, steps, refIds } = body;
  const project = await getProject(projectId);
  const thread = await getThread(projectId, threadId);
  if (!thread || !project) throw new Error('对话或项目不存在');
  const msg = thread.messages.find((m) => m.id === messageId);
  if (!msg) throw new Error('消息不存在');
  msg.steps = steps;
  if (Array.isArray(refIds)) msg.refs = buildRefsFromIds(project, refIds);
  msg.editedAt = Date.now();
  await saveThread(thread);
  return { thread };
}

export async function handleAgentCopy(body) {
  const { projectId, threadId, messageId } = body;
  const thread = await getThread(projectId, threadId);
  if (!thread) throw new Error('对话不存在');
  const orig = thread.messages.find((m) => m.id === messageId);
  if (!orig) throw new Error('原方案不存在');
  const clone = {
    id: `msg-${crypto.randomUUID()}`,
    createdAt: Date.now(),
    role: 'assistant',
    text: '已复制上一版方案，你可以修改提示词或素材后重新执行。',
    mode: orig.mode,
    refs: structuredClone(orig.refs || []),
    steps: structuredClone(orig.steps || []),
    modelName: orig.modelName
  };
  thread.messages.push(clone);
  await saveThread(thread);
  return { thread };
}

export async function handleAgentStop(body) {
  const { projectId, threadId, runId } = body;
  runStopFlags.set(runId, true);
  const thread = await getThread(projectId, threadId);
  if (!thread) throw new Error('对话不存在');
  const msg = thread.messages.find((m) => m.run?.id === runId);
  if (msg?.run) {
    msg.run.status = 'stopping';
    for (const s of msg.run.steps) {
      if (s.jobId && s.status === 'running') {
        await cancelJobById(s.jobId).catch(() => {});
      }
      if (s.status === 'waiting' || s.status === 'ready') s.status = 'cancelled';
    }
    msg.run.status = 'cancelled';
    msg.run.finishedAt = Date.now();
    await saveThread(thread);
    broadcastEvent('agent-thread', { projectId, threadId, updatedAt: thread.updatedAt });
  }
  return { thread };
}

export async function handleAgentExecute(body) {
  const { projectId, threadId, messageId, action, steps = [], refIds = [], center = { x: 200, y: 200 } } = body;
  const project = await getProject(projectId);
  const thread = await getThread(projectId, threadId);
  if (!project || !thread) throw new Error('项目或对话不存在');
  const msg = thread.messages.find((m) => m.id === messageId);
  if (!msg) throw new Error('消息不存在');

  const agentRevision = (project.agentRevision || 0) + 1;
  const newNodes = [];
  const newConns = [];

  if (action !== 'resume' || !msg.run) {
    const runId = `run-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const refs = buildRefsFromIds(project, refIds);
    msg.refs = refs;
    msg.steps = steps;
    const keyToOutputNodeId = new Map();
    refs.forEach((r) => keyToOutputNodeId.set(r.key, r.id));

    const runningSteps = [];
    const startX = Math.round(center.x - 180);
    const startY = Math.round(center.y - 160);

    steps.forEach((step, idx) => {
      const x = startX + idx * 430;
      const y = startY;
      const genId = `ag-${step.kind}-${Date.now().toString(36)}-${idx}-${crypto.randomBytes(2).toString('hex')}`;
      if (step.kind === 'text') {
        const textNode = {
          id: genId,
          agentRunId: runId,
          agentStep: step.key,
          agentBirth: agentRevision,
          type: 'text',
          x,
          y,
          width: 340,
          height: 220,
          title: step.title,
          model: 'Plain Text',
          text: step.prompt
        };
        newNodes.push(textNode);
        keyToOutputNodeId.set(step.key, genId);
        runningSteps.push({
          key: step.key,
          kind: 'text',
          title: step.title,
          genId,
          outputId: genId,
          model: 'Plain Text',
          status: 'completed'
        });
      } else {
        const outputId = `ag-out-${Date.now().toString(36)}-${idx}-${crypto.randomBytes(2).toString('hex')}`;
        const genNode = {
          id: genId,
          agentRunId: runId,
          agentStep: step.key,
          agentBirth: agentRevision,
          type: step.kind,
          displayMode: 'generator',
          x,
          y,
          width: 350,
          height: step.kind === 'video' ? 400 : 340,
          title: step.title,
          model: step.model || 'tela:minimax-h3',
          prompt: step.prompt,
          ratio: step.ratio || (step.kind === 'video' ? '16:9' : '1:1'),
          resolution: step.resolution || (step.kind === 'video' ? '832x480' : '1024x1024'),
          videoMode: step.videoMode || 'reference-to-video',
          videoDurationSec: step.seconds || 5,
          audioMode: step.audioMode || 'none',
          status: 'idle'
        };
        const outNode = {
          id: outputId,
          agentRunId: runId,
          agentStep: step.key,
          agentBirth: agentRevision,
          type: step.kind,
          model: 'Viewer',
          displayMode: 'full',
          resultParentId: genId,
          x,
          y: y + (step.kind === 'video' ? 440 : 380),
          width: 340,
          height: step.ratio === '9:16' ? 460 : 250,
          title: `${step.title} · 结果`,
          ratio: step.ratio,
          status: action === 'place' ? 'idle' : 'queued',
          phase: action === 'place' ? '' : '等待执行…',
          percent: 0,
          usedPrompt: step.prompt,
          createdAt: Date.now()
        };
        newNodes.push(genNode, outNode);
        newConns.push({ id: `agc-${genId}-${outputId}`, agentBirth: agentRevision, from: genId, to: outputId });

        for (const inpKey of step.inputs || []) {
          const fromId = keyToOutputNodeId.get(inpKey);
          if (fromId) {
            newConns.push({ id: `agc-${fromId}-${genId}`, agentBirth: agentRevision, from: fromId, to: genId });
          }
        }
        keyToOutputNodeId.set(step.key, outputId);
        runningSteps.push({
          key: step.key,
          kind: step.kind,
          title: step.title,
          genId,
          outputId,
          model: genNode.model,
          status: action === 'place' ? 'ready' : 'waiting'
        });
      }
    });

    project.agentRevision = agentRevision;
    project.data.nodes.push(...newNodes);
    project.data.connections.push(...newConns);
    await saveProject(project.id, project);

    msg.run = {
      id: runId,
      status: action === 'place' ? 'placed' : 'running',
      steps: runningSteps,
      createdAt: Date.now(),
      ...(action !== 'place' ? { startedAt: Date.now() } : {})
    };
    await saveThread(thread);
  }

  if (action === 'run' || action === 'resume') {
    msg.run.status = 'running';
    msg.run.startedAt = msg.run.startedAt || Date.now();
    await saveThread(thread);
    runStopFlags.delete(msg.run.id);

    // Run pending steps asynchronously in order
    void executeRunPipeline(projectId, thread.id, msg.id, msg.run.id);
  }

  const patch = newNodes.length
    ? { nodes: newNodes, connections: newConns, groups: [], agentRevision }
    : null;
  return { thread, patch };
}

async function executeRunPipeline(projectId, threadId, messageId, runId) {
  const waitJob = (payload) =>
    new Promise((resolve, reject) => {
      enqueueJob(payload, (finishedJob) => resolve(finishedJob)).catch(reject);
    });

  try {
    for (let i = 0; ; i++) {
      if (runStopFlags.get(runId)) break;
      const thread = await getThread(projectId, threadId);
      const project = await getProject(projectId);
      const msg = thread?.messages.find((m) => m.id === messageId);
      if (!msg?.run || !project) break;
      const execStep = msg.run.steps[i];
      if (!execStep) break;
      if (execStep.status === 'completed' || execStep.kind === 'text') continue;

      const genNode = project.data.nodes.find((n) => n.id === execStep.genId);
      if (!genNode) {
        execStep.status = 'failed';
        execStep.error = '画布节点已删除';
        await saveThread(thread);
        broadcastEvent('agent-thread', { projectId, threadId, updatedAt: thread.updatedAt });
        continue;
      }

      // Resolve upstream inputs from current canvas connections
      const upstreamIds = project.data.connections.filter((c) => c.to === genNode.id).map((c) => c.from);
      const upstreamNodes = upstreamIds.map((id) => project.data.nodes.find((n) => n.id === id)).filter(Boolean);
      const texts = upstreamNodes.filter((n) => n.type === 'text' && n.text).map((n) => n.text.trim());
      const refs = upstreamNodes.filter((n) => n.filePath).map((n) => n.filePath);
      const prompt = [...texts, (genNode.prompt || '').trim()].filter(Boolean).join('\n\n');

      execStep.status = 'running';
      await saveThread(thread);
      broadcastEvent('agent-thread', { projectId, threadId, updatedAt: thread.updatedAt });

      const finished = await waitJob({
        projectId,
        sourceNodeId: genNode.id,
        targetNodeId: execStep.outputId,
        kind: execStep.kind,
        model: genNode.model || execStep.model,
        prompt,
        negative: genNode.negative,
        ratio: genNode.ratio,
        resolution: genNode.resolution,
        videoMode: genNode.videoMode,
        videoDurationSec: genNode.videoDurationSec,
        audioMode: genNode.audioMode,
        references: refs
      });

      const freshThread = await getThread(projectId, threadId);
      const freshMsg = freshThread?.messages.find((m) => m.id === messageId);
      if (!freshMsg?.run) break;
      const curStep = freshMsg.run.steps[i];
      curStep.jobId = finished.id;
      curStep.elapsedSeconds = finished.elapsedSeconds;
      if (finished.status === 'completed') {
        curStep.status = 'completed';
      } else if (finished.status === 'cancelled') {
        curStep.status = 'cancelled';
        curStep.error = '已停止';
      } else {
        curStep.status = 'failed';
        curStep.error = finished.error || '执行失败';
      }
      await saveThread(freshThread);
      broadcastEvent('agent-thread', { projectId, threadId, updatedAt: freshThread.updatedAt });

      if (finished.status !== 'completed') break;
    }

    const finalThread = await getThread(projectId, threadId);
    const finalMsg = finalThread?.messages.find((m) => m.id === messageId);
    if (finalMsg?.run) {
      if (runStopFlags.get(runId)) {
        finalMsg.run.status = 'cancelled';
      } else if (finalMsg.run.steps.every((s) => s.status === 'completed')) {
        finalMsg.run.status = 'completed';
      } else {
        finalMsg.run.status = 'failed';
      }
      finalMsg.run.finishedAt = Date.now();
      await saveThread(finalThread);
      broadcastEvent('agent-thread', { projectId, threadId, updatedAt: finalThread.updatedAt });
    }
  } finally {
    runStopFlags.delete(runId);
  }
}

export async function handleAgentAssemble(body) {
  const { projectId, threadId, messageId } = body;
  const project = await getProject(projectId);
  const thread = await getThread(projectId, threadId);
  const msg = thread?.messages.find((m) => m.id === messageId);
  if (!project || !msg?.run) throw new Error('未找到可合成的方案');

  const clips = msg.run.steps
    .filter((s) => s.kind === 'video' && s.status === 'completed')
    .map((s) => project.data.nodes.find((n) => n.id === s.outputId))
    .filter((n) => n?.filePath);
  if (clips.length < 2) throw new Error('至少需要两段已完成的视频才能合成成片');

  msg.run.status = 'assembling';
  msg.run.sequence = { startedAt: Date.now() };
  await saveThread(thread);
  broadcastEvent('agent-thread', { projectId, threadId, updatedAt: thread.updatedAt });

  try {
    const firstW = clips[0].mediaWidth || 832;
    const firstH = clips[0].mediaHeight || 480;
    const outName = `assembled-${Date.now().toString(36)}.mp4`;
    const outPath = path.join(OUTPUTS_DIR, outName);

    const args = [];
    clips.forEach((c) => {
      const actual = resolveSafeMediaPath(c.filePath) || c.filePath;
      args.push('-i', actual);
    });
    const filters = clips.map(
      (_, i) => `[${i}:v]scale=${firstW}:${firstH}:force_original_aspect_ratio=decrease,pad=${firstW}:${firstH}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24[v${i}]`
    );
    const concatInputs = clips.map((_, i) => `[v${i}]`).join('');
    filters.push(`${concatInputs}concat=n=${clips.length}:v=1:a=0[vout]`);
    args.push('-filter_complex', filters.join(';'), '-map', '[vout]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', outPath);

    await execFileAsync('ffmpeg', args, { timeout: 120000 });
    const meta = await probeMedia(outPath);

    const lastClip = clips.at(-1);
    const finalId = `ag-seq-${Date.now().toString(36)}`;
    const rev = (project.agentRevision || 0) + 1;
    const finalNode = {
      id: finalId,
      agentRunId: msg.run.id,
      agentBirth: rev,
      agentOutputRev: 1,
      type: 'video',
      model: 'Viewer',
      displayMode: 'full',
      x: (lastClip?.x || 400) + 420,
      y: lastClip?.y || 200,
      width: 360,
      height: 240,
      title: '合成成片',
      mediaKind: 'video',
      fileName: outName,
      filePath: toPortableMediaPath(outPath),
      mediaUrl: mediaUrlForPath(outPath),
      mediaWidth: meta.width || firstW,
      mediaHeight: meta.height || firstH,
      mediaDuration: meta.duration,
      status: 'success',
      phase: '合成完成'
    };
    project.agentRevision = rev;
    project.data.nodes.push(finalNode);
    await saveProject(project.id, project);

    msg.run.status = 'completed';
    msg.run.sequence = { outputId: finalId, duration: meta.duration };
    await saveThread(thread);
    broadcastEvent('agent-graph', { projectId, scope: 'agent', agentRevision: rev });
    broadcastEvent('agent-thread', { projectId, threadId, updatedAt: thread.updatedAt });
    return { thread };
  } catch (e) {
    msg.run.status = 'completed';
    msg.run.sequence = { error: `合成失败: ${e instanceof Error ? e.message : String(e)}` };
    await saveThread(thread);
    broadcastEvent('agent-thread', { projectId, threadId, updatedAt: thread.updatedAt });
    return { thread };
  }
}
