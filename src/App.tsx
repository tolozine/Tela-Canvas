import React, { useState, useEffect, useRef, useCallback } from 'react';
import type {
  AppSettings, CanvasConnection, CanvasGroup, CanvasNode,
  HealthInfo, HistoryItem, JobRecord, ModelOption, NodeType, ProjectDoc, ProjectSummary
} from './types';
import { api } from './api';
import {
  autoArrangeNodes, computeSpawnPosition, fitAllViewport, isMediaSourceNode, resolveUpstreamInputs
} from './utils/layout';
import { normalizeImportedProject } from './utils/projectCompat';
import { TopBar } from './components/TopBar';
import { LeftRail } from './components/LeftRail';
import { CanvasBoard } from './components/CanvasBoard';
import { FloatingBar } from './components/FloatingBar';
import { SideDrawer } from './components/SideDrawer';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { Lightbox } from './components/Lightbox';
import { ProjectManager } from './components/ProjectManager';
import { CanvasAssistant } from './agent/CanvasAssistant';
import type { Patch, AgentProps } from './agent/types';
import { AdWorkbench } from './ads/AdWorkbench';
import type { AdGraphPatch, AdPlan, AdStage } from './ads/types';

interface Snapshot {
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  groups: CanvasGroup[];
}

export default function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [startupError, setStartupError] = useState('');
  const [startupReady, setStartupReady] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [models, setModels] = useState<ModelOption[]>([
    { id: 'tela:minimax-h3', provider: 'tela', group: '本地引擎', label: 'Tela · MiniMax-H3', kinds: ['image', 'video'], enabled: true }
  ]);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<ProjectDoc | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [drawer, setDrawer] = useState<'none' | 'history' | 'queue'>('none');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('cloud');
  const [lightbox, setLightbox] = useState<{ url: string; kind: 'image' | 'video'; title: string; meta?: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [assistant, setAssistant] = useState(() => localStorage.getItem('tela.agent.open') !== '0');
  const [dockWidth, setDockWidth] = useState(() => Number(localStorage.getItem('tela.agent.width')) || Math.round(Math.min(484, Math.max(390, window.innerWidth * .265))));
  const [screenWidth, setScreenWidth] = useState(window.innerWidth);
  const [threadEvent, setThreadEvent] = useState<AgentProps['event']>();
  const [askAssistant, setAskAssistant] = useState<AgentProps['ask']>();
  const [adStage, setAdStage] = useState<AdStage | null>(null);
  const [adFocusShot, setAdFocusShot] = useState<string>();
  const [projectsOpen, setProjectsOpen] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const panelWidth = Math.min(screenWidth, Math.max(354, Math.min(740, screenWidth < 900 ? screenWidth : screenWidth - 530, dockWidth)));
  const viewWidth = () => board.current?.clientWidth || window.innerWidth;
  useEffect(() => {
    const resize = () => setScreenWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    localStorage.setItem('tela.agent.open', assistant ? '1' : '0');
    localStorage.setItem('tela.agent.width', String(dockWidth));
  }, [assistant, dockWidth]);

  const undoStack = useRef<Snapshot[]>([]);
  const redoStack = useRef<Snapshot[]>([]);
  const saveTimer = useRef<number | null>(null);
  const projectRef = useRef<ProjectDoc | null>(null);
  const pending = useRef<ProjectDoc | null>(null);
  const savingTask = useRef<Promise<void>>(Promise.resolve());
  const selectProject = useCallback((doc:ProjectDoc) => {
    projectRef.current = doc;
    undoStack.current = [];
    redoStack.current = [];
    setProject(doc);
    setSelectedIds([]);
    setAskAssistant(undefined);
    setAdStage(null);
    setAdFocusShot(undefined);
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3400);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const refreshHistory = useCallback(async () => {
    try {
      const { items } = await api.listHistory(160);
      setHistory(items);
    } catch {
      // ignore
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    const { projects: list } = await api.listProjects();
    setProjects(list);
    return list;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [h, s, projList, hist, jobList] = await Promise.all([
          api.health(),
          api.getSettings(),
          api.listProjects(),
          api.listHistory(160),
          api.listJobs()
        ]);
        setHealth(h);
        setSettings(s.settings);
        setModels(s.models);
        setTheme(s.settings.theme === 'dark' ? 'dark' : 'light');
        setProjects(projList.projects);
        setHistory(hist.items);
        setJobs(jobList.jobs);

        if (projList.projects.length > 0) {
          const { project: first } = await api.getProject(projList.projects[0].id);
          if (!projectRef.current) {
            // On the first visit with the new dock, fit partially hidden projects in
            // the remaining space, keeping the original saved viewport untouched.
            const key='tela.agent.fitted.'+first.id;
            if(assistant && window.innerWidth>=900 && first.data.nodes.length && !localStorage.getItem(key)){
              const available=window.innerWidth-panelWidth;
              if(first.data.nodes.some(n=>(n.x+n.width)*first.data.zoom+first.data.pan.x>available)){
                Object.assign(first.data,fitAllViewport(first.data.nodes,available,window.innerHeight));
              }
              localStorage.setItem(key,'1');
            }
            selectProject(first);
          }
        }
        setStartupReady(true);
      } catch (e) {
        setStartupError(e instanceof Error ? e.message : '工作台后端连接失败');
      }
    })();
  }, [notify]);

  const flush = useCallback(async () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const doc = pending.current;
    if (!doc) return savingTask.current;
    pending.current = null;
    const task = savingTask.current.catch(() => {}).then(async () => {
      try { await api.saveProject(doc.id, doc); }
      catch (e) {
        if (!pending.current && projectRef.current === doc) pending.current = doc;
        notify('画布保存失败，请检查本地服务');
        throw e;
      }
    });
    savingTask.current = task;
    try { await task; void refreshProjects().catch(() => {}); }
    finally { if (!pending.current && task === savingTask.current) setSaving(false); }
  }, [notify, refreshProjects]);
  const queueSave = useCallback((doc: ProjectDoc) => {
    pending.current = doc;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    setSaving(true);
    saveTimer.current = window.setTimeout(() => void flush().catch(() => {}), 450);
  }, [flush]);
  useEffect(() => {
    const handleHidden = () => { if(document.hidden) void flush().catch(() => {}); };
    document.addEventListener('visibilitychange', handleHidden);
    return () => document.removeEventListener('visibilitychange', handleHidden);
  }, [flush]);

  const mutateProject = useCallback(
    (updater: (prev: ProjectDoc) => ProjectDoc, recordUndo = false) => {
        const prev = projectRef.current;
        if (!prev) return;
        const next = updater(prev);
        if (next === prev) return;
        if (recordUndo) {
          undoStack.current.push({
            nodes: structuredClone(prev.data.nodes),
            connections: structuredClone(prev.data.connections),
            groups: structuredClone(prev.data.groups)
          });
          if (undoStack.current.length > 40) undoStack.current.shift();
          redoStack.current = [];
        }
        projectRef.current = next;
        setProject(next);
        queueSave(next);
    },
    [queueSave]
  );

  useEffect(() => {
    const es = new EventSource('/api/events');
    let graphTimer:number|undefined;
    es.addEventListener('agent-graph',ev=>{
      const {projectId,scope}=JSON.parse((ev as MessageEvent).data);
      if(projectRef.current?.id!==projectId)return;
      window.clearTimeout(graphTimer);
      graphTimer=window.setTimeout(async()=>{
        try {
          const {project:sync}=await api.getProject(projectId);
          if(scope==='ad') syncAdGraph(sync);
          mergeAgentData(projectId,{...sync.data,agentRevision:sync.agentRevision||0},false);
        }catch{ /* Refresh on reconnect. */ }
      },500);
    });
    es.addEventListener('agent-thread', (ev) => setThreadEvent(JSON.parse((ev as MessageEvent).data)));
    es.addEventListener('agent-output', (ev) => {
      const { projectId, node }: {projectId:string; node:CanvasNode} = JSON.parse((ev as MessageEvent).data);
      if (projectRef.current?.id !== projectId) return;
      mutateProject(prev => {
        const current = prev.data.nodes.find(n => n.id === node.id);
        if (!current || (current.agentOutputRev || 0) >= (node.agentOutputRev || 0)) return prev;
        return {...prev, data:{...prev.data, nodes:prev.data.nodes.map(n => n.id !== node.id ? n :
          {...n,...node,x:n.x,y:n.y,width:n.width,height:n.height})}};
      });
    });
    es.addEventListener('open', async () => {
      const id = projectRef.current?.id;
      if (!id) return;
      try {
        const {project: sync} = await api.getProject(id);
        if (projectRef.current?.id !== id) return;
        syncAdGraph(sync);
        mergeAgentData(id,{...sync.data,agentRevision:sync.agentRevision||0},false);
        setJobs((await api.listJobs()).jobs);
      } catch { /* The next reconnect will re-sync. */ }
    });
    es.addEventListener('job', (ev) => {
      const job: JobRecord = JSON.parse((ev as MessageEvent).data);
      setJobs((prev) => {
        const idx = prev.findIndex((j) => j.id === job.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = job;
          return copy;
        }
        return [job, ...prev].slice(0, 60);
      });

      const target=projectRef.current?.data.nodes.find(n=>n.id===job.targetNodeId);
      if (target && projectRef.current?.id === job.projectId &&
          ((!target.agentRunId&&!target.adId) || (job.id===target.jobId && (job.status==='running'||job.status==='queued') &&
            target.status!=='success'&&target.status!=='error'))) {
        mutateProject((prev) => ({
          ...prev,
          data: {
            ...prev.data,
            nodes: prev.data.nodes.map((n) => {
              if (n.id !== job.targetNodeId) return n;
              if (job.status === 'completed' && job.result) {
                const aspect = job.result.width && job.result.height ? job.result.width / job.result.height : 1;
                const w = n.width || 340;
                const h = Math.min(540, Math.max(220, Math.round(w / Math.max(0.45, Math.min(2.2, aspect)))));
                return {
                  ...n,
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
                  error: ''
                };
              }
              if (job.status === 'failed' || job.status === 'cancelled') {
                return {
                  ...n,
                  status: 'error',
                  phase: job.phase,
                  error: job.error || (job.status === 'cancelled' ? '任务已取消' : '生成失败'),
                  elapsedSeconds: job.elapsedSeconds
                };
              }
              return {
                ...n,
                status: job.status === 'running' ? 'running' : 'queued',
                runningSince: job.startedAt,
                phase: job.phase,
                percent: job.percent,
                elapsedSeconds: job.elapsedSeconds
              };
            })
          }
        }));
      }
    });

    es.addEventListener('history_updated', () => {
      refreshHistory();
    });

    return () => {window.clearTimeout(graphTimer);es.close();};
  }, [mutateProject, refreshHistory]);

  const handleUndo = useCallback(() => {
    const snap = undoStack.current.pop();
    if (!snap || !projectRef.current) return;
    redoStack.current.push({
      nodes: structuredClone(projectRef.current.data.nodes),
      connections: structuredClone(projectRef.current.data.connections),
      groups: structuredClone(projectRef.current.data.groups)
    });
    mutateProject((prev) => ({ ...prev, data: { ...prev.data, ...snap } }), false);
  }, [mutateProject]);

  const handleRedo = useCallback(() => {
    const snap = redoStack.current.pop();
    if (!snap || !projectRef.current) return;
    undoStack.current.push({
      nodes: structuredClone(projectRef.current.data.nodes),
      connections: structuredClone(projectRef.current.data.connections),
      groups: structuredClone(projectRef.current.data.groups)
    });
    mutateProject((prev) => ({ ...prev, data: { ...prev.data, ...snap } }), false);
  }, [mutateProject]);

  const handleFitAll = useCallback(() => {
    if (!projectRef.current) return;
    const { pan, zoom } = fitAllViewport(projectRef.current.data.nodes, viewWidth(), window.innerHeight);
    mutateProject((prev) => ({ ...prev, data: { ...prev.data, pan, zoom } }), false);
  }, [mutateProject]);

  const handleArrangeNodes = useCallback(
    (mode: 'flow' | 'grid' = 'flow') => {
      const cur = projectRef.current;
      if (!cur || cur.data.nodes.length === 0) return;
      const { nodes: arrangedNodes, groups: arrangedGroups } = autoArrangeNodes(
        cur.data.nodes,
        cur.data.connections,
        cur.data.groups,
        mode
      );
      const frame = fitAllViewport(arrangedNodes, viewWidth(), window.innerHeight);
      mutateProject(
        (prev) => ({
          ...prev,
          data: {
            ...prev.data,
            nodes: arrangedNodes,
            groups: arrangedGroups,
            pan: frame.pan,
            zoom: frame.zoom
          }
        }),
        true
      );
      notify(mode === 'grid' ? `已按分类网格平铺 ${arrangedNodes.length} 个节点（Cmd+Z 可撤销）` : `已按连线流程整理 ${arrangedNodes.length} 个节点（Cmd+Z 可撤销）`);
    },
    [mutateProject, notify]
  );

  const deleteNodes = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const set = new Set(ids);
      mutateProject(
        (prev) => ({
          ...prev,
          data: {
            ...prev.data,
            nodes: prev.data.nodes.filter((n) => !set.has(n.id)),
            connections: prev.data.connections.filter((c) => !set.has(c.from) && !set.has(c.to)),
            ...(prev.data.ad
              ? {
                  ad: {
                    ...prev.data.ad,
                    shots: prev.data.ad.shots.map((s) =>
                      s.selectedImageId && set.has(s.selectedImageId) ? { ...s, selectedImageId: undefined } : s
                    )
                  }
                }
              : {})
          }
        }),
        true
      );
      setSelectedIds((prev) => prev.filter((id) => !set.has(id)));
    },
    [mutateProject]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || (e.target instanceof Element && e.target.closest('.ta-assistant,.ad-workbench'))) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length > 0) {
          e.preventDefault();
          deleteNodes(selectedIds);
        }
      } else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleFitAll();
      } else if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleArrangeNodes('flow');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo, handleFitAll, handleArrangeNodes, deleteNodes, selectedIds]);

  const viewportCenterWorld = () => {
    const pan = project?.data.pan || { x: 80, y: 60 };
    const zoom = project?.data.zoom || 1;
    return {
      x: Math.round((viewWidth() / 2 - pan.x) / zoom - 170),
      y: Math.round((window.innerHeight / 2 - pan.y) / zoom - 150)
    };
  };

  function locate(ids:string[], select=true) {
    const nodes = projectRef.current?.data.nodes.filter(n => ids.includes(n.id));
    if(!nodes?.length) return notify('原节点已从画布移除');
    const frame = fitAllViewport(nodes,viewWidth(),window.innerHeight);
    mutateProject(prev=>({...prev,data:{...prev.data,...frame}}));
    setSelectedIds(select ? nodes.map(n=>n.id) : []);
    if(window.innerWidth<900) setAssistant(false);
  }
  function syncAdGraph(snapshot:ProjectDoc) {
    if((snapshot.adGraphRevision||0)<=(projectRef.current?.adGraphRevision||0)) return;
    applyAdGraph({
      projectId:snapshot.id,revision:snapshot.adGraphRevision||0,
      nodes:snapshot.data.nodes.filter(n=>n.adId),connections:snapshot.data.connections.filter(c=>c.adId),
      groups:snapshot.data.groups.filter(g=>g.adId)
    });
  }
  function applyAdGraph(patch:AdGraphPatch) {
    mutateProject(prev=>{
      if(prev.id!==patch.projectId || patch.revision < (prev.adGraphRevision||0)) return prev;
      const saved = new Map(prev.data.nodes.map(node=>[node.id,node]));
      const nodes = patch.nodes.map(node=>{
        const old=saved.get(node.id);
        return old && (old.agentOutputRev||0)>(node.agentOutputRev||0)?old:node;
      });
      return {...prev,adGraphRevision:patch.revision,data:{...prev.data,
        nodes:[...prev.data.nodes.filter(n=>!n.adId),...nodes],
        connections:[...prev.data.connections.filter(c=>!c.adId),...patch.connections],
        groups:[...prev.data.groups.filter(g=>!g.adId),...patch.groups]
      }};
    });
  }
  function setAdPlan(plan:AdPlan) {
    mutateProject(prev=>({...prev,data:{...prev.data,ad:plan}}));
  }
  function openAd(stage?:AdStage,shotId?:string) {
    const doc=projectRef.current;
    if(!doc)return;
    const prior=localStorage.getItem('tela.ad.stage.'+doc.id);
    const step=prior&&/^[0-5]$/.test(prior)?Number(prior) as AdStage:doc.data.ad?.shotsConfirmed?2:0;
    setAdFocusShot(shotId);
    setAdStage(stage??step);
  }
  function mergeAgentData(id:string, patch:Patch, focus=true) {
    const doc=projectRef.current;
    if(!doc || doc.id!==id) return;
    const seen=doc.agentRevision||0;
    let changed=false;
    function add<T extends {id:string}>(base:T[],incoming:T[]) {
      const known=new Set(base.map(n=>n.id));
      const extra=incoming.filter(n=>!known.has(n.id) && !patch.updateOnly &&
        (focus || ((n as T & {agentBirth?:number}).agentBirth||0)>seen));
      if(extra.length) changed=true;
      return base.concat(extra);
    }
    const fresh=new Map(patch.nodes.map(n=>[n.id,n]));
    const nodes=add(doc.data.nodes,patch.nodes).map(n=>{
      const update=fresh.get(n.id);
      if(!update || (update.agentOutputRev||0)<=(n.agentOutputRev||0)) return n;
      changed=true;
      return {...n,...update,x:n.x,y:n.y,width:n.width,height:n.height};
    });
    const connections=add(doc.data.connections,patch.connections);
    const groups=add(doc.data.groups,patch.groups);
    const agentRevision=Math.max(seen,patch.agentRevision||0);
    if(changed || agentRevision!==seen) mutateProject(prev=>({...prev,agentRevision,data:{...prev.data,nodes,connections,groups}}),focus&&!patch.updateOnly);
    if(focus){
      const ids=new Set(patch.nodes.map(n=>n.id));
      if(patch.updateOnly){
        const runId=patch.nodes[0]?.agentRunId;
        if(runId) for(const n of nodes) if(n.agentRunId===runId) ids.add(n.id);
      }
      const related=new Set([...ids,...connections.filter(c=>ids.has(c.to)).map(c=>c.from)]);
      const frame=(keys:Set<string>)=>fitAllViewport(nodes.filter(n=>keys.has(n.id)),viewWidth(),window.innerHeight);
      locate([...(frame(related).zoom>=frame(ids).zoom*.74 ? related:ids)],false);
    }
  }

  const makeNode = (type: NodeType, x: number, y: number): CanvasNode => {
    const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (type === 'text') {
      return { id, type, x, y, width: 340, height: 220, title: '文本设定', model: 'Plain Text', text: '' };
    }
    if (type === 'load_image') {
      return { id, type, x, y, width: 300, height: 280, title: '素材资源', model: 'Load Image', mediaKind: 'image' };
    }
    if (type === 'video') {
      return {
        id, type, x, y, width: 360, height: 410, title: '视频生成', model: 'tela:minimax-h3',
        displayMode: 'generator', prompt: '', negative: settings?.tela.defaultNegative || 'blurry, distorted, low quality, artifacts',
        ratio: '16:9', resolution: '832x480', videoMode: 'reference-to-video',
        videoDurationSec: 5, frames: 124, audioMode: 'none', steps: 20, cfg: 4.5, seed: -1,
        spark: true, stepCache: 'liteca', referenceOrder: [], status: 'idle'
      };
    }
    return {
      id, type: 'image', x, y, width: 350, height: 350, title: '图片生成', model: 'tela:minimax-h3',
      displayMode: 'generator', prompt: '', negative: settings?.tela.defaultNegative || 'blurry, distorted, low quality, artifacts',
      ratio: '1:1', resolution: '768x768', refMode: 'match', steps: 25, cfg: 4.5, seed: -1,
      referenceOrder: [], status: 'idle'
    };
  };

  const handleAddNodeAt = (type: NodeType, x: number, y: number) => {
    const node = makeNode(type, Math.round(x), Math.round(y));
    mutateProject((prev) => ({ ...prev, data: { ...prev.data, nodes: [...prev.data.nodes, node] } }), true);
    setSelectedIds([node.id]);
  };

  const handleAddGroupAt = (x: number, y: number) => {
    let gx = Math.round(x);
    let gy = Math.round(y);
    let gw = 640;
    let gh = 440;
    if (project && selectedIds.length > 0) {
      const sel = project.data.nodes.filter((n) => selectedIds.includes(n.id));
      if (sel.length > 0) {
        const minX = Math.min(...sel.map((n) => n.x)) - 36;
        const minY = Math.min(...sel.map((n) => n.y)) - 52;
        const maxX = Math.max(...sel.map((n) => n.x + n.width)) + 36;
        const maxY = Math.max(...sel.map((n) => n.y + n.height)) + 36;
        gx = Math.round(minX);
        gy = Math.round(minY);
        gw = Math.round(maxX - minX);
        gh = Math.round(maxY - minY);
      }
    }
    const group: CanvasGroup = { id: `group-${Date.now()}`, title: '分镜分组', x: gx, y: gy, width: gw, height: gh };
    mutateProject((prev) => ({ ...prev, data: { ...prev.data, groups: [...prev.data.groups, group] } }), true);
  };

  const handleConnect = (fromId: string, toId: string) => {
    if (!project || fromId === toId) return;
    const dst = project.data.nodes.find((n) => n.id === toId);
    if (!dst || dst.model === 'Viewer' || dst.type === 'text' || dst.type === 'load_image') return;
    if (project.data.connections.some((c) => c.from === fromId && c.to === toId)) return;
    const conn: CanvasConnection = { id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, from: fromId, to: toId };
    mutateProject((prev) => ({ ...prev, data: { ...prev.data, connections: [...prev.data.connections, conn] } }), true);
  };

  const handleRunGenerator = async (genNode: CanvasNode, overrideNodes?: CanvasNode[], overrideConns?: CanvasConnection[]) => {
    const curProj = projectRef.current;
    if (!curProj) return;
    const allNodes = overrideNodes || curProj.data.nodes;
    const allConns = overrideConns || curProj.data.connections;
    const { texts, refs } = resolveUpstreamInputs(genNode, allNodes, allConns);
    // Avoid duplicating raw storyboard text when an ad image/film card already holds its complete prompt
    const effectiveTexts = genNode.adRole && (genNode.prompt || '').trim()
      ? texts.filter((t) => t.adRole !== 'shot' && t.adRole !== 'brief')
      : texts;
    const textPrefix = effectiveTexts.map((t) => (t.text || '').trim()).filter(Boolean).join('\n\n');
    const combinedPrompt = [textPrefix, (genNode.prompt || '').trim()].filter(Boolean).join('\n\n');
    if (!combinedPrompt) {
      notify('请先输入提示词，或连接上游文本设定节点');
      return;
    }

    const localRefPaths = refs.map((r) => r.filePath).filter(Boolean);
    if (refs.length > 0 && localRefPaths.length < refs.length) {
      notify('部分上游参考为外部网络链接，本地 Tela 仅支持本机文件参考');
    }

    const pos = computeSpawnPosition(genNode, allNodes, 340, 340);
    const viewerId = `${genNode.type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const viewerNode: CanvasNode = {
      id: viewerId,
      ...(genNode.adId
        ? {
            adId: genNode.adId,
            adRole: genNode.adRole === 'film' ? 'film-result' : genNode.adRole === 'image' ? 'image-result' : undefined,
            adShotId: genNode.adShotId
          }
        : {}),
      type: genNode.type === 'video' ? 'video' : 'image',
      model: 'Viewer',
      displayMode: 'full',
      resultParentId: genNode.id,
      x: pos.x,
      y: pos.y,
      width: 340,
      height: genNode.ratio === '9:16' ? 460 : genNode.ratio === '16:9' ? 235 : 340,
      title: genNode.adId
        ? (genNode.type === 'video' ? '整片成片（画布单跑）' : `${genNode.title || '分镜图'} · 生成结果`)
        : (genNode.type === 'video' ? '视频结果' : '图片结果'),
      ratio: genNode.ratio,
      status: 'queued',
      phase: '提交任务中…',
      percent: 2,
      usedPrompt: combinedPrompt,
      createdAt: Date.now()
    };
    const conn: CanvasConnection = {
      id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      from: genNode.id,
      to: viewerId
    };

    mutateProject(
      (prev) => ({
        ...prev,
        data: {
          ...prev.data,
          nodes: [...prev.data.nodes, viewerNode],
          connections: [...prev.data.connections, conn]
        }
      }),
      true
    );
    setSelectedIds([viewerId]);

    try {
      const { job } = await api.enqueueJob({
        projectId: curProj.id,
        sourceNodeId: genNode.id,
        targetNodeId: viewerId,
        kind: genNode.type === 'video' ? 'video' : 'image',
        model: genNode.model || 'tela:minimax-h3',
        prompt: combinedPrompt,
        negative: genNode.negative,
        references: localRefPaths,
        refMode: genNode.refMode || 'match',
        videoMode: genNode.videoMode || 'reference-to-video',
        resolution: genNode.resolution,
        ratio: genNode.ratio,
        frames: genNode.frames,
        videoDurationSec: genNode.videoDurationSec,
        audioMode: genNode.audioMode || 'none',
        steps: genNode.steps,
        cfg: genNode.cfg,
        seed: genNode.seed,
        spark: genNode.spark,
        stepCache: genNode.stepCache
      });
      mutateProject((prev) => ({
        ...prev,
        data: {
          ...prev.data,
          nodes: prev.data.nodes.map((n) => (n.id === viewerId ? { ...n, jobId: job.id } : n))
        }
      }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      mutateProject((prev) => ({
        ...prev,
        data: {
          ...prev.data,
          nodes: prev.data.nodes.map((n) => (n.id === viewerId ? { ...n, status: 'error', error: msg } : n))
        }
      }));
      notify(msg);
    }
  };

  const handleUploadToNode = async (nodeId: string, file: File) => {
    try {
      const info = await api.uploadFile(file);
      mutateProject((prev) => ({
        ...prev,
        data: {
          ...prev.data,
          nodes: prev.data.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  title: info.fileName,
                  fileName: info.fileName,
                  filePath: info.filePath,
                  mediaUrl: info.url,
                  mediaKind: info.kind,
                  mediaWidth: info.width,
                  mediaHeight: info.height,
                  mediaDuration: info.duration
                }
              : n
          )
        }
      }), true);
    } catch (e) {
      notify(e instanceof Error ? e.message : '上传失败');
    }
  };

  const handleDropFilesOnCanvas = async (files: File[], worldX: number, worldY: number) => {
    const importProjectId=projectRef.current?.id;
    const created: CanvasNode[] = [];
    for (let i = 0; i < files.length; i++) {
      try {
        const info = await api.uploadFile(files[i]);
        const node = makeNode('load_image', Math.round(worldX + i * 320), Math.round(worldY));
        node.title = info.fileName;
        node.fileName = info.fileName;
        node.filePath = info.filePath;
        node.mediaUrl = info.url;
        node.mediaKind = info.kind;
        node.mediaWidth = info.width;
        node.mediaHeight = info.height;
        node.mediaDuration = info.duration;
        created.push(node);
      } catch (e) {
        notify(`导入 ${files[i].name} 失败: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (importProjectId!==projectRef.current?.id) return [];
    if (created.length > 0) {
      mutateProject((prev) => ({ ...prev, data: { ...prev.data, nodes: [...prev.data.nodes, ...created] } }), true);
      setSelectedIds(created.map((n) => n.id));
    }
    return created;
  };

  const handleAddHistoryToCanvas = (item: HistoryItem) => {
    const c = viewportCenterWorld();
    const id = `${item.kind === 'video' ? 'video' : 'image'}-hist-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const node: CanvasNode = {
      id,
      type: item.kind === 'video' ? 'video' : 'image',
      model: 'Viewer',
      displayMode: 'full',
      x: c.x,
      y: c.y,
      width: 320,
      height: item.kind === 'video' ? 240 : 320,
      title: item.fileName,
      fileName: item.fileName,
      filePath: item.filePath,
      mediaUrl: item.url,
      mediaKind: item.kind,
      elapsedSeconds: item.elapsedSeconds,
      usedPrompt: item.recipe?.prompt || '',
      status: 'success'
    };
    mutateProject((prev) => ({ ...prev, data: { ...prev.data, nodes: [...prev.data.nodes, node] } }), true);
    setSelectedIds([id]);
  };

  const handleQuickSpawn = (sourceNode: CanvasNode, action: 'edit-image' | 'first-frame' | 'r2v' | 'extend') => {
    const targetType: NodeType = action === 'edit-image' ? 'image' : 'video';
    const gen = makeNode(targetType, Math.round(sourceNode.x + sourceNode.width + 88), Math.round(sourceNode.y));
    if (targetType === 'video') {
      gen.videoMode = action === 'first-frame' ? 'first-frame' : action === 'extend' ? 'extend' : 'reference-to-video';
      gen.title = action === 'first-frame' ? '首帧生视频' : action === 'extend' ? '视频续写' : '多参考生视频';
    } else {
      gen.title = '图片编辑';
    }
    const conn: CanvasConnection = { id: `c-${Date.now()}`, from: sourceNode.id, to: gen.id };
    mutateProject(
      (prev) => ({
        ...prev,
        data: { ...prev.data, nodes: [...prev.data.nodes, gen], connections: [...prev.data.connections, conn] }
      }),
      true
    );
    setSelectedIds([gen.id]);
  };

  const handleFloatingQuickGenerate = async (opts: {
    kind: 'image' | 'video';
    prompt: string;
    model: string;
    videoMode: 'reference-to-video' | 'first-frame' | 'first-last-frame';
    sourceNodes: CanvasNode[];
  }) => {
    if (!project) return;
    const rightEdge = Math.max(...opts.sourceNodes.map((n) => n.x + n.width));
    const avgY = opts.sourceNodes.reduce((sum, n) => sum + n.y, 0) / opts.sourceNodes.length;
    const gen = makeNode(opts.kind, Math.round(rightEdge + 88), Math.round(avgY));
    gen.prompt = opts.prompt;
    gen.model = opts.model;
    gen.referenceOrder = opts.sourceNodes.map((n) => n.id);
    if (opts.kind === 'video') gen.videoMode = opts.videoMode;

    const newConns: CanvasConnection[] = opts.sourceNodes.map((s, i) => ({
      id: `c-${Date.now()}-${i}`,
      from: s.id,
      to: gen.id
    }));

    const nextNodes = [...project.data.nodes, gen];
    const nextConns = [...project.data.connections, ...newConns];
    mutateProject(
      (prev) => ({ ...prev, data: { ...prev.data, nodes: nextNodes, connections: nextConns } }),
      true
    );
    await handleRunGenerator(gen, nextNodes, nextConns);
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const normalized = normalizeImportedProject(parsed);
      await flush();
      const { project: saved } = await api.createProject(normalized);
      await refreshProjects();
      selectProject(saved);
      setSelectedIds([]);
      notify(`已导入「${saved.projectTitle}」（${saved.data.nodes.length} 个节点）`);
      requestAnimationFrame(() => {
        const { pan, zoom } = fitAllViewport(saved.data.nodes, viewWidth(), window.innerHeight);
        mutateProject((prev) => ({ ...prev, data: { ...prev.data, pan, zoom } }), false);
      });
    } catch (e) {
      notify(`导入失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleExportJson = () => {
    if (!project) return;
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.projectTitle || 'tela-canvas'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const selectedMediaNodes = selectedIds.map(id=>project?.data.nodes.find(n=>n.id===id))
    .filter((n):n is CanvasNode=>!!n&&isMediaSourceNode(n));
  const activeJobCount = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;

  if (!project) {
    return (
      <div className="w-full h-full flex flex-col gap-3 items-center justify-center text-sm px-8 text-center" style={{ color: 'var(--text-secondary)' }}>
        {startupError ? <>
          <strong>工作台暂时无法连接后端</strong>
          <span>请检查站点的 /api 路由和登录状态。</span>
          <span className="max-w-lg break-all opacity-75">{startupError}</span>
          <button className="px-3 py-1.5 rounded-xl border cursor-pointer" onClick={()=>window.location.reload()}>重新连接</button>
        </> : startupReady ? <>
          <strong>还没有画布项目</strong>
          <button className="px-3 py-1.5 rounded-xl border cursor-pointer" onClick={async()=>{
            try {
              const {project:created}=await api.createProject({
                projectTitle:'新建广告',data:{pan:{x:80,y:60},zoom:1,nodes:[],connections:[],groups:[]}
              });
              selectProject(created);
              await refreshProjects();
            } catch (error) {
              setStartupError(error instanceof Error?error.message:'新建画布失败');
            }
          }}>新建画布</button>
        </> : '正在加载 Tela Canvas 工作台…'}
      </div>
    );
  }

  return (
    <div className="w-full h-full relative overflow-hidden tela-layout"
      style={{'--agent-space':assistant && screenWidth >= 900 ? panelWidth+'px' : '0px'} as React.CSSProperties}>
      <div className="w-full h-full relative" style={(adStage !== null || projectsOpen) ? { display: 'none' } : undefined}>
      <TopBar
        projectCount={projects.length}
        theme={theme}
        health={health}
        saving={saving}
        onOpenProjects={async () => {
          await flush();
          await refreshProjects();
          setProjectsOpen(true);
        }}
        onImportJson={handleImportJson}
        onExportJson={handleExportJson}
        onToggleTheme={async () => {
          const next = theme === 'light' ? 'dark' : 'light';
          setTheme(next);
          if (settings) {
            const res = await api.saveSettings({ theme: next });
            setSettings(res.settings);
          }
        }}
        onOpenSettings={() => { setSettingsTab('cloud'); setSettingsOpen(true); }}
      />

      <LeftRail
        onOpenAds={()=>openAd()}
        agentOpen={assistant}
        onAgent={() => setAssistant(v => !v)}
        activeDrawer={drawer}
        activeJobCount={activeJobCount}
        canUndo={undoStack.current.length > 0}
        canRedo={redoStack.current.length > 0}
        onAddNode={(type) => {
          const c = viewportCenterWorld();
          handleAddNodeAt(type, c.x, c.y);
        }}
        onAddGroup={() => {
          const c = viewportCenterWorld();
          handleAddGroupAt(c.x - 100, c.y - 60);
        }}
        onToggleDrawer={(d) => setDrawer((cur) => (cur === d ? 'none' : d))}
        onArrange={() => handleArrangeNodes('flow')}
        onFitAll={handleFitAll}
        onUndo={handleUndo}
        onRedo={handleRedo}
      />

      {drawer !== 'none' && (
        <SideDrawer
          mode={drawer}
          history={history}
          jobs={jobs}
          onClose={() => setDrawer('none')}
          onRefreshHistory={refreshHistory}
          onAddHistoryToCanvas={handleAddHistoryToCanvas}
          onDeleteHistory={async (id) => {
            await api.deleteHistory(id);
            setHistory((prev) => prev.filter((item) => item.id !== id));
          }}
          onPreviewMedia={(url, kind, title, meta) => setLightbox({ url, kind, title, meta })}
          onCancelJob={(id) => api.cancelJob(id)}
        />
      )}

      <div className="absolute inset-0" style={{right:'var(--agent-space)'}} ref={board}>
      <CanvasBoard
        nodes={project.data.nodes}
        connections={project.data.connections}
        groups={project.data.groups}
        pan={project.data.pan}
        zoom={project.data.zoom}
        selectedIds={selectedIds}
        models={models}
        onPanZoomChange={(pan, zoom) => mutateProject((prev) => ({ ...prev, data: { ...prev.data, pan, zoom } }), false)}
        onSelectIds={setSelectedIds}
        onUpdateNodes={(updater, rec) =>
          mutateProject((prev) => ({ ...prev, data: { ...prev.data, nodes: updater(prev.data.nodes) } }), Boolean(rec))
        }
        onUpdateGroups={(updater) =>
          mutateProject((prev) => ({ ...prev, data: { ...prev.data, groups: updater(prev.data.groups) } }), false)
        }
        onConnect={handleConnect}
        onDeleteConnection={(cid) =>
          mutateProject(
            (prev) => ({ ...prev, data: { ...prev.data, connections: prev.data.connections.filter((c) => c.id !== cid) } }),
            true
          )
        }
        onDeleteNode={(id) => deleteNodes([id])}
        onAddNodeAt={handleAddNodeAt}
        onAddGroupAt={handleAddGroupAt}
        onArrange={handleArrangeNodes}
        onFitAll={handleFitAll}
        onRunGenerator={(node) => {
          if (node.type === 'text' && node.adRole) {
            if (node.adRole === 'brief') { openAd(0); return; }
            if (node.adRole === 'shot') { openAd(1, node.adShotId); return; }
            if (node.adRole === 'prompts') { openAd(2, node.adShotId); return; }
          }
          void handleRunGenerator(node);
        }}
        onOpenAdNode={(node) => {
          if (node.adRole === 'film') { openAd(5); return; }
          if (node.adRole === 'image') { openAd(4, node.adShotId); return; }
          if (node.adRole === 'master-result') { openAd(3); return; }
          if (node.adRole === 'brief') { openAd(0); return; }
          if (node.adRole === 'shot') { openAd(1, node.adShotId); return; }
          if (node.adRole === 'prompts') { openAd(2, node.adShotId); return; }
          openAd();
        }}
        onCancelJob={(id) => api.cancelJob(id)}
        onUploadToNode={handleUploadToNode}
        onDropFilesOnCanvas={async (...args) => { await handleDropFilesOnCanvas(...args); }}
        onQuickSpawn={handleQuickSpawn}
        onPreview={(url, kind, title, meta) => setLightbox({ url, kind, title, meta })}
      />
      </div>

      <FloatingBar
        onAskAssistant={text=>{
          setAssistant(true);
          setAskAssistant({projectId:project.id,text,ids:selectedMediaNodes.map(n=>n.id)});
        }}
        selectedMediaNodes={selectedMediaNodes}
        models={models}
        onQuickGenerate={handleFloatingQuickGenerate}
      />

      <CanvasAssistant key={project.id} project={project} open={assistant} width={panelWidth}
        selectedIds={selectedIds} models={models} jobs={jobs} event={threadEvent} ask={askAssistant}
        onResize={setDockWidth} onClose={()=>setAssistant(false)}
        onFlush={flush} onNotify={notify} onPatch={mergeAgentData}
        onSettings={()=>{ setSettingsTab('chat'); setSettingsOpen(true); }} onLocate={(ids)=>locate(ids,ids.length===1)}
        onText={text=>{
          const c=viewportCenterWorld();
          const node={...makeNode('text',c.x,c.y),title:'助手文案',text,height:300};
          mutateProject(prev=>({...prev,data:{...prev.data,nodes:[...prev.data.nodes,node]}}),true);
          locate([node.id]);
        }}
        onMedia={files=>{
          const c=viewportCenterWorld();
          return handleDropFilesOnCanvas(files,c.x,c.y);
        }}
        onPreview={n=>{
          if(n.mediaUrl && n.mediaKind!=='audio') setLightbox({url:n.mediaUrl,kind:n.mediaKind==='video'?'video':'image',title:n.title||'创作结果',meta:n.fileName});
        }} />
      </div>

      {adStage!==null && !projectsOpen && <AdWorkbench key={project.id} project={project} models={models} jobs={jobs} stage={adStage} focusShot={adFocusShot}
        filmLabel={health?.adFilmLabel || (health?.tela?.ready ? 'Tela · MiniMax-H3' : '后端视频模型')}
        setStage={step=>{setAdStage(step);localStorage.setItem('tela.ad.stage.'+project.id,String(step));}}
        onClose={()=>setAdStage(null)}
        onOpenProjects={async () => {
          await flush();
          await refreshProjects();
          setProjectsOpen(true);
        }}
        onOpenChatSettings={() => { setSettingsTab('chat'); setSettingsOpen(true); }}
        onSave={setAdPlan} onFlush={flush} onGraph={applyAdGraph}
        onDeleteNode={(id)=>deleteNodes([id])}
        onSyncNodes={(updater)=>mutateProject(prev=>({...prev,data:{...prev.data,nodes:updater(prev.data.nodes)}}),false)}
        onNotify={notify} onLocate={ids=>{setAdStage(null);locate(ids,false);}}
        onUpload={files=>{
          const c=viewportCenterWorld();
          return handleDropFilesOnCanvas(files,c.x,c.y);
        }}
        onPreview={n=>{
          if(n.mediaUrl&&n.mediaKind!=='audio')setLightbox({url:n.mediaUrl,kind:n.mediaKind==='video'?'video':'image',title:n.title||n.fileName||'素材'});
        }} />}

      {projectsOpen && (
        <ProjectManager
          projects={projects}
          currentProjectId={project.id}
          onClose={() => setProjectsOpen(false)}
          onOpenProject={async (id, openAds) => {
            await flush();
            if (id !== project.id) {
              const { project: loaded } = await api.getProject(id);
              selectProject(loaded);
            }
            setProjectsOpen(false);
            if (openAds) openAd();
            else setAdStage(null);
          }}
          onCreateProject={async (openAds) => {
            await flush();
            const { project: created } = await api.createProject({
              projectTitle: openAds ? `新建广告 ${projects.length + 1}` : `新建画布 ${projects.length + 1}`,
              data: { pan: { x: 80, y: 60 }, zoom: 1, nodes: [], connections: [], groups: [] }
            });
            await refreshProjects();
            selectProject(created);
            setProjectsOpen(false);
            if (openAds) openAd(0);
          }}
          onRenameProject={async (id, title) => {
            const { project: renamed } = await api.renameProject(id, title);
            if (id === project.id) {
              projectRef.current = { ...projectRef.current!, projectTitle: renamed.projectTitle };
              setProject((prev) => (prev ? { ...prev, projectTitle: renamed.projectTitle } : prev));
            }
            await refreshProjects();
            notify(`已重命名为「${renamed.projectTitle}」`);
          }}
          onDuplicateProject={async (id) => {
            await flush();
            const { project: copy } = await api.duplicateProject(id);
            await refreshProjects();
            notify(`已复制项目「${copy.projectTitle}」`);
          }}
          onDeleteProjects={async (ids) => {
            await flush();
            for (const id of ids) {
              await api.deleteProject(id).catch(() => {});
            }
            const list = await refreshProjects();
            if (ids.includes(project.id) && list.length > 0) {
              const { project: next } = await api.getProject(list[0].id);
              selectProject(next);
            }
            notify(`已删除 ${ids.length} 个项目`);
          }}
          onExportProject={async (id) => {
            const doc = id === project.id ? project : (await api.getProject(id)).project;
            const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${doc.projectTitle || 'tela-canvas'}.json`;
            a.click();
            URL.revokeObjectURL(url);
          }}
          onImportJson={async (file) => {
            await handleImportJson(file);
            setProjectsOpen(false);
          }}
        />
      )}

      {settingsOpen && settings && (
        <SettingsModal
          settings={settings}
          initialTab={settingsTab}
          onSave={async (next) => {
            const res = await api.saveSettings(next);
            setSettings(res.settings);
            setModels(res.models);
            setHealth((prev) => (prev ? { ...prev, models: res.models } : prev));
            notify('模型与平台配置已保存');
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {lightbox && (
        <Lightbox
          url={lightbox.url}
          kind={lightbox.kind}
          title={lightbox.title}
          meta={lightbox.meta}
          onClose={() => setLightbox(null)}
        />
      )}

      {toast && (
        <div
          className="fixed top-18 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-2xl border text-xs font-medium backdrop-blur-md"
          style={{
            background: 'var(--accent)',
            color: 'var(--accent-fg)',
            borderColor: 'var(--border-subtle)',
            boxShadow: 'var(--float-shadow)'
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
