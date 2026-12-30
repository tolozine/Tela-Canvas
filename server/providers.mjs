import crypto from 'node:crypto';
import { MASK_SENTINEL, loadSettingsRaw, loadAgentConfigRaw } from './storage.mjs';
import { fileToDataUrl, saveOutputBuffer } from './media.mjs';

function trimSlash(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function joinUrl(base, endpoint) {
  const ep = String(endpoint || '').trim();
  if (/^https?:\/\//i.test(ep)) return ep;
  const b = trimSlash(base);
  if (!ep) return b;
  return `${b}/${ep.replace(/^\/+/, '')}`;
}

function parseExtraHeaders(provider) {
  const out = {};
  if (provider?.extraHeadersJson?.trim()) {
    try {
      const parsed = JSON.parse(provider.extraHeadersJson);
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') out[k] = v;
        }
      }
    } catch {
      // ignore invalid extra headers JSON
    }
  }
  return out;
}

function makeKlingJwt(ak, sk) {
  const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const header = b64url({ alg: 'HS256', typ: 'JWT' });
  const payload = b64url({ iss: ak, exp: now + 1800, nbf: now - 5 });
  const sig = crypto.createHmac('sha256', sk).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function buildAuthHeaders(provider) {
  const headers = { ...parseExtraHeaders(provider) };
  if (provider.protocol === 'gemini') {
    if (provider.apiKey) headers['x-goog-api-key'] = provider.apiKey;
    return headers;
  }
  if (provider.protocol === 'kling') {
    if (provider.apiKey && provider.secretKey) {
      headers.Authorization = `Bearer ${makeKlingJwt(provider.apiKey, provider.secretKey)}`;
    } else if (provider.apiKey) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }
    return headers;
  }
  if (provider.protocol === 'fal') {
    if (provider.apiKey) {
      headers.Authorization = provider.apiKey.startsWith('Key ') ? provider.apiKey : `Key ${provider.apiKey}`;
    }
    return headers;
  }
  const key = provider.apiKey || '';
  if (key) {
    const headerName = provider.authHeader || 'Authorization';
    const prefix = provider.authPrefix ?? 'Bearer ';
    headers[headerName] = `${prefix}${key}`;
  }
  return headers;
}

export function buildModelOptions(settings) {
  const list = [];
  if (settings.tela?.enabled) {
    list.push({
      id: 'tela:minimax-h3',
      provider: 'tela',
      group: '本地引擎',
      label: 'Tela · MiniMax-H3',
      shortLabel: 'MiniMax-H3',
      kinds: ['image', 'video'],
      enabled: true
    });
  }
  if (settings.comfyui?.enabled) {
    const kinds = [];
    if (settings.comfyui.imageWorkflowJson?.trim()) kinds.push('image');
    if (settings.comfyui.videoWorkflowJson?.trim()) kinds.push('video');
    if (kinds.length === 0) kinds.push('image', 'video');
    list.push({
      id: 'comfyui:default',
      provider: 'comfyui',
      group: '本地 ComfyUI',
      label: 'ComfyUI 工作流',
      shortLabel: 'ComfyUI',
      kinds,
      enabled: true
    });
  }
  for (const prov of settings.cloudProviders || []) {
    if (!prov.enabled) continue;
    for (const m of prov.models || []) {
      if (!m.id?.trim()) continue;
      list.push({
        id: `cloud:${prov.id}:${m.id.trim()}`,
        provider: 'cloud',
        providerId: prov.id,
        protocol: prov.protocol,
        group: prov.name || prov.protocol,
        label: m.label?.trim() ? `${prov.name} · ${m.label.trim()}` : `${prov.name} · ${m.id.trim()}`,
        shortLabel: m.label?.trim() || m.id.trim(),
        kinds: [m.kind === 'video' ? 'video' : 'image'],
        enabled: true
      });
    }
  }
  return list;
}

export async function getAdFilmModelInfo() {
  const settings = await loadSettingsRaw();
  const models = buildModelOptions(settings);
  const agentCfg = await loadAgentConfigRaw();
  const preferred = models.find((m) => m.id === agentCfg.prefs.videoModel && m.kinds.includes('video'));
  const firstVideo = preferred || models.find((m) => m.kinds.includes('video'));
  return {
    model: firstVideo || null,
    label: firstVideo ? firstVideo.label : '未配置云端视频模型（请在「模型与接入」添加）'
  };
}

export async function resolveExecutionTarget(requestedModelId, kind) {
  const settings = await loadSettingsRaw();
  const models = buildModelOptions(settings);

  // Explicit comfyui
  if (requestedModelId === 'comfyui:default') {
    if (!settings.comfyui?.enabled) throw new Error('ComfyUI 未启用，请在「模型与接入」中开启');
    return { type: 'comfyui', settings: settings.comfyui };
  }

  // Explicit cloud:<provId>:<modelId>
  if (requestedModelId && requestedModelId.startsWith('cloud:')) {
    const rest = requestedModelId.slice('cloud:'.length);
    const sep = rest.indexOf(':');
    const provId = sep > 0 ? rest.slice(0, sep) : '';
    const modelId = sep > 0 ? rest.slice(sep + 1) : rest;
    const provider = (settings.cloudProviders || []).find((p) => p.id === provId);
    if (!provider) throw new Error(`未找到云端平台配置 (${provId})`);
    if (!provider.enabled) throw new Error(`云端平台「${provider.name}」未启用`);
    const entry = (provider.models || []).find((m) => m.id.trim() === modelId) || { id: modelId, kind };
    return { type: 'cloud', provider, entry };
  }

  // Legacy default tela:minimax-h3 -> map to user's configured cloud/comfyui model of matching kind
  const agentCfg = await loadAgentConfigRaw();
  const prefId = kind === 'video' ? agentCfg.prefs.videoModel : agentCfg.prefs.imageModel;
  const fallbackOption =
    models.find((m) => m.id === prefId && m.kinds.includes(kind) && m.provider !== 'tela') ||
    models.find((m) => m.kinds.includes(kind) && m.provider !== 'tela');

  if (fallbackOption) {
    return resolveExecutionTarget(fallbackOption.id, kind);
  }

  throw new Error(
    `Mac 环境没有本地 CUDA Tela 引擎，且尚未配置可用的${kind === 'video' ? '视频' : '生图'}云端模型。请点击右上角「模型与接入」添加云端平台 API Key（如 OpenAI 中转、火山方舟、可灵、Gemini、海螺、fal.ai 等）或 ComfyUI。`
  );
}

async function resolveProviderWithStoredSecrets(incoming) {
  if (!incoming) return incoming;
  const settings = await loadSettingsRaw();
  const stored = (settings.cloudProviders || []).find((p) => p.id === incoming.id);
  return {
    ...incoming,
    apiKey: incoming.apiKey === MASK_SENTINEL ? stored?.apiKey || '' : (incoming.apiKey || ''),
    secretKey: incoming.secretKey === MASK_SENTINEL ? stored?.secretKey || '' : (incoming.secretKey || '')
  };
}

export async function testProviderConnection(providerType, rawConfig) {
  if (providerType === 'tela') {
    return {
      ok: false,
      message: 'Mac 环境无 NVIDIA CUDA 显卡，无法运行原版本地 Tela 引擎；请切换到「云端多平台 API」或「本地 ComfyUI」配置生成模型。'
    };
  }
  if (providerType === 'comfyui') {
    const baseUrl = trimSlash(rawConfig?.url || 'http://127.0.0.1:8188');
    try {
      const res = await fetch(`${baseUrl}/system_stats`, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => ({}));
      const ver = data?.system?.comfyui_version || '';
      return { ok: true, message: `ComfyUI 连接成功${ver ? ` (${ver})` : ''}` };
    } catch (e) {
      return { ok: false, message: `无法连接 ComfyUI (${baseUrl}): ${e.message}` };
    }
  }
  if (providerType === 'cloud') {
    const prov = await resolveProviderWithStoredSecrets(rawConfig);
    if (!prov?.baseUrl) return { ok: false, message: '请先填写 Base URL' };
    const headers = buildAuthHeaders(prov);
    try {
      if (prov.protocol === 'openai-compat' || prov.protocol === 'volcengine-ark') {
        const res = await fetch(joinUrl(prov.baseUrl, '/models'), { headers, signal: AbortSignal.timeout(10000) });
        const text = await res.text();
        if (!res.ok) {
          if (res.status === 404 || /serves\s+\/v1\//i.test(text)) {
            return {
              ok: true,
              message: '服务地址可达，但该代理未开放 /v1/models 列表接口。请直接在下方手动填写模型 ID 即可使用。'
            };
          }
          return { ok: false, message: `连接失败 (HTTP ${res.status}): ${text.slice(0, 180)}` };
        }
        const json = JSON.parse(text);
        const ids = (json.data || json.models || []).map((m) => m.id || m.name).filter(Boolean).slice(0, 120);
        return { ok: true, message: `连接成功，发现 ${ids.length} 个模型`, discoveredModels: ids };
      }
      if (prov.protocol === 'gemini') {
        const url = new URL(joinUrl(prov.baseUrl, '/models'));
        if (prov.apiKey) url.searchParams.set('key', prov.apiKey);
        const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
        const text = await res.text();
        if (!res.ok) return { ok: false, message: `Gemini 连接失败 (HTTP ${res.status}): ${text.slice(0, 180)}` };
        const json = JSON.parse(text);
        const ids = (json.models || []).map((m) => String(m.name || '').replace(/^models\//, '')).filter(Boolean).slice(0, 120);
        return { ok: true, message: `Gemini 连接成功，发现 ${ids.length} 个模型`, discoveredModels: ids };
      }
      if (prov.protocol === 'dashscope') {
        if (!prov.apiKey) return { ok: false, message: '请填写 API Key' };
        const cleanBase = trimSlash(prov.baseUrl || 'https://cn-beijing.maas.qianwenaiapi.com')
          .replace(/\/api\/v1(\/.*)?$/i, '');
        const res = await fetch(joinUrl(cleanBase, '/api/v1/tasks?page_size=1'), {
          headers,
          signal: AbortSignal.timeout(10000)
        });
        const text = await res.text();
        if (!res.ok) {
          return { ok: false, message: `千问 / 阿里百炼连接失败 (HTTP ${res.status}): ${text.slice(0, 180)}` };
        }
        return { ok: true, message: '千问 / 阿里百炼连接成功，API Key 与任务接口均已就绪 (HTTP 200)' };
      }
      // Generic reachability check for kling / minimax / fal / custom-http
      if (!prov.apiKey) return { ok: false, message: '请填写 API Key' };
      const res = await fetch(prov.baseUrl, { method: 'HEAD', headers, signal: AbortSignal.timeout(8000) }).catch(() => null);
      return {
        ok: true,
        message: res ? `接口地址可访问 (HTTP ${res.status})，配置已就绪` : '配置已保存（该平台不支持列表探测，请直接发起一次生成测试）'
      };
    } catch (e) {
      return { ok: false, message: `连接测试失败: ${e.message}` };
    }
  }
  return { ok: false, message: `未知平台类型: ${providerType}` };
}

function parseDims(resolution, ratio) {
  if (resolution && /^\d+x\d+$/i.test(resolution)) {
    const [w, h] = resolution.toLowerCase().split('x').map(Number);
    return { width: w, height: h };
  }
  if (ratio === '9:16') return { width: 768, height: 1344 };
  if (ratio === '16:9') return { width: 1344, height: 768 };
  if (ratio === '4:3') return { width: 1024, height: 768 };
  if (ratio === '3:4') return { width: 768, height: 1024 };
  return { width: 1024, height: 1024 };
}

async function sleep(ms, signal) {
  await new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('任务已取消'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('任务已取消'));
    }, { once: true });
  });
}

async function downloadToBuffer(url, headers = {}, signal) {
  const res = await fetch(url, { headers, signal });
  if (!res.ok) throw new Error(`下载生成结果失败 (HTTP ${res.status})`);
  const ct = res.headers.get('content-type') || '';
  const ab = await res.arrayBuffer();
  return { buffer: Buffer.from(ab), contentType: ct };
}

function extFromContentType(ct, fallbackKind = 'image') {
  const s = String(ct || '').toLowerCase();
  if (s.includes('mp4')) return '.mp4';
  if (s.includes('webm')) return '.webm';
  if (s.includes('quicktime')) return '.mov';
  if (s.includes('jpeg') || s.includes('jpg')) return '.jpg';
  if (s.includes('webp')) return '.webp';
  if (s.includes('png')) return '.png';
  return fallbackKind === 'video' ? '.mp4' : '.png';
}

function findMediaInObject(obj, depth = 0) {
  if (!obj || depth > 8) return null;
  if (typeof obj === 'string') {
    const dataMatch = obj.match(/data:(image|video)\/([a-z0-9+.-]+);base64,([A-Za-z0-9+/=\s]+)/i);
    if (dataMatch) return { base64: dataMatch[3].replace(/\s+/g, ''), mime: `${dataMatch[1]}/${dataMatch[2]}` };
    const mdUrl = obj.match(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i);
    if (mdUrl) return { url: mdUrl[1] };
    if (/^https?:\/\/\S+$/i.test(obj.trim()) && /\.(png|jpe?g|webp|mp4|mov|webm)(\?|$)/i.test(obj.trim())) {
      return { url: obj.trim() };
    }
    return null;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findMediaInObject(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof obj === 'object') {
    if (typeof obj.b64_json === 'string' && obj.b64_json.length > 50) return { base64: obj.b64_json, mime: 'image/png' };
    if (obj.inlineData?.data) return { base64: obj.inlineData.data, mime: obj.inlineData.mimeType || 'image/png' };
    if (obj.inline_data?.data) return { base64: obj.inline_data.data, mime: obj.inline_data.mime_type || 'image/png' };
    if (typeof obj.bytesBase64Encoded === 'string') return { base64: obj.bytesBase64Encoded, mime: obj.mimeType || 'image/png' };
    for (const key of ['video_url', 'videoUrl', 'image_url', 'imageUrl', 'download_url', 'url', 'uri']) {
      const v = obj[key];
      if (typeof v === 'string' && /^https?:\/\//i.test(v)) return { url: v };
      if (v && typeof v === 'object' && typeof v.url === 'string' && /^https?:\/\//i.test(v.url)) return { url: v.url };
    }
    for (const v of Object.values(obj)) {
      const found = findMediaInObject(v, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

async function materializeMedia(found, kind, headers, signal) {
  if (!found) throw new Error('模型已响应，但未在结果中找到图片或视频地址');
  if (found.base64) {
    const buf = Buffer.from(found.base64, 'base64');
    return saveOutputBuffer(buf, kind, extFromContentType(found.mime, kind));
  }
  const { buffer, contentType } = await downloadToBuffer(found.url, headers, signal);
  return saveOutputBuffer(buffer, kind, extFromContentType(contentType, kind));
}

async function loadRefData(references = []) {
  const list = [];
  for (const fp of references || []) {
    if (!fp) continue;
    try {
      const item = await fileToDataUrl(fp);
      list.push(item);
    } catch {
      // skip missing ref
    }
  }
  return list;
}

// --- Cloud protocol runners ---

function enforceRatioInPrompt(prompt, ratio, kind) {
  const clean = String(prompt || '').trim();
  if (!ratio || !clean) return clean;
  const labels = {
    '9:16': '9:16 竖屏构图（Strict 9:16 vertical portrait aspect ratio, tall vertical frame; ignore any horizontal/landscape aspect ratio of reference images and compose strictly in 9:16 vertical portrait）',
    '16:9': '16:9 横屏构图（Strict 16:9 horizontal widescreen aspect ratio; ignore any vertical/portrait aspect ratio of reference images and compose strictly in 16:9 landscape）',
    '1:1': '1:1 方形构图（Strict 1:1 square aspect ratio）',
    '3:4': '3:4 竖屏构图（Strict 3:4 vertical portrait aspect ratio）',
    '4:3': '4:3 横屏构图（Strict 4:3 horizontal aspect ratio）'
  };
  const directive = labels[ratio] || `${ratio} 画幅构图（Strict ${ratio} aspect ratio）`;
  const mediaHint = kind === 'image' ? '静态单帧画面，' : '';
  return `${mediaHint}${directive}。\n${clean}`;
}

function openaiImageSize(modelId, width, height, ratio) {
  const isDalle3 = /dall-e-3/i.test(modelId);
  const isGptImage = /gpt-image/i.test(modelId);
  if (isDalle3) {
    if (ratio === '9:16' || height > width) return '1024x1792';
    if (ratio === '16:9' || width > height) return '1792x1024';
    return '1024x1024';
  }
  if (isGptImage) {
    if (ratio === '9:16' || height > width) return '1024x1536';
    if (ratio === '16:9' || width > height) return '1536x1024';
    return '1024x1024';
  }
  return `${width}x${height}`;
}

async function runOpenAICompat(provider, entry, payload, onProgress, signal) {
  const headers = buildAuthHeaders(provider);
  const { width, height } = parseDims(payload.resolution, payload.ratio);
  const refs = await loadRefData(payload.references);
  const imageRefs = refs.filter((r) => r.mime.startsWith('image/'));

  if (payload.kind === 'image') {
    onProgress('提交生图请求…', 18);
    if (entry.imageMode === 'chat-completions') {
      const content = [{ type: 'text', text: payload.prompt }];
      for (const r of imageRefs) {
        content.push({ type: 'image_url', image_url: { url: r.dataUrl } });
      }
      const res = await fetch(joinUrl(provider.baseUrl, '/chat/completions'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: entry.id, messages: [{ role: 'user', content }] }),
        signal
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error?.message || json?.message || `生图失败 (HTTP ${res.status})`);
      onProgress('下载生成图片…', 85);
      const found = findMediaInObject(json);
      return materializeMedia(found, 'image', {}, signal);
    }

    // Standard OpenAI images API
    const sizeStr = openaiImageSize(entry.id, width, height, payload.ratio);
    let res;
    if (imageRefs.length > 0 && /gpt-image|dall-e|image|banana/i.test(entry.id)) {
      const form = new FormData();
      form.append('model', entry.id);
      form.append('prompt', payload.prompt);
      form.append('size', sizeStr);
      if (payload.ratio) form.append('aspect_ratio', payload.ratio);
      const fieldName = imageRefs.length > 1 ? 'image[]' : 'image';
      for (const r of imageRefs.slice(0, 4)) {
        form.append(fieldName, new Blob([r.buffer], { type: r.mime }), r.fileName);
      }
      res = await fetch(joinUrl(provider.baseUrl, '/images/edits'), {
        method: 'POST',
        headers,
        body: form,
        signal
      });
    } else {
      res = await fetch(joinUrl(provider.baseUrl, '/images/generations'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: entry.id,
          prompt: payload.prompt,
          n: 1,
          size: sizeStr,
          ...(payload.ratio ? { aspect_ratio: payload.ratio } : {}),
          ...(imageRefs.length ? { image: imageRefs.length === 1 ? imageRefs[0].dataUrl : imageRefs.map((r) => r.dataUrl) } : {})
        }),
        signal
      });
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const rawErr = json?.error?.message || json?.message || `生图失败 (HTTP ${res.status})`;
      if (/drew nothing/i.test(rawErr)) {
        throw new Error(`模型「${entry.id}」未返回图片（它是纯文本对话模型，或被提示词误导只回复了文字）。请在「模型与接入」中换用专门的生图模型（如 gpt-image-1 / gemini-2.5-flash-image 等）。原始返回：${rawErr}`);
      }
      throw new Error(rawErr);
    }
    onProgress('保存图片…', 88);
    return materializeMedia(findMediaInObject(json), 'image', {}, signal);
  }

  // Video via OpenAI-compat /videos
  onProgress('提交视频任务…', 12);
  const submitPath = entry.videoEndpoint || '/videos';
  const body = {
    model: entry.id,
    prompt: payload.prompt,
    seconds: String(Math.round(payload.videoDurationSec || 5)),
    size: `${width}x${height}`,
    aspect_ratio: payload.ratio || '16:9',
    ...(imageRefs.length ? { image: imageRefs[0].dataUrl, images: imageRefs.map((r) => r.dataUrl) } : {})
  };
  const submitRes = await fetch(joinUrl(provider.baseUrl, submitPath), {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });
  const submitJson = await submitRes.json().catch(() => ({}));
  if (!submitRes.ok) throw new Error(submitJson?.error?.message || submitJson?.message || `提交视频失败 (HTTP ${submitRes.status})`);

  const immediate = findMediaInObject(submitJson);
  if (immediate) return materializeMedia(immediate, 'video', {}, signal);

  const taskId = submitJson.id || submitJson.task_id || submitJson.data?.id || submitJson.data?.task_id;
  if (!taskId) throw new Error('视频接口未返回任务 ID');

  const pollTemplate = entry.pollEndpoint || `${submitPath}/{{TASK_ID}}`;
  const pollUrl = joinUrl(provider.baseUrl, pollTemplate.replace('{{TASK_ID}}', encodeURIComponent(taskId)));

  for (let i = 0; i < 180; i++) {
    await sleep(3000, signal);
    const pollRes = await fetch(pollUrl, { headers, signal });
    const pollJson = await pollRes.json().catch(() => ({}));
    if (!pollRes.ok) throw new Error(pollJson?.error?.message || `查询视频进度失败 (HTTP ${pollRes.status})`);
    const st = String(pollJson.status || pollJson.state || pollJson.data?.status || '').toLowerCase();
    const pct = Number(pollJson.progress || pollJson.percent || Math.min(90, 15 + i * 2));
    onProgress(`云端视频渲染中 (${st || 'processing'})…`, Math.min(92, pct));
    if (['failed', 'error', 'cancelled', 'canceled'].includes(st)) {
      throw new Error(pollJson?.error?.message || pollJson?.fail_reason || '云端视频生成失败');
    }
    const found = findMediaInObject(pollJson);
    if (found) {
      onProgress('下载视频…', 95);
      return materializeMedia(found, 'video', {}, signal);
    }
    if (['completed', 'succeeded', 'success', 'done'].includes(st)) {
      onProgress('下载视频…', 95);
      const contentRes = await fetch(joinUrl(provider.baseUrl, `/videos/${encodeURIComponent(taskId)}/content`), { headers, signal });
      if (contentRes.ok) {
        const buf = Buffer.from(await contentRes.arrayBuffer());
        return saveOutputBuffer(buf, 'video', '.mp4');
      }
      throw new Error('视频已完成但未找到下载链接');
    }
  }
  throw new Error('视频生成超时');
}

async function runVolcengineArk(provider, entry, payload, onProgress, signal) {
  const headers = { ...buildAuthHeaders(provider), 'Content-Type': 'application/json' };
  const refs = await loadRefData(payload.references);
  const imageRefs = refs.filter((r) => r.mime.startsWith('image/'));
  const { width, height } = parseDims(payload.resolution, payload.ratio);

  if (payload.kind === 'image') {
    onProgress('提交火山方舟生图…', 20);
    const body = {
      model: entry.id,
      prompt: payload.prompt,
      size: `${Math.max(1024, width)}x${Math.max(1024, height)}`,
      response_format: 'url',
      watermark: false,
      ...(imageRefs.length === 1 ? { image: imageRefs[0].dataUrl } : imageRefs.length > 1 ? { image: imageRefs.map((r) => r.dataUrl) } : {})
    };
    const res = await fetch(joinUrl(provider.baseUrl, '/images/generations'), {
      method: 'POST', headers, body: JSON.stringify(body), signal
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || `火山方舟生图失败 (HTTP ${res.status})`);
    onProgress('下载图片…', 85);
    return materializeMedia(findMediaInObject(json), 'image', {}, signal);
  }

  onProgress('提交火山方舟视频任务…', 15);
  const dur = Math.max(2, Math.min(12, Math.round(payload.videoDurationSec || 5)));
  const textPrompt = `${payload.prompt} --ratio ${payload.ratio || '16:9'} --dur ${dur}`;
  const content = [{ type: 'text', text: textPrompt }];
  if (imageRefs.length === 1) {
    content.push({ type: 'image_url', image_url: { url: imageRefs[0].dataUrl }, role: 'first_frame' });
  } else if (imageRefs.length >= 2) {
    if (payload.videoMode === 'first-last-frame') {
      content.push({ type: 'image_url', image_url: { url: imageRefs[0].dataUrl }, role: 'first_frame' });
      content.push({ type: 'image_url', image_url: { url: imageRefs[1].dataUrl }, role: 'last_frame' });
    } else {
      for (const r of imageRefs.slice(0, 4)) {
        content.push({ type: 'image_url', image_url: { url: r.dataUrl }, role: 'reference_image' });
      }
    }
  }
  const sub = await fetch(joinUrl(provider.baseUrl, '/contents/generations/tasks'), {
    method: 'POST', headers, body: JSON.stringify({ model: entry.id, content }), signal
  });
  const subJson = await sub.json().catch(() => ({}));
  if (!sub.ok) throw new Error(subJson?.error?.message || `火山方舟视频提交失败 (HTTP ${sub.status})`);
  const taskId = subJson.id;
  if (!taskId) throw new Error('火山方舟未返回任务 ID');

  for (let i = 0; i < 180; i++) {
    await sleep(3000, signal);
    const pr = await fetch(joinUrl(provider.baseUrl, `/contents/generations/tasks/${encodeURIComponent(taskId)}`), { headers, signal });
    const pj = await pr.json().catch(() => ({}));
    if (!pr.ok) throw new Error(pj?.error?.message || `查询任务失败 (HTTP ${pr.status})`);
    const st = String(pj.status || '').toLowerCase();
    onProgress(`火山方舟视频生成中 (${st})…`, Math.min(92, 20 + i * 2));
    if (st === 'failed' || st === 'cancelled') throw new Error(pj?.error?.message || '火山方舟视频生成失败');
    if (st === 'succeeded' || st === 'completed') {
      onProgress('下载视频…', 95);
      return materializeMedia(findMediaInObject(pj), 'video', {}, signal);
    }
  }
  throw new Error('火山方舟视频生成超时');
}

async function runGemini(provider, entry, payload, onProgress, signal) {
  const headers = { ...buildAuthHeaders(provider), 'Content-Type': 'application/json' };
  const refs = await loadRefData(payload.references);
  const imageRefs = refs.filter((r) => r.mime.startsWith('image/'));
  const geminiBase = provider.baseUrl.replace(/\/v1\/?$/, '/v1beta');
  const encodedModel = entry.id.split('/').map(encodeURIComponent).join('/');
  const makeUrl = (suffix) => {
    const u = new URL(joinUrl(geminiBase, suffix));
    if (provider.apiKey) u.searchParams.set('key', provider.apiKey);
    return u.toString();
  };

  if (payload.kind === 'image') {
    onProgress('调用 Gemini 生图…', 20);
    if (/^imagen/i.test(entry.id)) {
      const res = await fetch(makeUrl(`/models/${encodedModel}:predict`), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          instances: [{ prompt: payload.prompt }],
          parameters: { sampleCount: 1, aspectRatio: payload.ratio || '1:1' }
        }),
        signal
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error?.message || `Imagen 生图失败 (HTTP ${res.status})`);
      return materializeMedia(findMediaInObject(json), 'image', {}, signal);
    }

    const parts = [{ text: payload.prompt }];
    for (const r of imageRefs) {
      parts.push({ inlineData: { mimeType: r.mime, data: r.base64 } });
    }
    const res = await fetch(makeUrl(`/models/${encodedModel}:generateContent`), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseModalities: ['IMAGE', 'TEXT'] }
      }),
      signal
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || `Gemini 生图失败 (HTTP ${res.status})`);
    onProgress('保存图片…', 88);
    return materializeMedia(findMediaInObject(json), 'image', {}, signal);
  }

  // Veo video
  onProgress('提交 Veo 视频任务…', 15);
  const instance = { prompt: payload.prompt };
  if (imageRefs[0]) {
    instance.image = { bytesBase64Encoded: imageRefs[0].base64, mimeType: imageRefs[0].mime };
  }
  const sub = await fetch(makeUrl(`/models/${encodedModel}:predictLongRunning`), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      instances: [instance],
      parameters: { aspectRatio: payload.ratio || '16:9', durationSeconds: Math.max(4, Math.min(8, Math.round(payload.videoDurationSec || 5))) }
    }),
    signal
  });
  const op = await sub.json().catch(() => ({}));
  if (!sub.ok) throw new Error(op?.error?.message || `Veo 视频提交失败 (HTTP ${sub.status})`);
  const opName = op.name;
  if (!opName) throw new Error('Veo 未返回操作名');

  for (let i = 0; i < 180; i++) {
    await sleep(4000, signal);
    const pr = await fetch(makeUrl(`/${opName.replace(/^\/+/, '')}`), { headers, signal });
    const pj = await pr.json().catch(() => ({}));
    if (!pr.ok) throw new Error(pj?.error?.message || `Veo 查询失败 (HTTP ${pr.status})`);
    onProgress('Veo 视频渲染中…', Math.min(92, 20 + i * 2));
    if (pj.error) throw new Error(pj.error.message || 'Veo 生成失败');
    if (pj.done) {
      const found = findMediaInObject(pj.response || pj);
      if (found?.url && provider.apiKey && !found.url.includes('key=')) {
        found.url += (found.url.includes('?') ? '&' : '?') + `key=${encodeURIComponent(provider.apiKey)}`;
      }
      onProgress('下载视频…', 95);
      return materializeMedia(found, 'video', {}, signal);
    }
  }
  throw new Error('Veo 视频生成超时');
}

async function runKling(provider, entry, payload, onProgress, signal) {
  const headers = { ...buildAuthHeaders(provider), 'Content-Type': 'application/json' };
  const refs = await loadRefData(payload.references);
  const imageRefs = refs.filter((r) => r.mime.startsWith('image/'));

  const isVideo = payload.kind === 'video';
  const ep = !isVideo
    ? '/v1/images/generations'
    : imageRefs.length > 0
      ? '/v1/videos/image2video'
      : '/v1/videos/text2video';

  const body = !isVideo
    ? {
        model_name: entry.id,
        prompt: payload.prompt,
        negative_prompt: payload.negative || undefined,
        aspect_ratio: payload.ratio || '1:1',
        ...(imageRefs[0] ? { image: imageRefs[0].base64 } : {})
      }
    : {
        model_name: entry.id,
        prompt: payload.prompt,
        negative_prompt: payload.negative || undefined,
        aspect_ratio: payload.ratio || '16:9',
        duration: String((payload.videoDurationSec || 5) > 7 ? 10 : 5),
        ...(imageRefs[0] ? { image: imageRefs[0].base64 } : {}),
        ...(imageRefs[1] && payload.videoMode === 'first-last-frame' ? { image_tail: imageRefs[1].base64 } : {})
      };

  onProgress('提交可灵任务…', 15);
  const sub = await fetch(joinUrl(provider.baseUrl, ep), { method: 'POST', headers, body: JSON.stringify(body), signal });
  const subJson = await sub.json().catch(() => ({}));
  if (!sub.ok || (subJson.code && subJson.code !== 0)) {
    throw new Error(subJson?.message || `可灵提交失败 (HTTP ${sub.status})`);
  }
  const taskId = subJson.data?.task_id;
  if (!taskId) throw new Error('可灵未返回 task_id');

  for (let i = 0; i < 180; i++) {
    await sleep(3000, signal);
    const pr = await fetch(joinUrl(provider.baseUrl, `${ep}/${encodeURIComponent(taskId)}`), { headers, signal });
    const pj = await pr.json().catch(() => ({}));
    const st = String(pj.data?.task_status || '').toLowerCase();
    onProgress(`可灵生成中 (${st || 'processing'})…`, Math.min(92, 20 + i * 2));
    if (st === 'failed') throw new Error(pj.data?.task_status_msg || '可灵任务失败');
    if (st === 'succeed' || st === 'completed') {
      return materializeMedia(findMediaInObject(pj.data?.task_result || pj), payload.kind, {}, signal);
    }
  }
  throw new Error('可灵生成超时');
}

async function runMinimax(provider, entry, payload, onProgress, signal) {
  const headers = { ...buildAuthHeaders(provider), 'Content-Type': 'application/json' };
  const refs = await loadRefData(payload.references);
  const imageRefs = refs.filter((r) => r.mime.startsWith('image/'));

  if (payload.kind === 'image') {
    onProgress('提交 MiniMax 生图…', 20);
    const res = await fetch(joinUrl(provider.baseUrl, '/image_generation'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: entry.id,
        prompt: payload.prompt,
        aspect_ratio: payload.ratio || '1:1',
        response_format: 'url',
        ...(imageRefs[0] ? { subject_reference: [{ type: 'character', image_file: imageRefs[0].dataUrl }] } : {})
      }),
      signal
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || (json.base_resp?.status_code && json.base_resp.status_code !== 0)) {
      throw new Error(json.base_resp?.status_msg || `MiniMax 生图失败 (HTTP ${res.status})`);
    }
    return materializeMedia(findMediaInObject(json), 'image', {}, signal);
  }

  onProgress('提交海螺视频任务…', 15);
  const sub = await fetch(joinUrl(provider.baseUrl, '/video_generation'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: entry.id,
      prompt: payload.prompt,
      duration: Math.round(payload.videoDurationSec || 6) >= 8 ? 10 : 6,
      ...(imageRefs[0] ? { first_frame_image: imageRefs[0].dataUrl } : {})
    }),
    signal
  });
  const subJson = await sub.json().catch(() => ({}));
  if (!sub.ok || !subJson.task_id) {
    throw new Error(subJson.base_resp?.status_msg || `海螺视频提交失败 (HTTP ${sub.status})`);
  }
  const taskId = subJson.task_id;
  for (let i = 0; i < 180; i++) {
    await sleep(4000, signal);
    const pr = await fetch(joinUrl(provider.baseUrl, `/query/video_generation?task_id=${encodeURIComponent(taskId)}`), { headers, signal });
    const pj = await pr.json().catch(() => ({}));
    const st = String(pj.status || '').toLowerCase();
    onProgress(`海螺视频生成中 (${st})…`, Math.min(92, 20 + i * 2));
    if (st === 'fail' || st === 'failed') throw new Error(pj.base_resp?.status_msg || '海螺视频生成失败');
    if (st === 'success' && pj.file_id) {
      const fr = await fetch(joinUrl(provider.baseUrl, `/files/retrieve?file_id=${encodeURIComponent(pj.file_id)}`), { headers, signal });
      const fj = await fr.json().catch(() => ({}));
      const url = fj.file?.download_url;
      if (!url) throw new Error('未能获取海螺视频下载地址');
      return materializeMedia({ url }, 'video', {}, signal);
    }
  }
  throw new Error('海螺视频生成超时');
}

async function uploadToDashscopeOss(cleanBase, authHeaders, modelId, refItem, signal) {
  const policyUrl = `${cleanBase}/api/v1/uploads?action=getPolicy&model=${encodeURIComponent(modelId)}`;
  const polRes = await fetch(policyUrl, { headers: authHeaders, signal });
  const polJson = await polRes.json().catch(() => ({}));
  if (!polRes.ok || !polJson?.data?.upload_host) {
    throw new Error(`获取千问临时上传凭证失败 (HTTP ${polRes.status}): ${polJson?.message || ''}`);
  }
  const d = polJson.data;
  const safeName = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}-${(refItem.fileName || 'media.bin').replace(/[^\w.-]/g, '_')}`;
  const key = `${d.upload_dir}/${safeName}`;
  const form = new FormData();
  form.append('OSSAccessKeyId', d.oss_access_key_id);
  form.append('Signature', d.signature);
  form.append('policy', d.policy);
  if (d.x_oss_object_acl) form.append('x-oss-object-acl', d.x_oss_object_acl);
  if (d.x_oss_forbid_overwrite) form.append('x-oss-forbid-overwrite', d.x_oss_forbid_overwrite);
  form.append('key', key);
  form.append('success_action_status', '200');
  form.append('file', new Blob([refItem.buffer], { type: refItem.mime || 'application/octet-stream' }), safeName);
  const upRes = await fetch(d.upload_host, { method: 'POST', body: form, signal });
  if (!upRes.ok) {
    const t = await upRes.text().catch(() => '');
    throw new Error(`千问临时文件上传失败 (HTTP ${upRes.status}): ${t.slice(0, 160)}`);
  }
  return `oss://${key}`;
}

async function runDashscope(provider, entry, payload, onProgress, signal) {
  const cleanBase = trimSlash(provider.baseUrl || 'https://cn-beijing.maas.qianwenaiapi.com')
    .replace(/\/api\/v1(\/.*)?$/i, '');
  const authHeaders = buildAuthHeaders(provider);
  const headers = { ...authHeaders, 'Content-Type': 'application/json', 'X-DashScope-Async': 'enable' };
  const refs = await loadRefData(payload.references);
  const imageRefs = refs.filter((r) => r.mime.startsWith('image/'));
  const videoRefs = refs.filter((r) => r.mime.startsWith('video/'));
  const audioRefs = refs.filter((r) => r.mime.startsWith('audio/'));
  const { width, height } = parseDims(payload.resolution, payload.ratio);
  const modelId = entry.id.trim();

  const isVideo = payload.kind === 'video';
  const isHappyOrWan3 = /happywan|wan3\.0/i.test(modelId);
  const isR2v = /r2v/i.test(modelId);
  const ep = isVideo
    ? '/api/v1/services/aigc/video-generation/video-synthesis'
    : /qwen-image/i.test(modelId)
      ? '/api/v1/services/aigc/multimodal-generation/generation'
      : '/api/v1/services/aigc/text2image/image-synthesis';

  const pickVideoTier = () => {
    const shortSide = Math.min(width, height);
    const longSide = Math.max(width, height);
    if (shortSide >= 1000 || longSide >= 1600) return '1080P';
    if (shortSide <= 400 && longSide <= 700) return '480P';
    if (/happywan-prime/i.test(modelId) && (!payload.resolution || shortSide >= 540)) return '1080P';
    return '720P';
  };

  let usedOss = false;
  const resolveHappyMediaUrl = async (refItem, forceOss = false) => {
    if (forceOss || (refItem.buffer && refItem.buffer.length > 4 * 1024 * 1024)) {
      try {
        const ossUrl = await uploadToDashscopeOss(cleanBase, authHeaders, modelId, refItem, signal);
        usedOss = true;
        return ossUrl;
      } catch (e) {
        if (forceOss) throw e;
      }
    }
    return refItem.dataUrl;
  };

  let body;
  if (!isVideo) {
    if (/qwen-image/i.test(modelId)) {
      body = {
        model: modelId,
        input: {
          messages: [
            {
              role: 'user',
              content: [
                ...imageRefs.slice(0, 4).map((r) => ({ image: r.dataUrl })),
                { text: payload.prompt }
              ]
            }
          ]
        },
        parameters: {
          size: `${width}*${height}`,
          negative_prompt: payload.negative || undefined,
          watermark: false
        }
      };
    } else {
      body = {
        model: modelId,
        input: {
          prompt: payload.prompt,
          ...(payload.negative ? { negative_prompt: payload.negative } : {}),
          ...(imageRefs[0] ? { img_url: imageRefs[0].dataUrl } : {})
        },
        parameters: { size: `${width}*${height}`, n: 1, watermark: false }
      };
    }
  } else if (isHappyOrWan3) {
    // HappyWan / HappyWan-Prime / Wan 3.0 official DashScope video-synthesis schema
    // Note: first_frame/last_frame and reference_* are mutually exclusive in HappyWan;
    // reference_video requires HTTP or temporary oss:// URL (no base64 data URL).
    const media = [];
    let referenceTaskType = 'auto';
    const hasVideoOrAudio = videoRefs.length > 0 || audioRefs.length > 0;

    if (videoRefs.length > 0) {
      onProgress('上传参考视频到千问临时存储…', 10);
    }

    if (payload.videoMode === 'extend' && videoRefs.length > 0) {
      referenceTaskType = 'extend';
      media.push({ type: 'reference_video', url: await resolveHappyMediaUrl(videoRefs[0], true) });
    } else if (!hasVideoOrAudio && payload.videoMode === 'first-last-frame' && imageRefs.length >= 2) {
      referenceTaskType = 'auto';
      media.push({ type: 'first_frame', url: await resolveHappyMediaUrl(imageRefs[0]) });
      media.push({ type: 'last_frame', url: await resolveHappyMediaUrl(imageRefs[1]) });
    } else if (!hasVideoOrAudio && payload.videoMode === 'first-frame' && imageRefs.length >= 1) {
      referenceTaskType = 'auto';
      media.push({ type: 'first_frame', url: await resolveHappyMediaUrl(imageRefs[0]) });
    } else if (!hasVideoOrAudio && imageRefs.length === 1 && payload.videoMode !== 'reference-to-video') {
      referenceTaskType = 'auto';
      media.push({ type: 'first_frame', url: await resolveHappyMediaUrl(imageRefs[0]) });
    } else if (imageRefs.length > 0 || hasVideoOrAudio) {
      referenceTaskType = 'reference';
      for (const r of imageRefs.slice(0, 50)) {
        media.push({ type: 'reference_image', url: await resolveHappyMediaUrl(r) });
      }
      for (const v of videoRefs.slice(0, 10)) {
        media.push({ type: 'reference_video', url: await resolveHappyMediaUrl(v, true) });
      }
      for (const a of audioRefs.slice(0, 10)) {
        media.push({ type: 'reference_audio', url: await resolveHappyMediaUrl(a) });
      }
    }

    if (usedOss) {
      headers['X-DashScope-OssResourceResolve'] = 'enable';
    }

    const maxSec = /happywan/i.test(modelId) ? 45 : 30;
    const allowedRatios = new Set(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive']);
    const ratioParam = referenceTaskType === 'extend'
      ? 'adaptive'
      : (allowedRatios.has(payload.ratio) ? payload.ratio : 'adaptive');

    body = {
      model: modelId,
      input: {
        ...(payload.prompt ? { prompt: payload.prompt } : {}),
        ...(media.length ? { media } : {})
      },
      parameters: {
        reference_task_type: referenceTaskType,
        resolution: pickVideoTier(),
        ratio: ratioParam,
        duration: Math.max(2, Math.min(maxSec, Math.round(payload.videoDurationSec || 5))),
        audio: payload.audioMode !== 'none',
        watermark: false
      }
    };
  } else if (isR2v) {
    body = {
      model: modelId,
      input: {
        prompt: payload.prompt,
        ...(payload.negative ? { negative_prompt: payload.negative } : {}),
        ...(imageRefs[0] ? { img_url: imageRefs[0].dataUrl } : {}),
        ...(refs.length ? { reference_urls: refs.slice(0, 4).map((r) => r.dataUrl) } : {})
      },
      parameters: {
        resolution: '720P',
        duration: Math.max(2, Math.min(10, Math.round(payload.videoDurationSec || 5))),
        audio: payload.audioMode !== 'none',
        watermark: false
      }
    };
  } else {
    body = {
      model: modelId,
      input: {
        prompt: payload.prompt,
        ...(payload.negative ? { negative_prompt: payload.negative } : {}),
        ...(imageRefs[0] ? { img_url: imageRefs[0].dataUrl } : {})
      },
      parameters: {
        resolution: '720P',
        duration: Math.max(2, Math.min(10, Math.round(payload.videoDurationSec || 5))),
        watermark: false
      }
    };
  }

  onProgress(`提交 ${isHappyOrWan3 ? 'HappyWan / Wan3' : '阿里百炼'} 任务…`, 15);
  const subUrl = joinUrl(cleanBase, ep);
  const sub = await fetch(subUrl, { method: 'POST', headers, body: JSON.stringify(body), signal });
  const subText = await sub.text();
  let subJson = {};
  try { subJson = JSON.parse(subText); } catch { /* non-json error */ }
  if (!sub.ok) {
    const detail = subJson?.message || subJson?.error?.message || subJson?.code || subText.slice(0, 200);
    throw new Error(`千问 / 阿里百炼提交失败 (HTTP ${sub.status}): ${detail}`);
  }

  // Some synchronous endpoints (e.g. qwen-image multimodal) may return immediately
  const immediate = findMediaInObject(subJson.output || subJson);
  if (immediate) return materializeMedia(immediate, payload.kind, {}, signal);

  const taskId = subJson.output?.task_id;
  if (!taskId) throw new Error('千问 / 阿里百炼未返回 task_id：' + JSON.stringify(subJson).slice(0, 180));

  // Long HappyWan videos (25-45s) can take 15-35 minutes; poll up to 45 min (540 * 5s)
  const pollHeaders = buildAuthHeaders(provider);
  const maxPolls = isHappyOrWan3 ? 540 : 240;
  const pollIntervalMs = isHappyOrWan3 ? 5000 : 3000;
  let consecutivePollErrors = 0;

  for (let i = 0; i < maxPolls; i++) {
    await sleep(pollIntervalMs, signal);
    const pr = await fetch(joinUrl(cleanBase, `/api/v1/tasks/${encodeURIComponent(taskId)}`), { headers: pollHeaders, signal });
    const pText = await pr.text();
    let pj = {};
    try { pj = JSON.parse(pText); } catch { /* ignore */ }
    if (!pr.ok) {
      consecutivePollErrors += 1;
      if (pr.status === 401 || pr.status === 403 || pr.status === 404 || consecutivePollErrors >= 5) {
        throw new Error(`查询任务状态失败 (HTTP ${pr.status}): ${pj?.message || pText.slice(0, 180)}`);
      }
      continue;
    }
    consecutivePollErrors = 0;
    const st = String(pj.output?.task_status || '').toUpperCase();
    const pct = Math.min(95, 18 + Math.round((i / Math.max(1, maxPolls * 0.6)) * 75));
    onProgress(`${isHappyOrWan3 ? 'HappyWan' : '阿里百炼'} 生成中 (${st || 'RUNNING'} · ${taskId.slice(0, 8)})…`, pct);
    if (st === 'FAILED' || st === 'CANCELED' || st === 'UNKNOWN') {
      throw new Error(pj.output?.message || pj.message || `千问 / 阿里百炼任务异常 (${st})`);
    }
    if (st === 'SUCCEEDED') return materializeMedia(findMediaInObject(pj.output), payload.kind, {}, signal);
  }
  throw new Error(`千问 / 阿里百炼生成超时（task_id: ${taskId}，云端可能仍在渲染）`);
}

async function runFal(provider, entry, payload, onProgress, signal) {
  const headers = { ...buildAuthHeaders(provider), 'Content-Type': 'application/json' };
  const refs = await loadRefData(payload.references);
  const imageRefs = refs.filter((r) => r.mime.startsWith('image/'));
  const body = {
    prompt: payload.prompt,
    aspect_ratio: payload.ratio || (payload.kind === 'video' ? '16:9' : '1:1'),
    ...(payload.kind === 'video' ? { duration: String(Math.round(payload.videoDurationSec || 5)) } : {}),
    ...(imageRefs[0] ? { image_url: imageRefs[0].dataUrl } : {})
  };
  onProgress('提交 fal.ai 队列…', 15);
  const sub = await fetch(joinUrl(provider.baseUrl, `/${entry.id.replace(/^\/+/, '')}`), {
    method: 'POST', headers, body: JSON.stringify(body), signal
  });
  const subJson = await sub.json().catch(() => ({}));
  if (!sub.ok) throw new Error(subJson?.detail || subJson?.message || `fal.ai 提交失败 (HTTP ${sub.status})`);
  const immediate = findMediaInObject(subJson);
  if (immediate) return materializeMedia(immediate, payload.kind, {}, signal);

  const statusUrl = subJson.status_url;
  const responseUrl = subJson.response_url;
  if (!statusUrl || !responseUrl) throw new Error('fal.ai 未返回队列查询地址');

  for (let i = 0; i < 180; i++) {
    await sleep(3000, signal);
    const pr = await fetch(statusUrl, { headers, signal });
    const pj = await pr.json().catch(() => ({}));
    const st = String(pj.status || '').toUpperCase();
    onProgress(`fal.ai 队列处理中 (${st})…`, Math.min(92, 20 + i * 2));
    if (st === 'FAILED') throw new Error(pj.error || 'fal.ai 任务失败');
    if (st === 'COMPLETED') {
      const rr = await fetch(responseUrl, { headers, signal });
      const rj = await rr.json().catch(() => ({}));
      return materializeMedia(findMediaInObject(rj), payload.kind, {}, signal);
    }
  }
  throw new Error('fal.ai 生成超时');
}

async function runCustomHttp(provider, entry, payload, onProgress, signal) {
  const headers = { ...buildAuthHeaders(provider), 'Content-Type': 'application/json' };
  const refs = await loadRefData(payload.references);
  const imageRefs = refs.filter((r) => r.mime.startsWith('image/'));
  const { width, height } = parseDims(payload.resolution, payload.ratio);

  const ep = payload.kind === 'video'
    ? (entry.videoEndpoint || provider.customVideoEndpoint || '/v1/videos')
    : (provider.customImageEndpoint || '/v1/images');
  const tmpl = payload.kind === 'video'
    ? (provider.customVideoBodyTemplate || '{"model":"{{MODEL}}","prompt":"{{PROMPT}}","aspect_ratio":"{{RATIO}}","duration":{{DURATION}}}')
    : (provider.customImageBodyTemplate || '{"model":"{{MODEL}}","prompt":"{{PROMPT}}","width":{{WIDTH}},"height":{{HEIGHT}}}');

  const vars = {
    MODEL: entry.id,
    PROMPT: payload.prompt,
    NEGATIVE: payload.negative || '',
    WIDTH: String(width),
    HEIGHT: String(height),
    RATIO: payload.ratio || '16:9',
    DURATION: String(Math.round(payload.videoDurationSec || 5)),
    REF_IMAGE_1_DATAURL: imageRefs[0]?.dataUrl || '',
    REF_IMAGE_2_DATAURL: imageRefs[1]?.dataUrl || '',
    REF_IMAGE_1_B64: imageRefs[0]?.base64 || ''
  };
  let rendered = tmpl;
  for (const [k, v] of Object.entries(vars)) {
    const safeVal = JSON.stringify(v).slice(1, -1);
    rendered = rendered.replaceAll(`{{${k}}}`, safeVal);
  }

  onProgress('提交自定义接口…', 18);
  const sub = await fetch(joinUrl(provider.baseUrl, ep), { method: 'POST', headers, body: rendered, signal });
  const subJson = await sub.json().catch(() => ({}));
  if (!sub.ok) throw new Error(subJson?.error?.message || subJson?.message || `自定义接口失败 (HTTP ${sub.status})`);
  const immediate = findMediaInObject(subJson);
  if (immediate) return materializeMedia(immediate, payload.kind, {}, signal);

  const taskId = subJson.id || subJson.task_id || subJson.data?.id || subJson.data?.task_id;
  const pollTmpl = entry.pollEndpoint || provider.customPollEndpoint;
  if (!taskId || !pollTmpl) throw new Error('自定义接口未返回结果媒体或轮询任务 ID');

  const pollUrl = joinUrl(provider.baseUrl, pollTmpl.replace('{{TASK_ID}}', encodeURIComponent(taskId)));
  for (let i = 0; i < 180; i++) {
    await sleep(3000, signal);
    const pr = await fetch(pollUrl, { headers, signal });
    const pj = await pr.json().catch(() => ({}));
    onProgress('等待自定义接口结果…', Math.min(92, 25 + i * 2));
    const found = findMediaInObject(pj);
    if (found) return materializeMedia(found, payload.kind, {}, signal);
    const st = String(pj.status || pj.state || pj.data?.status || '').toLowerCase();
    if (['failed', 'error', 'cancelled'].includes(st)) throw new Error(pj.error || pj.message || '任务失败');
  }
  throw new Error('自定义接口轮询超时');
}

async function runComfyUI(comfy, payload, onProgress, signal) {
  const baseUrl = trimSlash(comfy.url || 'http://127.0.0.1:8188');
  const rawWorkflow = payload.kind === 'video' ? comfy.videoWorkflowJson : comfy.imageWorkflowJson;
  if (!rawWorkflow?.trim()) throw new Error(`请在「模型与接入」中配置 ComfyUI ${payload.kind === 'video' ? '视频' : '生图'} API Workflow JSON`);

  const refs = await loadRefData(payload.references);
  const uploadedNames = [];
  for (const r of refs.slice(0, 4)) {
    const form = new FormData();
    form.append('image', new Blob([r.buffer], { type: r.mime }), r.fileName);
    const upRes = await fetch(`${baseUrl}/upload/image`, { method: 'POST', body: form, signal });
    const upJson = await upRes.json().catch(() => ({}));
    if (upRes.ok && upJson.name) uploadedNames.push(upJson.name);
  }

  const { width, height } = parseDims(payload.resolution, payload.ratio);
  const seed = payload.seed && payload.seed >= 0 ? payload.seed : Math.floor(Math.random() * 2147483647);
  const vars = {
    PROMPT: payload.prompt,
    NEGATIVE: payload.negative || '',
    SEED: String(seed),
    STEPS: String(payload.steps || 20),
    CFG: String(payload.cfg || 4.5),
    WIDTH: String(width),
    HEIGHT: String(height),
    FRAMES: String(payload.frames || Math.round((payload.videoDurationSec || 5) * 24)),
    REF_IMAGE_1: uploadedNames[0] || '',
    REF_IMAGE_2: uploadedNames[1] || ''
  };
  let wfStr = rawWorkflow;
  for (const [k, v] of Object.entries(vars)) {
    wfStr = wfStr.replaceAll(`{{${k}}}`, JSON.stringify(v).slice(1, -1));
  }
  const promptObj = JSON.parse(wfStr);

  onProgress('提交 ComfyUI 工作流…', 15);
  const sub = await fetch(`${baseUrl}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: promptObj }),
    signal
  });
  const subJson = await sub.json().catch(() => ({}));
  if (!sub.ok || !subJson.prompt_id) throw new Error(subJson.error?.message || `ComfyUI 提交失败 (HTTP ${sub.status})`);
  const promptId = subJson.prompt_id;

  for (let i = 0; i < 240; i++) {
    await sleep(2500, signal);
    const hr = await fetch(`${baseUrl}/history/${encodeURIComponent(promptId)}`, { signal });
    const hj = await hr.json().catch(() => ({}));
    const rec = hj[promptId];
    onProgress('ComfyUI 渲染中…', Math.min(92, 20 + i * 2));
    if (rec?.outputs) {
      for (const out of Object.values(rec.outputs)) {
        const media = (out.gifs || out.videos || out.images || [])[0];
        if (media?.filename) {
          const viewUrl = `${baseUrl}/view?filename=${encodeURIComponent(media.filename)}&subfolder=${encodeURIComponent(media.subfolder || '')}&type=${encodeURIComponent(media.type || 'output')}`;
          return materializeMedia({ url: viewUrl }, payload.kind, {}, signal);
        }
      }
      throw new Error('ComfyUI 执行完成但未产生媒体输出');
    }
  }
  throw new Error('ComfyUI 执行超时');
}

export async function executeGeneration(rawPayload, onProgress, signal) {
  const payload = {
    ...rawPayload,
    prompt: enforceRatioInPrompt(rawPayload.prompt, rawPayload.ratio, rawPayload.kind)
  };
  const target = await resolveExecutionTarget(payload.model, payload.kind);
  if (target.type === 'comfyui') {
    return runComfyUI(target.settings, payload, onProgress, signal);
  }
  const { provider, entry } = target;
  switch (provider.protocol) {
    case 'openai-compat':
      return runOpenAICompat(provider, entry, payload, onProgress, signal);
    case 'volcengine-ark':
      return runVolcengineArk(provider, entry, payload, onProgress, signal);
    case 'gemini':
      return runGemini(provider, entry, payload, onProgress, signal);
    case 'kling':
      return runKling(provider, entry, payload, onProgress, signal);
    case 'minimax':
      return runMinimax(provider, entry, payload, onProgress, signal);
    case 'dashscope':
      return runDashscope(provider, entry, payload, onProgress, signal);
    case 'fal':
      return runFal(provider, entry, payload, onProgress, signal);
    case 'custom-http':
      return runCustomHttp(provider, entry, payload, onProgress, signal);
    default:
      throw new Error(`不支持的云端协议: ${provider.protocol}`);
  }
}
