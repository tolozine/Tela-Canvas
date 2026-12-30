import React, { useEffect, useState } from 'react';
import {
  X, CheckCircle2, AlertCircle, Cpu, Workflow, Cloud, Save,
  Plus, Trash2, Sparkles, Film, RefreshCw, ChevronDown, Sliders,
  MessageSquare, Check, Eye
} from 'lucide-react';
import type { AppSettings, CloudModelEntry, CloudProtocol, CloudProvider } from '../types';
import type { Config as AgentConfig, ModelSpec, Prefs as AgentPrefs, Profile as AgentProfile, Protocol as AgentProtocol } from '../agent/types';
import { agentApi, errorText } from '../agent/api';
import { api } from '../api';
import { CLOUD_PRESETS, PROTOCOL_LABELS } from '../utils/cloudPresets';

const CHAT_PROTOCOLS: Record<AgentProtocol, string> = {
  chat: 'OpenAI 兼容 · Chat Completions',
  responses: 'OpenAI · Responses',
  gemini: 'Google Gemini · GenerateContent',
  anthropic: 'Anthropic · Messages'
};

const CHAT_BASE_PLACEHOLDERS: Record<AgentProtocol, string> = {
  chat: 'https://api.openai.com/v1 或 http://127.0.0.1:11434/v1',
  responses: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1'
};

export type SettingsTab = 'cloud' | 'chat' | 'comfyui' | 'tela';

interface Props {
  settings: AppSettings;
  initialTab?: SettingsTab;
  onSave: (next: AppSettings) => Promise<void>;
  onClose: () => void;
}

export const SettingsModal: React.FC<Props> = ({ settings, initialTab = 'cloud', onSave, onClose }) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<AppSettings>(() => structuredClone(settings));
  const [selectedProvId, setSelectedProvId] = useState<string>(
    () => settings.cloudProviders?.[0]?.id || ''
  );
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [expandedModelIdx, setExpandedModelIdx] = useState<number | null>(null);
  const [showAdvancedAuth, setShowAdvancedAuth] = useState(false);
  const [saving, setSaving] = useState(false);

  // Unified Chat / LLM model configuration (synced with Canvas Assistant & Ad Assistant)
  const [chatConfig, setChatConfig] = useState<AgentConfig | null>(null);
  const [chatProfiles, setChatProfiles] = useState<AgentProfile[]>([]);
  const [chatPrefs, setChatPrefs] = useState<AgentPrefs | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<string>('');
  const [chatAddOpen, setChatAddOpen] = useState(false);
  const [chatDiscovering, setChatDiscovering] = useState(false);
  const [chatDiscovered, setChatDiscovered] = useState<ModelSpec[]>([]);
  const [chatFilter, setChatFilter] = useState('');
  const [chatRefreshingLocal, setChatRefreshingLocal] = useState(false);
  const [chatDirty, setChatDirty] = useState(false);

  const loadChatConfig = async (refreshLocal = false) => {
    if (refreshLocal) setChatRefreshingLocal(true);
    try {
      const cfg = await agentApi.config(refreshLocal);
      setChatConfig(cfg);
      if (!refreshLocal) {
        setChatProfiles(cfg.profiles || []);
        setChatPrefs(cfg.prefs);
        setSelectedChatId((prev) => prev || cfg.profiles?.[0]?.id || '');
      }
    } catch (e) {
      if (refreshLocal) setTestMsg({ ok: false, text: errorText(e) });
    } finally {
      if (refreshLocal) setChatRefreshingLocal(false);
    }
  };

  useEffect(() => {
    void loadChatConfig(false);
  }, []);

  const activeChatProfile = chatProfiles.find((p) => p.id === selectedChatId) || chatProfiles[0] || null;
  const localChatModels = (chatConfig?.models || []).filter((m) => m.local);
  const totalChatModels =
    chatProfiles.reduce((sum, p) => sum + p.models.filter((m) => m.id.trim()).length, 0) + localChatModels.length;

  const updateChatProfile = (id: string, patch: Partial<AgentProfile>) => {
    setChatDirty(true);
    setChatProfiles((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addChatProfile = (kind: string) => {
    const src = chatConfig?.sources.find((s) => kind === 'linked-' + s.id);
    const type = (src?.type || kind) as AgentProtocol;
    const created: AgentProfile = {
      id: crypto.randomUUID(),
      type,
      name: src?.name || (type === 'chat' ? 'OpenAI 兼容对话' : type === 'gemini' ? 'Google Gemini' : type === 'anthropic' ? 'Anthropic Claude' : 'OpenAI Responses'),
      sourceId: src?.id,
      baseUrl: src?.baseUrl || '',
      apiKey: '',
      models: []
    };
    setChatDirty(true);
    setChatProfiles((prev) => [...prev, created]);
    setSelectedChatId(created.id);
    setChatAddOpen(false);
    setChatDiscovered([]);
    setTestMsg(null);
  };

  const removeChatProfile = (id: string) => {
    setChatDirty(true);
    setChatProfiles((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (selectedChatId === id) setSelectedChatId(next[0]?.id || '');
      return next;
    });
    setChatDiscovered([]);
    setTestMsg(null);
  };

  const setDefaultChatModel = (modelId: string) => {
    setChatDirty(true);
    setChatPrefs((prev) => (prev ? { ...prev, model: modelId, vision: false, effort: 'default' } : prev));
  };

  const discoverChatModels = async (profile: AgentProfile) => {
    setTestMsg(null);
    setChatDiscovered([]);
    setChatFilter('');
    setChatDiscovering(true);
    try {
      const { models } = await agentApi.discover(profile);
      setChatDiscovered(models);
      setTestMsg({
        ok: true,
        text: models.length ? `连接成功，发现 ${models.length} 个对话模型，点击下方标签可快速添加` : '服务可达但未返回模型列表，请点击「手动添加模型」输入模型 ID'
      });
    } catch (e) {
      setTestMsg({ ok: false, text: errorText(e) });
    } finally {
      setChatDiscovering(false);
    }
  };

  const providers = draft.cloudProviders || [];
  const activeProvider = providers.find((p) => p.id === selectedProvId) || providers[0] || null;

  const updateProvider = (id: string, patch: Partial<CloudProvider>) => {
    setDraft((prev) => ({
      ...prev,
      cloudProviders: prev.cloudProviders.map((p) => (p.id === id ? { ...p, ...patch } : p))
    }));
  };

  const addProviderFromPreset = (presetKey: string) => {
    const preset = CLOUD_PRESETS.find((p) => p.key === presetKey);
    if (!preset) return;
    const created = preset.factory();
    setDraft((prev) => ({ ...prev, cloudProviders: [...prev.cloudProviders, created] }));
    setSelectedProvId(created.id);
    setPresetMenuOpen(false);
    setTestMsg(null);
    setDiscovered([]);
    setExpandedModelIdx(null);
  };

  const removeProvider = (id: string) => {
    setDraft((prev) => {
      const remaining = prev.cloudProviders.filter((p) => p.id !== id);
      if (selectedProvId === id) setSelectedProvId(remaining[0]?.id || '');
      return { ...prev, cloudProviders: remaining };
    });
    setTestMsg(null);
    setDiscovered([]);
  };

  const updateModel = (provId: string, idx: number, patch: Partial<CloudModelEntry>) => {
    const prov = providers.find((p) => p.id === provId);
    if (!prov) return;
    const nextModels = prov.models.map((m, i) => (i === idx ? { ...m, ...patch } : m));
    updateProvider(provId, { models: nextModels });
  };

  const addModelRow = (provId: string, kind: 'image' | 'video', modelId = '') => {
    const prov = providers.find((p) => p.id === provId);
    if (!prov) return;
    const entry: CloudModelEntry = {
      id: modelId,
      label: '',
      kind,
      imageMode: 'images-api',
      videoEndpoint: kind === 'video' && prov.protocol === 'openai-compat' ? '/videos' : '',
      pollEndpoint: kind === 'video' && prov.protocol === 'openai-compat' ? '/videos/{{TASK_ID}}' : ''
    };
    updateProvider(provId, { models: [...prov.models, entry] });
  };

  const removeModelRow = (provId: string, idx: number) => {
    const prov = providers.find((p) => p.id === provId);
    if (!prov) return;
    updateProvider(provId, { models: prov.models.filter((_, i) => i !== idx) });
    if (expandedModelIdx === idx) setExpandedModelIdx(null);
  };

  const runTest = async (providerType: 'tela' | 'comfyui' | 'cloud', payload?: unknown) => {
    setTestMsg(null);
    setDiscovered([]);
    setTesting(true);
    try {
      const cfg = providerType === 'cloud' ? payload : draft[providerType];
      const res = await api.testProvider(providerType, cfg);
      setTestMsg({ ok: res.ok, text: res.message });
      if (res.discoveredModels && res.discoveredModels.length > 0) {
        setDiscovered(res.discoveredModels);
      }
    } catch (e) {
      setTestMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setTestMsg(null);
    try {
      await onSave(draft);
      if (chatConfig && chatPrefs && chatDirty) {
        const cleanedProfiles = chatProfiles.map((p) => ({
          ...p,
          models: p.models.filter((m) => m.id.trim())
        }));
        const firstApiModel = cleanedProfiles
          .flatMap((p) => p.models.map((m) => `api:${p.id}:${m.id.trim()}`))[0];
        const stillValid =
          !chatPrefs.model ||
          !chatPrefs.model.startsWith('api:') ||
          cleanedProfiles.some((p) => p.models.some((m) => `api:${p.id}:${m.id.trim()}` === chatPrefs.model));
        const nextPrefs: AgentPrefs = {
          ...chatPrefs,
          model: stillValid
            ? (chatPrefs.model || firstApiModel || localChatModels[0]?.id || '')
            : (firstApiModel || localChatModels[0]?.id || '')
        };
        await agentApi.save({ prefs: nextPrefs, profiles: cleanedProfiles });
        window.dispatchEvent(new CustomEvent('tela-agent-config-updated'));
      }
      onClose();
    } catch (e) {
      setTestMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  const enabledCloudCount = providers.filter((p) => p.enabled).length;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 backdrop-blur-xs p-4" onClick={onClose}>
      <div
        className="w-full max-w-4xl rounded-3xl border overflow-hidden flex flex-col max-h-[88vh]"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', boxShadow: 'var(--float-shadow)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <h2 className="text-base font-semibold">模型与平台接入</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              统一管理云端生图/视频模型、AI 对话与修改助手模型、本地 ComfyUI 与本地 Tela 引擎
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/8" title="关闭">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 px-6 pt-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
          {[
            {
              id: 'cloud' as const,
              label: `云端生图 / 视频 API (${enabledCloudCount}/${providers.length})`,
              icon: <Cloud className="w-3.5 h-3.5" />
            },
            {
              id: 'chat' as const,
              label: `对话模型 · AI 助手 (${totalChatModels})`,
              icon: <MessageSquare className="w-3.5 h-3.5" />
            },
            { id: 'comfyui' as const, label: '本地 ComfyUI', icon: <Workflow className="w-3.5 h-3.5" /> },
            { id: 'tela' as const, label: '本地 Tela', icon: <Cpu className="w-3.5 h-3.5" /> }
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => { setTab(t.id); setTestMsg(null); setDiscovered([]); setChatDiscovered([]); }}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 -mb-px transition-colors"
              style={{
                borderColor: tab === t.id ? 'var(--brand)' : 'transparent',
                color: tab === t.id ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto text-xs">
          {tab === 'tela' && (
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span style={{ color: 'var(--text-secondary)' }}>显存上限 (--vram-budget)</span>
                  <select
                    value={draft.tela.vramBudget}
                    onChange={(e) => setDraft({ ...draft, tela: { ...draft.tela, vramBudget: e.target.value } })}
                    className="w-full px-3 py-2 rounded-xl border outline-none"
                    style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  >
                    {['12gb', '10gb', '8gb', '6gb', '4gb'].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--text-secondary)' }}>默认采样器</span>
                  <select
                    value={draft.tela.defaultSampler}
                    onChange={(e) => setDraft({ ...draft, tela: { ...draft.tela, defaultSampler: e.target.value } })}
                    className="w-full px-3 py-2 rounded-xl border outline-none"
                    style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  >
                    {['euler', 'dpmpp_2m', 'res_multistep', 'er_sde'].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--text-secondary)' }}>默认步数</span>
                  <input
                    type="number"
                    value={draft.tela.defaultSteps}
                    onChange={(e) => setDraft({ ...draft, tela: { ...draft.tela, defaultSteps: Number(e.target.value) || 25 } })}
                    className="w-full px-3 py-2 rounded-xl border outline-none"
                    style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--text-secondary)' }}>默认 CFG</span>
                  <input
                    type="number"
                    step="0.5"
                    value={draft.tela.defaultCfg}
                    onChange={(e) => setDraft({ ...draft, tela: { ...draft.tela, defaultCfg: Number(e.target.value) || 4.5 } })}
                    className="w-full px-3 py-2 rounded-xl border outline-none"
                    style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span style={{ color: 'var(--text-secondary)' }}>默认负向提示词</span>
                <input
                  value={draft.tela.defaultNegative}
                  onChange={(e) => setDraft({ ...draft, tela: { ...draft.tela, defaultNegative: e.target.value } })}
                  className="w-full px-3 py-2 rounded-xl border outline-none"
                  style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                />
              </label>
              <button
                onClick={() => runTest('tela')}
                disabled={testing}
                className="px-3 py-1.5 rounded-xl border font-medium hover:bg-black/5 dark:hover:bg-white/8"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                检测本地 Tela 环境与权重
              </button>
            </div>
          )}

          {tab === 'comfyui' && (
            <div className="p-6 space-y-4">
              <label className="flex items-center gap-2 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={draft.comfyui.enabled}
                  onChange={(e) => setDraft({ ...draft, comfyui: { ...draft.comfyui, enabled: e.target.checked } })}
                />
                在节点模型下拉框中启用本地 ComfyUI
              </label>
              <label className="block space-y-1">
                <span style={{ color: 'var(--text-secondary)' }}>ComfyUI 服务地址</span>
                <div className="flex gap-2">
                  <input
                    value={draft.comfyui.url}
                    onChange={(e) => setDraft({ ...draft, comfyui: { ...draft.comfyui, url: e.target.value } })}
                    placeholder="http://127.0.0.1:8188"
                    className="flex-1 px-3 py-2 rounded-xl border outline-none"
                    style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                  <button
                    onClick={() => runTest('comfyui')}
                    disabled={testing}
                    className="px-3 py-2 rounded-xl border font-medium hover:bg-black/5 dark:hover:bg-white/8"
                    style={{ borderColor: 'var(--border-strong)' }}
                  >
                    测试连接
                  </button>
                </div>
              </label>
              <label className="block space-y-1">
                <span style={{ color: 'var(--text-secondary)' }}>
                  生图 API Workflow JSON（支持 {'{{PROMPT}} {{NEGATIVE}} {{SEED}} {{STEPS}} {{CFG}} {{WIDTH}} {{HEIGHT}} {{REF_IMAGE_1}}'}）
                </span>
                <textarea
                  rows={5}
                  value={draft.comfyui.imageWorkflowJson}
                  onChange={(e) => setDraft({ ...draft, comfyui: { ...draft.comfyui, imageWorkflowJson: e.target.value } })}
                  placeholder="从 ComfyUI 导出「Save (API Format)」粘贴到这里…"
                  className="w-full px-3 py-2 rounded-xl border outline-none font-mono text-[11px]"
                  style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: 'var(--text-secondary)' }}>生视频 API Workflow JSON（额外支持 {'{{FRAMES}}'}）</span>
                <textarea
                  rows={4}
                  value={draft.comfyui.videoWorkflowJson}
                  onChange={(e) => setDraft({ ...draft, comfyui: { ...draft.comfyui, videoWorkflowJson: e.target.value } })}
                  placeholder="可选，粘贴视频工作流 API JSON…"
                  className="w-full px-3 py-2 rounded-xl border outline-none font-mono text-[11px]"
                  style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                />
              </label>
            </div>
          )}

          {tab === 'cloud' && (
            <div className="flex min-h-[440px] max-h-[58vh]">
              {/* Left Platform List */}
              <div className="w-60 shrink-0 border-r flex flex-col" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface-soft)' }}>
                <div className="p-3 border-b relative" style={{ borderColor: 'var(--border-subtle)' }}>
                  <button
                    onClick={() => setPresetMenuOpen((v) => !v)}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-transform active:scale-98"
                    style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    <Plus className="w-3.5 h-3.5" /> 添加云端平台 <ChevronDown className="w-3.5 h-3.5 opacity-75" />
                  </button>
                  {presetMenuOpen && (
                    <div
                      className="absolute left-3 right-3 top-13 z-40 rounded-2xl border p-1.5 space-y-0.5 max-h-80 overflow-y-auto"
                      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', boxShadow: 'var(--float-shadow)' }}
                    >
                      {CLOUD_PRESETS.map((preset) => (
                        <button
                          key={preset.key}
                          onClick={() => addProviderFromPreset(preset.key)}
                          className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/8 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-[11px] truncate">{preset.name}</span>
                            <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-md bg-sky-500/12 text-sky-600 dark:text-sky-400">
                              {preset.badge}
                            </span>
                          </div>
                          <div className="text-[10px] mt-0.5 line-clamp-2 leading-snug" style={{ color: 'var(--text-muted)' }}>
                            {preset.desc}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-1">
                  {providers.map((p) => {
                    const imgCount = p.models.filter((m) => m.kind === 'image').length;
                    const vidCount = p.models.filter((m) => m.kind === 'video').length;
                    const selected = activeProvider?.id === p.id;
                    return (
                      <div
                        key={p.id}
                        onClick={() => {
                          setSelectedProvId(p.id);
                          setTestMsg(null);
                          setDiscovered([]);
                          setExpandedModelIdx(null);
                        }}
                        className="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl cursor-pointer border transition-colors"
                        style={{
                          background: selected ? 'var(--bg-surface)' : 'transparent',
                          borderColor: selected ? 'var(--brand)' : 'transparent'
                        }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${p.enabled ? 'bg-emerald-500' : 'bg-slate-400/50'}`} />
                            <span className="font-semibold text-xs truncate">{p.name}</span>
                          </div>
                          <div className="text-[10px] mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                            <span>{PROTOCOL_LABELS[p.protocol] || p.protocol}</span>
                            <span>·</span>
                            <span>图 {imgCount} / 视 {vidCount}</span>
                          </div>
                        </div>
                        <button
                          onClick={(e) => { e.stopPropagation(); removeProvider(p.id); }}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded-lg hover:bg-red-500/15 hover:text-red-500"
                          title="移除平台"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                  {providers.length === 0 && (
                    <div className="text-center py-10 px-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      点击上方「添加云端平台」接入火山方舟、可灵、Gemini、海螺、中转站或自定义接口
                    </div>
                  )}
                </div>
              </div>

              {/* Right Platform Editor */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {activeProvider ? (
                  <>
                    <div className="flex items-center justify-between gap-3 pb-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                      <label className="flex items-center gap-2 cursor-pointer font-semibold text-xs">
                        <input
                          type="checkbox"
                          checked={activeProvider.enabled}
                          onChange={(e) => updateProvider(activeProvider.id, { enabled: e.target.checked })}
                        />
                        启用「{activeProvider.name}」并同步到画布模型下拉框
                      </label>
                      <button
                        onClick={() => runTest('cloud', activeProvider)}
                        disabled={testing}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-medium hover:bg-black/5 dark:hover:bg-white/8 disabled:opacity-50"
                        style={{ borderColor: 'var(--border-strong)' }}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                        {activeProvider.protocol === 'openai-compat' || activeProvider.protocol === 'gemini' ? '测试并拉取模型' : '测试连接'}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span style={{ color: 'var(--text-secondary)' }}>平台显示名称</span>
                        <input
                          value={activeProvider.name}
                          onChange={(e) => updateProvider(activeProvider.id, { name: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border outline-none"
                          style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        />
                      </label>
                      <label className="space-y-1">
                        <span style={{ color: 'var(--text-secondary)' }}>接口协议</span>
                        <select
                          value={activeProvider.protocol}
                          onChange={(e) => updateProvider(activeProvider.id, { protocol: e.target.value as CloudProtocol })}
                          className="w-full px-3 py-2 rounded-xl border outline-none"
                          style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        >
                          {(Object.keys(PROTOCOL_LABELS) as CloudProtocol[]).map((k) => (
                            <option key={k} value={k}>{PROTOCOL_LABELS[k]}</option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <span style={{ color: 'var(--text-secondary)' }}>Base URL（支持官方地址或第三方聚合反代地址）</span>
                      <input
                        value={activeProvider.baseUrl}
                        onChange={(e) => updateProvider(activeProvider.id, { baseUrl: e.target.value })}
                        placeholder="https://..."
                        className="w-full px-3 py-2 rounded-xl border outline-none font-mono text-[11px]"
                        style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                      />
                    </label>

                    <div className={activeProvider.protocol === 'kling' ? 'grid grid-cols-2 gap-3' : ''}>
                      <label className="block space-y-1">
                        <span style={{ color: 'var(--text-secondary)' }}>
                          {activeProvider.protocol === 'kling' ? 'Access Key（或中转站 API Key）' : 'API Key'}
                        </span>
                        <input
                          type="password"
                          value={activeProvider.apiKey}
                          onChange={(e) => updateProvider(activeProvider.id, { apiKey: e.target.value })}
                          placeholder={activeProvider.protocol === 'kling' ? '填写 AK 或中转 Key' : 'sk-...'}
                          className="w-full px-3 py-2 rounded-xl border outline-none font-mono text-[11px]"
                          style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        />
                      </label>
                      {activeProvider.protocol === 'kling' && (
                        <label className="block space-y-1">
                          <span style={{ color: 'var(--text-secondary)' }}>Secret Key（仅可灵官方 JWT 鉴权填写，中转留空）</span>
                          <input
                            type="password"
                            value={activeProvider.secretKey || ''}
                            onChange={(e) => updateProvider(activeProvider.id, { secretKey: e.target.value })}
                            placeholder="中转站留空即可"
                            className="w-full px-3 py-2 rounded-xl border outline-none font-mono text-[11px]"
                            style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          />
                        </label>
                      )}
                    </div>

                    {/* Custom HTTP protocol template section */}
                    {activeProvider.protocol === 'custom-http' && (
                      <div className="p-3 rounded-2xl border space-y-2.5" style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}>
                        <div className="font-semibold text-[11px]">自定义接口路径与请求体 JSON 模板</div>
                        <div className="grid grid-cols-3 gap-2">
                          <label className="space-y-1">
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>生图路径</span>
                            <input
                              value={activeProvider.customImageEndpoint || ''}
                              onChange={(e) => updateProvider(activeProvider.id, { customImageEndpoint: e.target.value })}
                              placeholder="/v1/images"
                              className="w-full px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>生视频路径</span>
                            <input
                              value={activeProvider.customVideoEndpoint || ''}
                              onChange={(e) => updateProvider(activeProvider.id, { customVideoEndpoint: e.target.value })}
                              placeholder="/v1/videos"
                              className="w-full px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>轮询路径 (异步可选)</span>
                            <input
                              value={activeProvider.customPollEndpoint || ''}
                              onChange={(e) => updateProvider(activeProvider.id, { customPollEndpoint: e.target.value })}
                              placeholder="/v1/tasks/{{TASK_ID}}"
                              className="w-full px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                          </label>
                        </div>
                        <label className="block space-y-1">
                          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            生图 JSON 模板（变量 {'{{MODEL}} {{PROMPT}} {{WIDTH}} {{HEIGHT}} {{RATIO}} {{REF_IMAGE_1_DATAURL}}'}）
                          </span>
                          <textarea
                            rows={2}
                            value={activeProvider.customImageBodyTemplate || ''}
                            onChange={(e) => updateProvider(activeProvider.id, { customImageBodyTemplate: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            生视频 JSON 模板（额外支持 {'{{DURATION}} {{REF_IMAGE_2_DATAURL}} {{REF_IMAGE_1_B64}}'}）
                          </span>
                          <textarea
                            rows={2}
                            value={activeProvider.customVideoBodyTemplate || ''}
                            onChange={(e) => updateProvider(activeProvider.id, { customVideoBodyTemplate: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          />
                        </label>
                      </div>
                    )}

                    {/* Collapsible advanced auth headers */}
                    <div>
                      <button
                        onClick={() => setShowAdvancedAuth((v) => !v)}
                        className="flex items-center gap-1 text-[11px] font-medium hover:underline"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <Sliders className="w-3 h-3" /> {showAdvancedAuth ? '收起自定义鉴权头' : '展开自定义鉴权头与附加 Headers'}
                      </button>
                      {showAdvancedAuth && (
                        <div className="mt-2 grid grid-cols-2 gap-2 p-3 rounded-xl border" style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}>
                          <label className="space-y-1">
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>鉴权 Header 名称</span>
                            <input
                              value={activeProvider.authHeader || 'Authorization'}
                              onChange={(e) => updateProvider(activeProvider.id, { authHeader: e.target.value })}
                              className="w-full px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Key 前缀（如 Bearer 留空格）</span>
                            <input
                              value={activeProvider.authPrefix ?? 'Bearer '}
                              onChange={(e) => updateProvider(activeProvider.id, { authPrefix: e.target.value })}
                              className="w-full px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                          </label>
                          <label className="col-span-2 space-y-1">
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>附加请求头 JSON（可选）</span>
                            <input
                              value={activeProvider.extraHeadersJson || ''}
                              onChange={(e) => updateProvider(activeProvider.id, { extraHeadersJson: e.target.value })}
                              placeholder='{"X-Custom-Header":"value"}'
                              className="w-full px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                          </label>
                        </div>
                      )}
                    </div>

                    {/* Discovered Models quick-add pills */}
                    {discovered.length > 0 && (
                      <div className="p-3 rounded-2xl border space-y-2" style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}>
                        <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          拉取到的远端模型（点击直接加入生图或生视频清单）
                        </div>
                        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                          {discovered.map((mid) => {
                            const guessVideo = /video|sora|veo|kling|seedance|hailuo|wan.*v|runway|luma|vidu/i.test(mid);
                            return (
                              <button
                                key={mid}
                                onClick={() => addModelRow(activeProvider.id, guessVideo ? 'video' : 'image', mid)}
                                className="px-2 py-1 rounded-lg border text-[10px] font-mono hover:border-sky-500 transition-colors"
                                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                                title={`点击添加为${guessVideo ? '生视频' : '生图'}模型`}
                              >
                                + {mid}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Models Editor Table */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-xs">模型清单（区分生图与生视频，分别出现在对应节点）</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => addModelRow(activeProvider.id, 'image')}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-sky-500/12 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20"
                          >
                            <Sparkles className="w-3 h-3" /> 添加生图模型
                          </button>
                          <button
                            onClick={() => addModelRow(activeProvider.id, 'video')}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-violet-500/12 text-violet-600 dark:text-violet-400 hover:bg-violet-500/20"
                          >
                            <Film className="w-3 h-3" /> 添加视频模型
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        {activeProvider.models.map((m, idx) => (
                          <div
                            key={idx}
                            className="rounded-xl border p-2 space-y-2"
                            style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="flex items-center gap-1.5">
                              <select
                                value={m.kind}
                                onChange={(e) => updateModel(activeProvider.id, idx, { kind: e.target.value as 'image' | 'video' })}
                                className="px-2 py-1.5 rounded-lg border outline-none text-[11px] font-medium shrink-0"
                                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                              >
                                <option value="image">生图</option>
                                <option value="video">生视频</option>
                              </select>
                              <input
                                value={m.id}
                                onChange={(e) => updateModel(activeProvider.id, idx, { id: e.target.value })}
                                placeholder="模型 ID（如 gpt-image-1 / kling-v2-master）"
                                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border outline-none font-mono text-[11px]"
                                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                              />
                              <input
                                value={m.label || ''}
                                onChange={(e) => updateModel(activeProvider.id, idx, { label: e.target.value })}
                                placeholder="显示简称（可选）"
                                className="w-32 px-2.5 py-1.5 rounded-lg border outline-none text-[11px]"
                                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                              />
                              {(activeProvider.protocol === 'openai-compat' || activeProvider.protocol === 'custom-http') && (
                                <button
                                  onClick={() => setExpandedModelIdx((cur) => (cur === idx ? null : idx))}
                                  className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/8"
                                  style={{ color: expandedModelIdx === idx ? 'var(--brand)' : 'var(--text-secondary)' }}
                                  title="接口模式与路径覆写"
                                >
                                  <Sliders className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                onClick={() => removeModelRow(activeProvider.id, idx)}
                                className="p-1.5 rounded-lg hover:bg-red-500/15 hover:text-red-500"
                                title="删除模型"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {expandedModelIdx === idx && (
                              <div className="grid grid-cols-2 gap-2 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                                {m.kind === 'image' && activeProvider.protocol === 'openai-compat' && (
                                  <label className="col-span-2 flex items-center justify-between text-[11px]">
                                    <span style={{ color: 'var(--text-secondary)' }}>生图接口形式</span>
                                    <select
                                      value={m.imageMode || 'images-api'}
                                      onChange={(e) =>
                                        updateModel(activeProvider.id, idx, { imageMode: e.target.value as 'images-api' | 'chat-completions' })
                                      }
                                      className="px-2 py-1 rounded-lg border text-[11px]"
                                      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                                    >
                                      <option value="images-api">标准 /images/generations 与 /images/edits</option>
                                      <option value="chat-completions">对话生图 /chat/completions（适配 Nano-Banana 等中转）</option>
                                    </select>
                                  </label>
                                )}
                                {m.kind === 'video' && (
                                  <>
                                    <label className="space-y-0.5">
                                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>视频提交路径</span>
                                      <input
                                        value={m.videoEndpoint || ''}
                                        onChange={(e) => updateModel(activeProvider.id, idx, { videoEndpoint: e.target.value })}
                                        placeholder="/videos 或 /videos/generations"
                                        className="w-full px-2 py-1 rounded-lg border font-mono text-[11px] outline-none"
                                        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                                      />
                                    </label>
                                    <label className="space-y-0.5">
                                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>任务轮询路径</span>
                                      <input
                                        value={m.pollEndpoint || ''}
                                        onChange={(e) => updateModel(activeProvider.id, idx, { pollEndpoint: e.target.value })}
                                        placeholder="/videos/{{TASK_ID}}"
                                        className="w-full px-2 py-1 rounded-lg border font-mono text-[11px] outline-none"
                                        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                                      />
                                    </label>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    请从左侧选择一个平台或点击「添加云端平台」
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'chat' && (
            <div className="flex min-h-[440px] max-h-[58vh]">
              {/* Left Chat Service List */}
              <div className="w-60 shrink-0 border-r flex flex-col" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface-soft)' }}>
                <div className="p-3 border-b relative" style={{ borderColor: 'var(--border-subtle)' }}>
                  <button
                    onClick={() => setChatAddOpen((v) => !v)}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-transform active:scale-98"
                    style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    <Plus className="w-3.5 h-3.5" /> 添加对话服务 <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  {chatAddOpen && (
                    <div
                      className="absolute left-3 right-3 top-13 z-30 rounded-2xl border p-1.5 space-y-1 max-h-72 overflow-y-auto"
                      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', boxShadow: 'var(--float-shadow)' }}
                    >
                      {(Object.entries(CHAT_PROTOCOLS) as [AgentProtocol, string][]).map(([k, label]) => (
                        <button
                          key={k}
                          onClick={() => addChatProfile(k)}
                          className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/8"
                        >
                          <div className="font-semibold text-[11px]">{label}</div>
                          <div className="text-[10px] opacity-65 mt-0.5 truncate">{CHAT_BASE_PLACEHOLDERS[k]}</div>
                        </button>
                      ))}
                      {(chatConfig?.sources || []).length > 0 && (
                        <div className="pt-1 mt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                          <div className="px-2 py-1 text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>复用已配置云端平台</div>
                          {(chatConfig?.sources || []).map((s) => (
                            <button
                              key={s.id}
                              onClick={() => addChatProfile('linked-' + s.id)}
                              className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/8"
                            >
                              <div className="font-medium text-[11px] truncate">复用 · {s.name}</div>
                              <div className="text-[10px] opacity-60 truncate">{s.baseUrl}</div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                  {chatProfiles.length === 0 && (
                    <div className="p-4 text-center text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                      尚未添加云端对话服务。<br />用于 AI 修改助手、广告策划拆分与画布助手。
                    </div>
                  )}
                  {chatProfiles.map((p) => {
                    const active = activeChatProfile?.id === p.id;
                    const hasDefault = chatPrefs?.model?.startsWith(`api:${p.id}:`);
                    return (
                      <button
                        key={p.id}
                        onClick={() => { setSelectedChatId(p.id); setChatDiscovered([]); setTestMsg(null); }}
                        className="w-full text-left px-2.5 py-2 rounded-xl border transition-colors"
                        style={{
                          background: active ? 'var(--bg-surface)' : 'transparent',
                          borderColor: active ? 'var(--brand)' : 'transparent'
                        }}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-semibold truncate">{p.name || '未命名对话服务'}</span>
                          {hasDefault && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                              默认
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between mt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          <span className="truncate">{CHAT_PROTOCOLS[p.type] || p.type}</span>
                          <span className="shrink-0 ml-1">{p.models.length} 模型</span>
                        </div>
                      </button>
                    );
                  })}

                  {/* Local LM Studio / Ollama models */}
                  <div className="pt-2 mt-2 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="flex items-center justify-between px-1.5">
                      <span className="text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>本机 LM Studio / Ollama</span>
                      <button
                        onClick={() => void loadChatConfig(true)}
                        disabled={chatRefreshingLocal}
                        className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/8"
                        title="刷新本机对话模型"
                      >
                        <RefreshCw className={`w-3 h-3 ${chatRefreshingLocal ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                    {localChatModels.length === 0 ? (
                      <div className="px-2 py-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        未检测到本机模型
                      </div>
                    ) : (
                      localChatModels.map((m) => {
                        const isDef = chatPrefs?.model === m.id;
                        return (
                          <button
                            key={m.id}
                            onClick={() => setDefaultChatModel(m.id)}
                            className="w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg text-[11px] hover:bg-black/5 dark:hover:bg-white/8"
                          >
                            <span className="truncate">{m.name}</span>
                            {isDef && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Right Chat Service Detail */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {activeChatProfile ? (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <input
                          value={activeChatProfile.name}
                          onChange={(e) => updateChatProfile(activeChatProfile.id, { name: e.target.value })}
                          placeholder="对话服务名称（如 OpenAI / Gemini / 中转服务）"
                          className="text-sm font-semibold bg-transparent border-b border-transparent focus:border-sky-500 outline-none flex-1 min-w-0"
                        />
                      </div>
                      <button
                        onClick={() => removeChatProfile(activeChatProfile.id)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] text-red-500 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> 移除服务
                      </button>
                    </div>

                    {activeChatProfile.sourceId ? (
                      <div className="p-3 rounded-xl border text-[11px]" style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                        已复用云端平台的地址与密钥：<span className="font-mono">{activeChatProfile.baseUrl}</span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span style={{ color: 'var(--text-secondary)' }}>接口协议</span>
                          <select
                            value={activeChatProfile.type}
                            onChange={(e) => {
                              updateChatProfile(activeChatProfile.id, { type: e.target.value as AgentProtocol });
                              setChatDiscovered([]);
                            }}
                            className="w-full px-3 py-2 rounded-xl border outline-none"
                            style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          >
                            {(Object.entries(CHAT_PROTOCOLS) as [AgentProtocol, string][]).map(([k, label]) => (
                              <option key={k} value={k}>{label}</option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span style={{ color: 'var(--text-secondary)' }}>接口根地址 (Base URL)</span>
                          <input
                            value={activeChatProfile.baseUrl}
                            onChange={(e) => {
                              updateChatProfile(activeChatProfile.id, { baseUrl: e.target.value });
                              setChatDiscovered([]);
                            }}
                            placeholder={CHAT_BASE_PLACEHOLDERS[activeChatProfile.type]}
                            className="w-full px-3 py-2 rounded-xl border outline-none font-mono text-[11px]"
                            style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          />
                        </label>
                        <label className="space-y-1 col-span-2">
                          <div className="flex items-center justify-between">
                            <span style={{ color: 'var(--text-secondary)' }}>API Key（留空保留已保存密钥；本机无鉴权可留空）</span>
                            {activeChatProfile.hasKey && (
                              <label className="flex items-center gap-1 text-[11px] cursor-pointer" style={{ color: 'var(--text-muted)' }}>
                                <input
                                  type="checkbox"
                                  checked={Boolean(activeChatProfile.clearKey)}
                                  onChange={(e) => updateChatProfile(activeChatProfile.id, { clearKey: e.target.checked, apiKey: '' })}
                                />
                                清除已保存密钥
                              </label>
                            )}
                          </div>
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={activeChatProfile.apiKey || ''}
                            onChange={(e) => updateChatProfile(activeChatProfile.id, { apiKey: e.target.value, clearKey: false })}
                            placeholder={activeChatProfile.hasKey ? '已保存密钥（留空保持不变）' : 'sk-...'}
                            className="w-full px-3 py-2 rounded-xl border outline-none font-mono text-[11px]"
                            style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          />
                        </label>
                      </div>
                    )}

                    {/* Action row: discover & add model */}
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="font-semibold">已配置的对话模型（供 AI 修改助手 / 广告策划 / 画布助手选用）</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => void discoverChatModels(activeChatProfile)}
                          disabled={chatDiscovering || !activeChatProfile.baseUrl}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border hover:bg-black/5 dark:hover:bg-white/8 disabled:opacity-50"
                          style={{ borderColor: 'var(--border-strong)' }}
                        >
                          <RefreshCw className={`w-3 h-3 ${chatDiscovering ? 'animate-spin' : ''}`} /> 拉取模型
                        </button>
                        <button
                          onClick={() =>
                            updateChatProfile(activeChatProfile.id, {
                              models: [...activeChatProfile.models, { id: '', name: '', vision: true }]
                            })
                          }
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border hover:bg-black/5 dark:hover:bg-white/8"
                          style={{ borderColor: 'var(--border-strong)' }}
                        >
                          <Plus className="w-3 h-3" /> 手动添加
                        </button>
                      </div>
                    </div>

                    {chatDiscovered.length > 0 && (
                      <div className="p-2.5 rounded-xl border space-y-2" style={{ background: 'var(--bg-surface-soft)', borderColor: 'var(--border-subtle)' }}>
                        <input
                          value={chatFilter}
                          onChange={(e) => setChatFilter(e.target.value)}
                          placeholder="搜索拉取到的模型，点击添加到下方…"
                          className="w-full px-2.5 py-1.5 rounded-lg border text-[11px] outline-none"
                          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        />
                        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                          {chatDiscovered
                            .filter((m) => (m.id + ' ' + m.name).toLowerCase().includes(chatFilter.toLowerCase()))
                            .map((m) => {
                              const exists = activeChatProfile.models.some((x) => x.id === m.id);
                              return (
                                <button
                                  key={m.id}
                                  disabled={exists}
                                  onClick={() => updateChatProfile(activeChatProfile.id, { models: [...activeChatProfile.models, m] })}
                                  className="px-2 py-1 rounded-lg border text-[11px] hover:bg-black/5 dark:hover:bg-white/8 disabled:opacity-45"
                                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                                >
                                  {exists ? '✓ ' : '+ '}{m.id}
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      {activeChatProfile.models.length === 0 && (
                        <div className="p-4 rounded-xl border border-dashed text-center text-[11px]" style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}>
                          暂无对话模型，请点击上方「拉取模型」或「手动添加」填写模型 ID（例如 gpt-4o / claude-sonnet-4 / gemini-2.5-pro）。
                        </div>
                      )}
                      {activeChatProfile.models.map((m, idx) => {
                        const fullId = `api:${activeChatProfile.id}:${m.id.trim()}`;
                        const isDefault = Boolean(m.id.trim()) && chatPrefs?.model === fullId;
                        const editRow = (patch: Partial<ModelSpec>) =>
                          updateChatProfile(activeChatProfile.id, {
                            models: activeChatProfile.models.map((row, i) => (i === idx ? { ...row, ...patch } : row))
                          });
                        return (
                          <div
                            key={idx}
                            className="p-2.5 rounded-xl border flex items-center gap-2"
                            style={{ background: 'var(--bg-surface-soft)', borderColor: isDefault ? 'var(--brand)' : 'var(--border-subtle)' }}
                          >
                            <input
                              value={m.id}
                              onChange={(e) => editRow({ id: e.target.value })}
                              placeholder="模型 ID（必填）"
                              className="flex-1 px-2.5 py-1.5 rounded-lg border font-mono text-[11px] outline-none"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                            <input
                              value={m.name}
                              onChange={(e) => editRow({ name: e.target.value })}
                              placeholder="显示名（可选）"
                              className="w-36 px-2.5 py-1.5 rounded-lg border text-[11px] outline-none"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                            <label className="flex items-center gap-1 text-[11px] shrink-0 cursor-pointer" title="模型支持图片输入（视觉审核）时勾选">
                              <input type="checkbox" checked={Boolean(m.vision)} onChange={(e) => editRow({ vision: e.target.checked })} />
                              <Eye className="w-3 h-3 opacity-70" /> 视觉
                            </label>
                            <button
                              disabled={!m.id.trim()}
                              onClick={() => setDefaultChatModel(fullId)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-medium shrink-0 border transition-colors ${
                                isDefault
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                                  : 'hover:bg-black/5 dark:hover:bg-white/8'
                              }`}
                              style={isDefault ? undefined : { borderColor: 'var(--border-subtle)' }}
                            >
                              {isDefault ? '✓ 默认' : '设为默认'}
                            </button>
                            <button
                              onClick={() =>
                                updateChatProfile(activeChatProfile.id, {
                                  models: activeChatProfile.models.filter((_, i) => i !== idx)
                                })
                              }
                              className="p-1.5 rounded-lg hover:bg-red-500/10 hover:text-red-500"
                              title="删除此模型"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    请从左侧选择一个对话服务，或点击「添加对话服务」新增一个
                  </div>
                )}
              </div>
            </div>
          )}

          {testMsg && (
            <div className="px-6 pb-4">
              <div
                className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs ${
                  testMsg.ok ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400' : 'bg-red-500/12 text-red-600 dark:text-red-400'
                }`}
              >
                {testMsg.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                <span>{testMsg.text}</span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-medium hover:bg-black/5 dark:hover:bg-white/8">
            取消
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-opacity disabled:opacity-50"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Save className="w-3.5 h-3.5" /> {saving ? '保存中…' : '保存配置'}
          </button>
        </div>
      </div>
    </div>
  );
};
