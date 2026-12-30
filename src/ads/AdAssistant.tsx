import { useEffect, useRef, useState } from 'react';
import { Check, Cpu, LoaderCircle, RefreshCw, RotateCcw, Send, Settings2, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import { agentApi } from '../agent/api';
import type { Planner } from '../agent/types';
import { adApi } from './api';
import type { AdAssistPatch, AdPlan, AdStage, RulePromptCheckReport } from './types';

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  modelName?: string;
  patch?: AdAssistPatch | null;
  applied?: boolean;
  error?: string;
}

const STAGE_LABELS = ['广告策划', '分镜', '分镜提示词', '母版锁定', '图片生成', '视频生成'];

const STAGE_PROMPTS: Record<AdStage, { label: string; prompt: string }[]> = {
  0: [
    { label: '补全限制与边界', prompt: '根据当前广告名称与创作需求，帮我完善「全片共用设定 · 限制与边界」和「通用负向排除词」，锁定人物、空间与产品硬件细节。' },
    { label: '提炼卖点与受众', prompt: '帮我把产品卖点和目标受众提炼得更聚焦、有转化力，并润色创作需求。' }
  ],
  1: [
    { label: '优化镜头节奏与时长', prompt: '检查当前所有镜头的时长分配与节奏起伏，让各镜头总时长对齐成片秒数，每段控制在 5 秒以内并补充运镜动作。' },
    { label: '补全对白与音效', prompt: '为每个镜头补齐自然简短的对白/字幕与对应的音效节奏设计。' }
  ],
  2: [
    { label: '修复当前镜头提示词', prompt: '请诊断并重写当前选中镜头的生图提示词和视频提示词：严格遵循目标画幅、去掉任何视频帧率词/工作流元话术/内联负向词、补全可见主体结构与光线细节。' },
    { label: '修复全部前检问题', prompt: '请结合当前规则前检报告，一次性修复所有有拦截或警告的镜头提示词（含生图词、视频词与负向排除词），确保全部通过规范检查。' },
    { label: '统一全片人物与产品描述', prompt: '检查全部镜头的生图提示词，统一人物年龄/发型/穿搭、产品外观细节和房间灯光描述，避免跨镜漂移。' },
    { label: '精简提纯所有生图词', prompt: '把全部镜头的生图提示词精简到 260 字以内，只保留单帧可见构图、主体动作、光线和色区对应，把排除项移到负向排除词。' }
  ],
  3: [
    { label: '优化 4 套母版提示词', prompt: '帮我全面优化角色母版、产品母版、环境母版和风格母版 4 套提示词，突出可识别特征，方便后续分镜稳定继承。' },
    { label: '强化角色与产品锁定', prompt: '重点加强角色母版（五官、发型、穿搭、手持物）和产品母版（比例、材质、顶摄结构）的清晰度描述。' }
  ],
  4: [
    { label: '修正当前镜头出图问题', prompt: '当前选中镜头生成的图片有偏差（人物或产品不够一致），请优化该镜头的生图提示词和负向排除词，让我重新出图。' },
    { label: '统一全片分镜画风与光线', prompt: '帮我微调所有镜头的生图提示词，统一暗调曝光、色温和商业电影质感。' }
  ],
  5: [
    { label: '编写整片导演指令', prompt: '根据当前全片分镜和节奏，帮我写一段高质量的「整片导演指令」，说明镜头衔接、固定机位稳定性与灯效变化节奏。' },
    { label: '优化所有镜头视频词', prompt: '优化全部镜头的视频提示词，突出起止动作连贯、运镜克制和光影氛围变化。' }
  ]
};

function summarizePatch(patch: AdAssistPatch, ad: AdPlan): string[] {
  const lines: string[] = [];
  const briefMap: Record<string, string> = {
    title: '广告名称',
    brief: '创作需求',
    sellingPoint: '产品卖点',
    audience: '目标受众',
    constraints: '全片限制与边界',
    negativePrompt: '通用负向排除词',
    filmDirection: '整片导演指令'
  };
  if (patch.briefFields) {
    const keys = Object.keys(patch.briefFields).map((k) => briefMap[k] || k);
    if (keys.length) lines.push(`更新策划字段：${keys.join('、')}`);
  }
  if (patch.shotUpdates?.length) {
    for (const u of patch.shotUpdates) {
      const shot = ad.shots.find((s) => s.id === u.id);
      const fields = Object.keys(u)
        .filter((k) => k !== 'id')
        .map((k) => ({ imagePrompt: '生图提示词', videoPrompt: '视频提示词', negativePrompt: '负向词', visual: '画面', motion: '运镜', dialogue: '对白', audio: '声音', duration: '时长', title: '标题' }[k] || k));
      lines.push(`修改镜头「${shot?.title || u.id}」：${fields.join('、')}`);
    }
  }
  if (patch.masterUpdates?.length) {
    const names = patch.masterUpdates.map((m) => ({ MASTER_CAST: '角色母版', MASTER_PRODUCT: '产品母版', MASTER_ROOM_TV: '环境母版', MASTER_STYLE: '风格母版' }[m.id] || m.id));
    lines.push(`更新母版提示词：${names.join('、')}`);
  }
  return lines;
}

export function AdAssistant({
  projectId, ad, stage, selectedShotId, promptCheck, pendingPrompt,
  onClearPending, onFlush, onApplyPatch, onUndoPatch, canUndo, onOpenChatSettings, onClose
}: {
  projectId: string;
  ad: AdPlan;
  stage: AdStage;
  selectedShotId?: string;
  promptCheck: RulePromptCheckReport | null;
  pendingPrompt?: string;
  onClearPending: () => void;
  onFlush: () => Promise<void>;
  onApplyPatch: (patch: AdAssistPatch) => void;
  onUndoPatch: () => void;
  canUndo: boolean;
  onOpenChatSettings?: () => void;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [autoApply, setAutoApply] = useState(true);
  const [chatModels, setChatModels] = useState<Planner[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(() => localStorage.getItem('tela.ad.assist.model') || '');
  const [loadingModels, setLoadingModels] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeShot = ad.shots.find((s) => s.id === selectedShotId) || ad.shots[0];

  const loadModels = async () => {
    setLoadingModels(true);
    try {
      const cfg = await agentApi.config();
      const list = cfg.models || [];
      setChatModels(list);
      setSelectedModel((prev) => {
        if (prev && list.some((m) => m.id === prev)) return prev;
        const fallback = (cfg.prefs?.model && list.some((m) => m.id === cfg.prefs.model) ? cfg.prefs.model : list[0]?.id) || '';
        if (fallback) localStorage.setItem('tela.ad.assist.model', fallback);
        return fallback;
      });
    } catch {
      // ignore load failure
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    void loadModels();
    const onUpdated = () => { void loadModels(); };
    window.addEventListener('tela-agent-config-updated', onUpdated);
    return () => window.removeEventListener('tela-agent-config-updated', onUpdated);
  }, []);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, sending]);

  const send = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending) return;
    const userItem: ChatItem = { id: crypto.randomUUID(), role: 'user', text };
    const nextHistory = [...messages, userItem];
    setMessages(nextHistory);
    setInput('');
    setSending(true);
    try {
      await onFlush();
      const res = await adApi.assist({
        projectId,
        stage,
        selectedShotId: activeShot?.id,
        modelId: selectedModel || undefined,
        message: text,
        history: nextHistory.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        checkReport: promptCheck || undefined
      });
      const shouldApply = Boolean(autoApply && res.patch);
      if (shouldApply && res.patch) {
        onApplyPatch(res.patch);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: res.reply,
          modelName: res.modelName,
          patch: res.patch,
          applied: shouldApply
        }
      ]);
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: '',
          error: e instanceof Error ? e.message : String(e)
        }
      ]);
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (pendingPrompt) {
      const p = pendingPrompt;
      onClearPending();
      void send(p);
    }
  }, [pendingPrompt]);

  const presets = STAGE_PROMPTS[stage] || STAGE_PROMPTS[2];

  return (
    <aside className="ad-assistant-drawer" aria-label="AI 修改助手">
      <header className="ad-row ad-between" style={{ padding: '12px 14px', borderBottom: '1px solid var(--ad-line)' }}>
        <div className="ad-row" style={{ gap: 7 }}>
          <Sparkles size={16} style={{ color: 'var(--ad-accent)' }} />
          <strong>AI 修改助手</strong>
          <span className="ad-tag">{STAGE_LABELS[stage]}</span>
        </div>
        <div className="ad-row" style={{ gap: 4 }}>
          {canUndo && (
            <button type="button" className="ad-button ghost" style={{ minHeight: 28, padding: '3px 7px' }} onClick={onUndoPatch} title="撤销上一次助手应用">
              <RotateCcw size={13} />撤销
            </button>
          )}
          {messages.length > 0 && (
            <button type="button" className="ad-icon" title="清空会话" onClick={() => setMessages([])}>
              <Trash2 size={14} />
            </button>
          )}
          <button type="button" className="ad-icon" title="收起助手" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="ad-assistant-context ad-stack" style={{ gap: 6 }}>
        <div className="ad-row" style={{ gap: 6 }}>
          <Cpu size={13} style={{ color: 'var(--ad-accent)', flexShrink: 0 }} />
          <select
            className="ad-input ad-flex"
            aria-label="修改助手对话模型"
            style={{ minHeight: 30, padding: '3px 8px', fontSize: 12 }}
            value={selectedModel}
            onChange={(e) => {
              setSelectedModel(e.target.value);
              localStorage.setItem('tela.ad.assist.model', e.target.value);
            }}
            disabled={loadingModels || chatModels.length === 0}
          >
            {chatModels.length === 0 ? (
              <option value="">未配置对话模型（请在画布助手设置中添加）</option>
            ) : (
              Array.from(
                chatModels.reduce((acc, m) => {
                  const g = m.group || '已配置模型';
                  if (!acc.has(g)) acc.set(g, []);
                  acc.get(g)!.push(m);
                  return acc;
                }, new Map<string, Planner[]>())
              ).map(([groupName, list]) => (
                <optgroup key={groupName} label={groupName}>
                  {list.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}{m.local ? ' · 本地' : ''}
                    </option>
                  ))}
                </optgroup>
              ))
            )}
          </select>
          <button
            type="button"
            className="ad-icon"
            style={{ width: 28, height: 28 }}
            title="刷新可用对话模型列表"
            disabled={loadingModels}
            onClick={() => void loadModels()}
          >
            <RefreshCw size={13} className={loadingModels ? 'ad-spin' : ''} />
          </button>
          {onOpenChatSettings && (
            <button
              type="button"
              className="ad-icon"
              style={{ width: 28, height: 28 }}
              title="在「模型与接入」中配置对话模型"
              onClick={onOpenChatSettings}
            >
              <Settings2 size={13} />
            </button>
          )}
        </div>
        <small>
          当前上下文：<strong>{STAGE_LABELS[stage]}</strong>
          {activeShot && (stage === 1 || stage === 2 || stage === 4) ? ` · 镜头「${activeShot.title}」` : ''}
          {promptCheck ? ` · 前检 ${promptCheck.summary.blocked} 拦截 / ${promptCheck.summary.warned} 警告` : ''}
        </small>
      </div>

      <div className="ad-assistant-scroll" ref={scrollRef}>
        {messages.length === 0 ? (
          <div className="ad-stack" style={{ gap: 10 }}>
            <div className="ad-doc" style={{ fontSize: 12, lineHeight: 1.6 }}>
              告诉我这一步哪里不满意（例如某句提示词不对、人物/产品描述不统一、或者前检报错），我会按本地制作规范直接生成修改方案并帮你改好。
            </div>
            <small>本阶段常用修改指令：</small>
            <div className="ad-stack" style={{ gap: 6 }}>
              {presets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={sending}
                  className="ad-button"
                  style={{ justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal', height: 'auto', padding: '8px 10px' }}
                  onClick={() => void send(p.prompt)}
                >
                  <Wand2 size={13} style={{ color: 'var(--ad-accent)' }} />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="ad-stack" style={{ gap: 12 }}>
            {messages.map((m) => (
              <div key={m.id} className={m.role === 'user' ? 'ad-chat-user' : 'ad-chat-ai'}>
                {m.role === 'assistant' && (
                  <div className="ad-row ad-between" style={{ marginBottom: 4 }}>
                    <strong style={{ fontSize: 12 }}>修改助手</strong>
                    {m.modelName && <small>{m.modelName}</small>}
                  </div>
                )}
                {m.text && <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>{m.text}</div>}
                {m.error && <div className="ad-alert" style={{ marginTop: 6 }}>{m.error}</div>}
                {m.patch && (
                  <div className="ad-doc ad-stack" style={{ marginTop: 8, gap: 6, fontSize: 12 }}>
                    <div className="ad-stack" style={{ gap: 3 }}>
                      {summarizePatch(m.patch, ad).map((line, idx) => (
                        <div key={idx}>• {line}</div>
                      ))}
                    </div>
                    <div className="ad-row ad-between">
                      <button
                        type="button"
                        className={'ad-button ' + (m.applied ? 'selected' : 'primary')}
                        style={{ minHeight: 30 }}
                        onClick={() => {
                          onApplyPatch(m.patch!);
                          setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, applied: true } : x)));
                        }}
                      >
                        <Check size={13} />{m.applied ? '已应用（可再次应用）' : '一键应用修改'}
                      </button>
                      {canUndo && (
                        <button type="button" className="ad-button ghost" style={{ minHeight: 30 }} onClick={onUndoPatch}>
                          <RotateCcw size={13} />撤销
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
            {sending && (
              <div className="ad-row ad-muted" style={{ padding: '4px 2px' }}>
                <LoaderCircle size={14} className="ad-spin" />
                <span>正在结合当前阶段和规范生成修改方案…</span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="ad-assistant-foot ad-stack" style={{ gap: 8 }}>
        {messages.length > 0 && (
          <div className="ad-row ad-wrap" style={{ gap: 5 }}>
            {presets.slice(0, 2).map((p) => (
              <button
                key={p.label}
                type="button"
                disabled={sending}
                className="ad-button ghost"
                style={{ minHeight: 24, padding: '2px 7px', fontSize: 11, border: '1px solid var(--ad-line)' }}
                onClick={() => void send(p.prompt)}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
        <textarea
          className="ad-input"
          rows={3}
          disabled={sending}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
          placeholder={`输入修改要求（Enter 发送，Shift+Enter 换行）\n例如：把当前镜头生图词里的穿搭改成米白卫衣，去掉多余文字`}
        />
        <div className="ad-row ad-between">
          <label className="ad-row" style={{ gap: 5, fontSize: 11.5, color: 'var(--ad-muted)', cursor: 'pointer' }}>
            <input type="checkbox" checked={autoApply} onChange={(e) => setAutoApply(e.target.checked)} />
            生成后自动应用修改
          </label>
          <button
            type="button"
            className="ad-button primary"
            disabled={sending || !input.trim()}
            onClick={() => void send(input)}
          >
            {sending ? <LoaderCircle size={14} className="ad-spin" /> : <Send size={13} />}发送修改
          </button>
        </div>
      </div>
    </aside>
  );
}
