import crypto from 'node:crypto';
import { appendHistory, getProject, loadJobs, saveProject, upsertJob } from './storage.mjs';
import { broadcastEvent } from './sse.mjs';
import { executeGeneration } from './providers.mjs';
import { runVideoQc } from './rules.mjs';

const activeControllers = new Map();
const jobCallbacks = new Map();

export async function listAllJobs() {
  return loadJobs();
}

export async function cancelJobById(jobId) {
  const jobs = await loadJobs();
  const job = jobs.find((j) => j.id === jobId);
  if (!job) throw new Error('未找到该任务');
  const ctrl = activeControllers.get(jobId);
  if (ctrl) ctrl.abort();
  if (job.status === 'queued' || job.status === 'running') {
    job.status = 'cancelled';
    job.phase = '已取消';
    job.finishedAt = Date.now();
    job.elapsedSeconds = job.startedAt ? Number(((job.finishedAt - job.startedAt) / 1000).toFixed(1)) : 0;
    await upsertJob(job);
    broadcastEvent('job', job);
    await syncTargetNodeFromJob(job);
    const cb = jobCallbacks.get(jobId);
    if (cb) {
      jobCallbacks.delete(jobId);
      cb(job);
    }
  }
  return job;
}

async function syncTargetNodeFromJob(job) {
  if (!job.projectId || !job.targetNodeId) return;
  const project = await getProject(job.projectId);
  if (!project) return;
  const node = project.data.nodes.find((n) => n.id === job.targetNodeId);
  if (!node) return;

  const rev = (node.agentOutputRev || 0) + 1;
  let updated;
  if (job.status === 'completed' && job.result) {
    const aspect = job.result.width && job.result.height ? job.result.width / job.result.height : 1;
    const w = node.width || 340;
    const h = Math.min(540, Math.max(220, Math.round(w / Math.max(0.45, Math.min(2.2, aspect)))));
    updated = {
      ...node,
      agentOutputRev: rev,
      status: 'success',
      phase: '已完成',
      percent: 100,
      height: h,
      mediaKind: job.result.kind,
      fileName: job.result.fileName,
      filePath: job.result.filePath,
      mediaUrl: job.result.url,
      mediaWidth: job.result.width,
      mediaHeight: job.result.height,
      mediaDuration: job.result.duration,
      elapsedSeconds: job.result.elapsedSeconds,
      seed: job.result.seed,
      ...(job.result.qc ? { videoQc: job.result.qc } : {}),
      error: ''
    };
  } else if (job.status === 'failed' || job.status === 'cancelled') {
    updated = {
      ...node,
      agentOutputRev: rev,
      status: 'error',
      phase: job.phase,
      error: job.error || (job.status === 'cancelled' ? '任务已取消' : '生成失败'),
      elapsedSeconds: job.elapsedSeconds
    };
  } else {
    updated = {
      ...node,
      status: job.status === 'running' ? 'running' : 'queued',
      runningSince: job.startedAt,
      phase: job.phase,
      percent: job.percent,
      elapsedSeconds: job.elapsedSeconds
    };
  }

  project.data.nodes = project.data.nodes.map((n) => (n.id === node.id ? updated : n));
  await saveProject(project.id, project);
  if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
    broadcastEvent('agent-output', { projectId: project.id, node: updated });
  }
}

export async function enqueueJob(payload, onFinished) {
  const id = `job-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const now = Date.now();
  const job = {
    id,
    projectId: payload.projectId || '',
    sourceNodeId: payload.sourceNodeId || '',
    targetNodeId: payload.targetNodeId || '',
    kind: payload.kind === 'video' ? 'video' : 'image',
    model: payload.model || 'tela:minimax-h3',
    lane: 'cloud',
    prompt: payload.prompt || '',
    status: 'queued',
    phase: '排队中…',
    percent: 4,
    step: 0,
    totalSteps: payload.steps || 20,
    createdAt: now,
    startedAt: 0,
    finishedAt: 0,
    elapsedSeconds: 0,
    error: '',
    logs: [],
    result: null
  };

  await upsertJob(job);
  broadcastEvent('job', job);
  if (onFinished) jobCallbacks.set(id, onFinished);

  const ctrl = new AbortController();
  activeControllers.set(id, ctrl);

  // Execute asynchronously (cloud tasks run concurrently)
  void (async () => {
    try {
      job.status = 'running';
      job.startedAt = Date.now();
      job.phase = '连接模型服务…';
      job.percent = 10;
      await upsertJob(job);
      broadcastEvent('job', job);

      const saved = await executeGeneration(
        payload,
        (phase, percent) => {
          if (ctrl.signal.aborted) return;
          job.phase = phase;
          job.percent = Math.max(job.percent, Math.min(98, Math.round(percent)));
          job.elapsedSeconds = Number(((Date.now() - job.startedAt) / 1000).toFixed(1));
          broadcastEvent('job', job);
        },
        ctrl.signal
      );

      if (ctrl.signal.aborted) return;

      let videoQc = null;
      if (saved.kind === 'video') {
        job.phase = '自动视频质检 (tvc_video_qc)…';
        job.percent = 98;
        broadcastEvent('job', job);
        videoQc = await runVideoQc(saved.filePath).catch(() => null);
      }

      const finishedAt = Date.now();
      const elapsedSeconds = Number(((finishedAt - job.startedAt) / 1000).toFixed(1));
      job.status = 'completed';
      job.phase = videoQc && !videoQc.ok ? '已完成（质检有告警）' : '已完成';
      job.percent = 100;
      job.finishedAt = finishedAt;
      job.elapsedSeconds = elapsedSeconds;
      job.result = {
        fileName: saved.fileName,
        filePath: saved.filePath,
        url: saved.url,
        kind: saved.kind,
        width: saved.width,
        height: saved.height,
        duration: saved.duration,
        elapsedSeconds,
        seed: payload.seed ?? -1,
        ...(videoQc ? { qc: videoQc } : {})
      };
      await upsertJob(job);
      broadcastEvent('job', job);
      await syncTargetNodeFromJob(job);

      await appendHistory({
        id: `hist-${job.id}`,
        fileName: saved.fileName,
        filePath: saved.filePath,
        url: saved.url,
        kind: saved.kind,
        sizeBytes: saved.sizeBytes,
        mtimeMs: saved.mtimeMs,
        elapsedSeconds,
        recipe: {
          prompt: payload.prompt || '',
          negative: payload.negative || '',
          model: payload.model || '',
          seed: String(payload.seed ?? -1),
          steps: String(payload.steps ?? 20),
          cfg: String(payload.cfg ?? 4.5),
          sizeText: payload.resolution || payload.ratio || '',
          framesCount: payload.frames || 0,
          references: payload.references || [],
          video: job.kind === 'video'
        }
      });
      broadcastEvent('history_updated', { jobId: job.id });
    } catch (e) {
      if (job.status !== 'cancelled') {
        const finishedAt = Date.now();
        job.status = 'failed';
        job.phase = '生成失败';
        job.finishedAt = finishedAt;
        job.elapsedSeconds = job.startedAt ? Number(((finishedAt - job.startedAt) / 1000).toFixed(1)) : 0;
        job.error = e instanceof Error ? e.message : String(e);
        await upsertJob(job);
        broadcastEvent('job', job);
        await syncTargetNodeFromJob(job);
      }
    } finally {
      activeControllers.delete(id);
      const cb = jobCallbacks.get(id);
      if (cb) {
        jobCallbacks.delete(id);
        cb(job);
      }
    }
  })();

  return job;
}
