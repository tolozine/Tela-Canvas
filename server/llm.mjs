import { loadAgentConfigRaw, loadSettingsRaw } from './storage.mjs';

function trimSlash(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function joinUrl(base, ep) {
  const b = trimSlash(base);
  const e = String(ep || '').replace(/^\/+/, '');
  return `${b}/${e}`;
}

export async function discoverLocalModels() {
  const found = [];
  const probes = [
    { url: 'http://127.0.0.1:1234/v1/models', group: '本机 LM Studio', prefix: 'lms:' },
    { url: 'http://127.0.0.1:11434/v1/models', group: '本机 Ollama', prefix: 'ollama:' }
  ];
  await Promise.all(
    probes.map(async (p) => {
      try {
        const res = await fetch(p.url, { signal: AbortSignal.timeout(1500) });
        if (!res.ok) return;
        const json = await res.json();
        for (const m of json.data || []) {
          if (!m?.id) continue;
          found.push({
            id: `${p.prefix}${m.id}`,
            key: m.id,
            name: m.id,
            group: p.group,
            local: true,
            type: 'lms',
            vision: /vl|vision|llava|gemma-3|qwen2\.5-vl|qwen3/i.test(m.id)
          });
        }
      } catch {
        // local server not running
      }
    })
  );
  return found;
}

export async function resolveProfileCreds(profile) {
  const settings = await loadSettingsRaw();
  const agentCfg = await loadAgentConfigRaw();
  if (profile.sourceId) {
    const src = (settings.cloudProviders || []).find((p) => p.id === profile.sourceId);
    if (!src) throw new Error('关联的云端平台已删除，请重新配置对话服务');
    return {
      type: src.protocol === 'gemini' ? 'gemini' : 'chat',
      baseUrl: src.baseUrl,
      apiKey: src.apiKey || '',
      name: profile.name || src.name
    };
  }
  const stored = (agentCfg.profiles || []).find((p) => p.id === profile.id);
  const apiKey = profile.clearKey ? '' : (profile.apiKey || stored?.apiKey || '');
  return {
    type: profile.type || 'chat',
    baseUrl: profile.baseUrl || '',
    apiKey,
    name: profile.name || '对话服务'
  };
}

export async function discoverProfileModels(profile) {
  const creds = await resolveProfileCreds(profile);
  if (!creds.baseUrl) throw new Error('请先填写接口根地址');

  if (creds.type === 'gemini') {
    const u = new URL(joinUrl(creds.baseUrl, '/models'));
    if (creds.apiKey) u.searchParams.set('key', creds.apiKey);
    const res = await fetch(u, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`拉取模型失败 (HTTP ${res.status})`);
    const json = await res.json();
    return (json.models || [])
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((id) => id && /gemini/i.test(id))
      .map((id) => ({ id, name: id, vision: true }));
  }

  if (creds.type === 'anthropic') {
    const res = await fetch(joinUrl(creds.baseUrl, '/models'), {
      headers: {
        ...(creds.apiKey ? { 'x-api-key': creds.apiKey } : {}),
        'anthropic-version': '2023-06-01'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`拉取 Anthropic 模型失败 (HTTP ${res.status})`);
    const json = await res.json();
    return (json.data || []).map((m) => ({ id: m.id, name: m.display_name || m.id, vision: true }));
  }

  // OpenAI chat / responses
  const res = await fetch(joinUrl(creds.baseUrl, '/models'), {
    headers: creds.apiKey ? { Authorization: `Bearer ${creds.apiKey}` } : {},
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    if (res.status === 404 || /serves\s+\/v1\//i.test(bodyText)) {
      throw new Error('该中转服务未提供 /v1/models 模型列表接口，无需拉取——请直接点击右侧「手动输入」填写模型 ID 并保存即可。');
    }
    throw new Error(`拉取模型失败 (HTTP ${res.status})${bodyText ? ': ' + bodyText.slice(0, 160) : ''}`);
  }
  const json = await res.json();
  return (json.data || [])
    .map((m) => m.id)
    .filter(Boolean)
    .slice(0, 150)
    .map((id) => ({ id, name: id, vision: /4o|gpt-5|vision|vl|gemini|claude|o3|o4/i.test(id) }));
}

export async function resolveLlmEndpoint(modelId) {
  const agentCfg = await loadAgentConfigRaw();
  const targetId = modelId || agentCfg.prefs.model;
  if (!targetId) throw new Error('请先在画布助手设置中配置一个对话模型');

  if (targetId.startsWith('lms:')) {
    return {
      type: 'chat',
      baseUrl: 'http://127.0.0.1:1234/v1',
      apiKey: '',
      model: targetId.slice(4),
      local: true,
      name: targetId.slice(4)
    };
  }
  if (targetId.startsWith('ollama:')) {
    return {
      type: 'chat',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: targetId.slice(7),
      local: true,
      name: targetId.slice(7)
    };
  }
  if (targetId.startsWith('api:')) {
    const rest = targetId.slice(4);
    const sep = rest.indexOf(':');
    const profileId = sep > 0 ? rest.slice(0, sep) : '';
    const rawModel = sep > 0 ? rest.slice(sep + 1) : rest;
    const profile = (agentCfg.profiles || []).find((p) => p.id === profileId);
    if (!profile) throw new Error('所选对话服务已不存在，请重新选择模型');
    const creds = await resolveProfileCreds(profile);
    const spec = (profile.models || []).find((m) => m.id === rawModel);
    return {
      type: creds.type,
      baseUrl: creds.baseUrl,
      apiKey: creds.apiKey,
      model: rawModel,
      local: /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(creds.baseUrl),
      name: spec?.name || rawModel
    };
  }
  throw new Error(`无法识别的对话模型: ${targetId}`);
}

/**
 * Call LLM with messages: [{ role: 'system'|'user'|'assistant', text: string, images?: [{mime, base64, dataUrl}] }]
 */
export async function callLlm({ modelId, messages, onDelta, signal }) {
  const ep = await resolveLlmEndpoint(modelId);

  if (ep.type === 'gemini') {
    const systemText = messages.filter((m) => m.role === 'system').map((m) => m.text).join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        const parts = [{ text: m.text || '' }];
        for (const img of m.images || []) {
          parts.push({ inlineData: { mimeType: img.mime, data: img.base64 } });
        }
        return { role: m.role === 'assistant' ? 'model' : 'user', parts };
      });
    const geminiBase = ep.baseUrl.replace(/\/v1\/?$/, '/v1beta');
    const encodedModel = ep.model.split('/').map(encodeURIComponent).join('/');
    const url = new URL(joinUrl(geminiBase, `/models/${encodedModel}:generateContent`));
    if (ep.apiKey) url.searchParams.set('key', ep.apiKey);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
        contents
      }),
      signal
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || `Gemini 对话失败 (HTTP ${res.status})`);
    const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    if (onDelta && text) onDelta(text);
    return { text, modelName: ep.name };
  }

  if (ep.type === 'anthropic') {
    const systemText = messages.filter((m) => m.role === 'system').map((m) => m.text).join('\n\n');
    const anthropicMessages = messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        const content = [];
        for (const img of m.images || []) {
          content.push({ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.base64 } });
        }
        content.push({ type: 'text', text: m.text || '' });
        return { role: m.role, content };
      });
    const res = await fetch(joinUrl(ep.baseUrl, '/messages'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(ep.apiKey ? { 'x-api-key': ep.apiKey } : {})
      },
      body: JSON.stringify({
        model: ep.model,
        max_tokens: 4096,
        ...(systemText ? { system: systemText } : {}),
        messages: anthropicMessages
      }),
      signal
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || `Anthropic 对话失败 (HTTP ${res.status})`);
    const text = (json.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (onDelta && text) onDelta(text);
    return { text, modelName: ep.name };
  }

  if (ep.type === 'responses') {
    const input = messages.map((m) => ({
      role: m.role,
      content: [
        { type: 'input_text', text: m.text || '' },
        ...(m.images || []).map((img) => ({ type: 'input_image', image_url: img.dataUrl }))
      ]
    }));
    const res = await fetch(joinUrl(ep.baseUrl, '/responses'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ep.apiKey ? { Authorization: `Bearer ${ep.apiKey}` } : {})
      },
      body: JSON.stringify({ model: ep.model, input }),
      signal
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || `Responses 接口失败 (HTTP ${res.status})`);
    const text =
      json.output_text ||
      (json.output || [])
        .flatMap((o) => o.content || [])
        .map((c) => c.text || '')
        .join('');
    if (onDelta && text) onDelta(text);
    return { text, modelName: ep.name };
  }

  // OpenAI-compatible /chat/completions (supports SSE streaming)
  const oaiMessages = messages.map((m) => {
    if (m.images?.length) {
      return {
        role: m.role,
        content: [
          { type: 'text', text: m.text || '' },
          ...m.images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } }))
        ]
      };
    }
    return { role: m.role, content: m.text || '' };
  });

  const wantStream = Boolean(onDelta);
  const res = await fetch(joinUrl(ep.baseUrl, '/chat/completions'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(ep.apiKey ? { Authorization: `Bearer ${ep.apiKey}` } : {})
    },
    body: JSON.stringify({ model: ep.model, messages: oaiMessages, stream: wantStream }),
    signal
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let msg = errText;
    try {
      const parsed = JSON.parse(errText);
      msg = parsed?.error?.message || parsed?.message || errText;
    } catch {
      // keep raw
    }
    throw new Error(msg || `对话接口失败 (HTTP ${res.status})`);
  }

  const ct = res.headers.get('content-type') || '';
  if (wantStream && ct.includes('text/event-stream') && res.body) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    let full = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (value) {
        buf += value;
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) {
              full += delta;
              onDelta(full);
            }
          } catch {
            // ignore non-json chunks
          }
        }
      }
      if (done) break;
    }
    return { text: full, modelName: ep.name };
  }

  const json = await res.json();
  const text = json.choices?.[0]?.message?.content || '';
  if (onDelta && text) onDelta(text);
  return { text, modelName: ep.name };
}
