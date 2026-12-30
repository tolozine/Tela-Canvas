import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Check, ChevronDown, Cloud, Copy, Cpu, History, LoaderCircle, MessageSquarePlus, Pencil, RefreshCw, Type, X } from 'lucide-react';
import type { CanvasNode } from '../types';
import type { AgentProps, Config, Message, Mode, Prefs, Step, Thread, ThreadSummary } from './types';
import { agentApi, errorText } from './api';
import { AssistantMark } from './AssistantMark';
import { ModelMenu, Preferences } from './Preferences';
import { PlanCard } from './PlanCard';
import { Composer, kindOf, makeRefs } from './Composer';
import { Answer, ThreadPicker, Welcome } from './Conversation';
import './assistant.css';

const newThread='new';
const running=(m:Message)=>m.run?.status==='running'||m.run?.status==='stopping'||m.run?.status==='assembling';
const busyThread=(t:Thread|null)=>t?.messages.some(m=>m.pending||running(m))||false;
const modeName={auto:'智能',chat:'对话',plan:'规划',image:'生图',video:'视频'};

// Resolve explicit follow-ups only within this conversation. The proposed input
// is always shown as a removable chip before the next message can be sent.
function previousInputs(t:Thread|null,nodes:CanvasNode[],text:string){
  if(!t||!text.trim())return [];
  const source=[...t.messages].reverse();
  const output=source.flatMap(m=>(m.run?.steps||[]).filter(s=>s.status==='completed'&&s.kind!=='text').reverse());
  const available=(key:string)=>nodes.some(n=>n.id===key&&kindOf(n));
  if(/(?:上次|刚才|沿用|继续用|还是用|原来|之前).{0,6}(?:参考图|参考素材|附件|原图)/.test(text)){
    return source.find(m=>m.refs.length)?.refs.map(r=>r.id).filter(available)||[];
  }
  const wantsVideo=/(?:上[一个条段]*|刚才|刚生成|之前|这|那).{0,4}(?:视频|短片|片段)|续写(?:这段|刚才的|上[一段]+)?视频/.test(text);
  const wantsImage=/(?:上[一张幅个]*|刚才|刚生成|之前|这|那).{0,4}(?:图片?|海报|主视觉|首帧|画面)|让它动起来|以它为首帧/.test(text);
  if(!wantsImage&&!wantsVideo)return [];
  const kind=wantsImage?'image':'video';
  const latest=output.find(s=>s.kind===kind&&available(s.outputId));
  const key=latest?.outputId||source.flatMap(m=>m.refs).find(r=>r.kind===kind&&available(r.id))?.id;
  return key?[key]:[];
}

export function CanvasAssistant(props:AgentProps) {
  const {project,models,jobs,open,width,event,onClose,onResize,onFlush,onPatch,onLocate,onText,onMedia,onSettings,onNotify,onPreview}=props;
  const id=project.id;
  const storage='tela.agent.active.'+id;
  const nodes=project.data.nodes;
  const [config,setConfig]=useState<Config|null>(null);
  const [changing,setChanging]=useState(false);
  const [threads,setThreads]=useState<ThreadSummary[]>([]);
  const [thread,setThread]=useState<Thread|null>(null);
  const [loading,setLoading]=useState(true);
  const [pane,setPane]=useState<''|'model'|'history'|'prefs'|'services'>('');
  const [error,setError]=useState('');
  const [mode,setMode]=useState<Mode>('auto');
  const [draft,setDraft]=useState('');
  const [chosen,setChosen]=useState<string[]>([]);
  const [ignorePrevious,setIgnorePrevious]=useState(false);
  const [sending,setSending]=useState(false);
  const [phase,setPhase]=useState('');
  const [stream,setStream]=useState('');
  const [uploading,setUploading]=useState(false);
  const [acting,setActing]=useState(false);
  const [stopping,setStopping]=useState(false);
  const [drag,setDrag]=useState(false);
  const [below,setBelow]=useState(false);
  const [serial,setSerial]=useState(0);
  const [copied,setCopied]=useState('');
  const input=useRef<HTMLTextAreaElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const follow=useRef(true);
  const live=useRef(true);
  const latest=useRef(project);
  latest.current=project;
  const sendLock=useRef(false);
  const active=useRef<Thread|null>(null);
  const loadingSeq=useRef(0);
  const configSeq=useRef(0);
  const opLock=useRef(false);
  const selection=props.selectedIds.join('\n');
  const previousSelection=useRef('');
  const prefs=config?.prefs;
  const planner=config?.models.find(m=>m.id===prefs?.model);
  const last=thread?.messages.at(-1);
  const suggested=chosen.length||ignorePrevious?[]:previousInputs(thread,nodes,draft);
  const visibleIds=chosen.length?chosen:suggested;
  const making=thread?.messages.find(running);
  const hasTask=busyThread(thread);
  const busy=sending||acting||changing||hasTask||loading;
  const closeMenus=useCallback(()=>{setPane(p=>p==='model'||p==='history'?'':p);setSerial(n=>n+1);},[]);
  const fail=(e:unknown)=>setError(errorText(e));
  const saveThread=(t:Thread|null)=>{
    active.current=t;
    setThread(t);
    localStorage.setItem(storage,t?.id||newThread);
    if(t) setThreads(items=>[{id:t.id,title:t.title,updatedAt:t.updatedAt,count:t.messages.length,busy:busyThread(t)},...items.filter(x=>x.id!==t.id)]);
  };
  const merge=(t:Thread)=>{
    if(t.projectId===id&&(!active.current||active.current.id===t.id&&active.current.updatedAt<=t.updatedAt))saveThread(t);
  };
  const load=useCallback(async (target?:string,background=false)=>{
    const n=++loadingSeq.current;
    if(!background)setLoading(true);
    try {
      const result=await agentApi.threads(id,target===newThread?undefined:target);
      if(!live.current||n!==loadingSeq.current)return;
      setThreads(result.threads);
      if(background){
        if(active.current?.id===result.thread?.id&&result.thread && !sendLock.current && !opLock.current)merge(result.thread);
      }else{
        follow.current=true;
        saveThread(target===newThread?null:result.thread);
        setError('');
        setDraft('');setStream('');setPhase('');setIgnorePrevious(false);setChosen([]);
        if(!active.current)previousSelection.current='';
      }
    }catch(e){
      if(!background && n===loadingSeq.current) {
        if(target && target!==newThread){localStorage.removeItem(storage);void load();}else fail(e);
      }
    }finally{if(n===loadingSeq.current&&!background)setLoading(false);}
  },[id]);
  const loadConfig=useCallback(async(refresh=false)=>{
    const seq=++configSeq.current;
    if(refresh)setChanging(true);
    try{
      const c=await agentApi.config(refresh);
      if(seq===configSeq.current && live.current){setConfig(c);if(refresh)setError('');}
    }catch(e){if(live.current)fail(e);}
    finally{if(refresh)setChanging(false);}
  },[]);
  useEffect(()=>{
    live.current=true;
    void load(localStorage.getItem(storage)||undefined);
    return ()=>{live.current=false;};
  },[load,storage]);
  useEffect(()=>{ if(open)void loadConfig(); },[open,models,loadConfig]);
  useEffect(()=>{
    const onUpdated=()=>{ void loadConfig(); };
    window.addEventListener('tela-agent-config-updated',onUpdated);
    return ()=>window.removeEventListener('tela-agent-config-updated',onUpdated);
  },[loadConfig]);
  useEffect(()=>{
    if(!open){setPane('');setSerial(n=>n+1);return;}
    if(!loading&&!sending&&thread) void load(thread.id,true);
    const click=(e:PointerEvent)=>{
      if(!(e.target as Element)?.closest('.ta-pop, [data-menu]'))closeMenus();
    };
    const key=(e:KeyboardEvent)=>{
      if(e.key!=='Escape'||e.isComposing)return;
      setPane('');setSerial(n=>n+1);
    };
    document.addEventListener('pointerdown',click);window.addEventListener('keydown',key);
    return ()=>{document.removeEventListener('pointerdown',click);window.removeEventListener('keydown',key);};
  },[open,closeMenus]);
  useEffect(()=>{
    if(loading||sending||acting||!thread||event?.projectId!==id||event.threadId!==thread.id||event.updatedAt<thread.updatedAt)return;
    void load(thread.id,true);
  },[event,loading,sending,acting,id,thread?.id,load]);
  useEffect(()=>{
    if(!thread||!hasTask||sending||loading)return;
    const timer=window.setInterval(()=>void load(thread.id,true),4000);
    return ()=>window.clearInterval(timer);
  },[thread?.id,hasTask,loading,sending,load]);
  useEffect(()=>{
    if(!open || selection===previousSelection.current)return;
    previousSelection.current=selection;
    const selected=makeRefs(nodes,props.selectedIds);
    if(selected.length)setChosen(selected.slice(0,12).map(r=>r.node.id));
    else if(!selection)setChosen([]);
    if(selected.length>12)onNotify('已引用前 12 个节点');
  },[open,selection]);
  useEffect(()=>{
    if(chosen.some(key=>!nodes.some(n=>n.id===key)))setChosen(chosen.filter(key=>nodes.some(n=>n.id===key)));
  },[nodes,chosen]);
  useLayoutEffect(()=>{
    if(follow.current&&scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;
  },[thread,stream,open,loading,phase,acting,!!config]);
  useEffect(()=>{
    const box=scroll.current;
    const messages=box?.querySelector('.ta-messages');
    if(!box||!messages)return;
    const resize=new ResizeObserver(()=>{
      if(follow.current)box.scrollTop=box.scrollHeight;
      else setBelow(box.scrollHeight-box.scrollTop-box.clientHeight>64);
    });
    resize.observe(messages);
    return ()=>resize.disconnect();
  },[open,loading,thread?.id]);
  useLayoutEffect(()=>{
    const box=input.current;
    if(!box)return;
    box.style.height='auto';
    box.style.height=Math.min(195,Math.max(62,box.scrollHeight))+'px';
  },[draft,open,width]);
  const select=(ids:string[])=>{
    if(ids.length>12)onNotify('每次最多引用 12 个节点');
    setIgnorePrevious(ids.length===0);
    setChosen([...new Set(ids)].slice(0,12));
  };
  useEffect(()=>{
    const request=props.ask;
    if(!request||request.projectId!==id)return;
    select(request.ids);
    if(request.text.trim())setDraft(request.text);
    setPane('');setMode('auto');setError('');
    input.current?.focus();
  },[props.ask]);
  const attach=(n:CanvasNode)=>{
    if(!kindOf(n))return;
    select([...visibleIds,n.id]);input.current?.focus();
  };
  const upload=async(files:File[])=>{
    if(uploading)return;
    const filtered=files.filter(f=>/^(image|video|audio)\//.test(f.type)||/\.(mp[34]|m4[av]|mov|wav|ogg|flac|webm|mkv|jpe?g|png|webp|bmp|avif)$/i.test(f.name));
    if(!filtered.length)return setError('请选择图片、视频或音频文件');
    const free=12-visibleIds.length;
    if(free<=0)return onNotify('一次最多引用 12 个节点');
    if(filtered.length>free)onNotify('本次仅添加前 '+free+' 个素材');
    setUploading(true); setError('');closeMenus();
    try{
      const added=await onMedia(filtered.slice(0,free));
      if(added.length){
        previousSelection.current=added.map(n=>n.id).join('\n');
        select([...visibleIds,...added.map(n=>n.id)]);
      }
      input.current?.focus();
    }catch(e){fail(e);}finally{setUploading(false);}
  };
  const update=async(patch:Partial<Prefs>)=>{
    if(changing)return;
    ++configSeq.current;setChanging(true);setError('');
    if(patch.model)closeMenus();
    try{setConfig(await agentApi.save({prefs:patch}));}
    catch(e){fail(e);}finally{setChanging(false);}
  };
  const create=()=>{
    ++loadingSeq.current;
    saveThread(null);setLoading(false);setError('');setDraft('');setPhase('');setStream('');closeMenus();
    setMode('auto');setChosen([]);setIgnorePrevious(false);input.current?.focus();
  };
  const edit=async(key:string,action:'delete'|'rename',title?:string)=>{
    try{
      const list=await agentApi.edit(id,key,action,title);
      setThreads(list.threads);
      if(thread?.id===key){
        if(action==='delete')create();
        else if(title)void load(key,true);
      }
    }catch(e){fail(e);}
  };
  const doAction=async(fn:()=>Promise<void>)=>{
    if(opLock.current)return;
    setActing(true);opLock.current=true;setError('');
    try{await fn();}catch(e){fail(e);}finally{opLock.current=false;setActing(false);}
  };
  const getCenter=()=>{
    const data=latest.current.data;
    return {x:((innerWidth-(innerWidth>=900&&open?width:0))/2-data.pan.x)/data.zoom,y:(innerHeight/2-data.pan.y)/data.zoom};
  };
  const execute=async(t:Thread,m:Message,action:'place'|'run'|'resume'|'draft',steps:Step[],refIds:string[])=>{
    await doAction(async()=>{
      if(action==='draft'){
        await onFlush();
        const result=await agentApi.draft({projectId:id,threadId:t.id,messageId:m.id,steps,refIds});
        merge(result.thread);
        sessionStorage.removeItem('tela.agent.plan.'+m.id);
        onNotify('方案已保存到当前对话');
        return;
      }
      const external=action==='resume'?m.run?.steps.filter(s=>s.kind!=='text'&&s.status!=='completed')
        .map(s=>latest.current.data.nodes.find(n=>n.id===s.genId)?.model||s.model):steps.filter(s=>s.kind!=='text').map(s=>s.model);
      const other=[...new Set((external||[]).filter(x=>x!=='tela:minimax-h3'))];
      const ask=action!=='place' && other.length>0;
      if(ask && !window.confirm('本次将调用 '+other.map(k=>models.find(o=>o.id===k)?.label||k).join('、')+'，会向对应服务发送提示词和关联素材，可能产生费用。确认执行？'))return;
      await onFlush();
      const result=await agentApi.execute({projectId:id,threadId:t.id,messageId:m.id,action,allowExternal:ask,
        steps,refIds,center:getCenter(),requestId:crypto.randomUUID()});
      if(!live.current)return;
      merge(result.thread);
      if(result.patch)onPatch(id,result.patch);
      if(action!=='resume')sessionStorage.removeItem('tela.agent.plan.'+m.id);
      onNotify(action==='place'?'方案已放入画布':action==='resume'?'已继续执行未完成的步骤':'方案已加入生成队列');
    });
  };
  const stop=async()=>{
    const t=active.current;if(!t||stopping)return;
    setStopping(true);setError('');
    try{
      const m=t.messages.find(running);
      if(m?.run)merge((await agentApi.stop(id,t.id,m.run.id)).thread);
      else {setPhase('正在停止回答');await agentApi.cancel(id,t.id);}
    }catch(e){fail(e);void load(t.id,true);}finally{setStopping(false);}
  };
  const send=async()=>{
    const value=draft.trim();
    if(busy||sendLock.current||uploading||!value||!planner||!prefs)return;
    const ids=makeRefs(latest.current.data.nodes,visibleIds).map(r=>r.node.id);
    if(!planner.local){
      const now=[planner.id,planner.group,planner.key].join('/');
      if(sessionStorage.getItem('tela.agent.approved')!==now){
        if(!window.confirm('发送到 '+planner.group+' 的 '+planner.name+'？该服务会收到本次对话、近期历史、创作偏好和引用信息。开启画布摘要或读取预览图后，也将发送相应内容。可能产生费用。本次窗口记住此选择。'))return;
        sessionStorage.setItem('tela.agent.approved',now);
      }
    }
    closeMenus();setError('');setSending(true);sendLock.current=true;setPhase('正在准备素材');setStream('');
    follow.current=true;
    try {
      await onFlush();
      if(!live.current)return;
      await agentApi.send({projectId:id,threadId:thread?.id,message:value,refIds:ids,mode,auto:prefs.autoRun,center:getCenter(),
        model:planner.id,vision:planner.vision&&prefs.vision,canvasContext:prefs.canvasContext,allowRemote:!planner.local},e=>{
        if(!live.current)return;
        if(e.type==='start'){saveThread(e.thread);setDraft('');setIgnorePrevious(false);}
        if(e.type==='phase')setPhase(e.text);
        if(e.type==='text')setStream(e.text);
        if(e.type==='done'){
          merge(e.thread);
          if(e.patch)onPatch(id,e.patch);
        }
      });
    }catch(e){fail(e);}
    finally{sendLock.current=false;setSending(false);setStream('');setPhase('');}
  };
  const fill=(next:Mode,text:string,refs?:string[])=>{
    setMode(next);setDraft(text);
    if(refs)select(refs.filter(r=>nodes.some(n=>n.id===r)));
    input.current?.focus();
  };
  const copyText=async(m:Message)=>{
    try{await navigator.clipboard.writeText(m.text);setCopied(m.id);setTimeout(()=>setCopied(''),1800);}
    catch{onNotify('无法写入剪贴板，可选中文字复制');}
  };
  if(!open)return null;
  const settings=pane==='prefs'||pane==='services';
  const noPlanner=config&&!planner;
  return <aside className="ta-assistant" aria-label="画布助手" style={{width}}
    onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();setDrag(true);}}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDrag(false);}}
    onDrop={e=>{e.preventDefault();setDrag(false);if(e.dataTransfer.files.length)void upload(Array.from(e.dataTransfer.files));}}>
    <div role="separator" aria-label="调整助手宽度" aria-orientation="vertical" className="ta-resize"
      onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)&&e.buttons===1)onResize(Math.max(354,Math.min(innerWidth-e.clientX,innerWidth-530,740)));}}/>
    <div className="ta-head ta-row" data-menu>
      <h1>画布助手</h1>
      <div className="ta-grow"/>
      <button type="button" className="ta-current" aria-label="选择助手模型" title={planner?.group||'选择对话模型'} aria-expanded={pane==='model'}
        disabled={!config} onClick={()=>{setSerial(n=>n+1);setPane(pane==='model'?'':'model');}}>
        {planner&&!planner.local?<Cloud size={15} className="ta-purple"/>:<Cpu size={15} className="ta-purple"/>}
        <span className="ta-ellipsis">{planner?.name || (config?'选择模型':'读取模型…')}</span><ChevronDown size={14}/>
      </button>
      <div className="ta-thread-controls">
        <button className="ta-icon" title="新建对话" aria-label="新建对话" onClick={create} disabled={sending||acting||loading}><MessageSquarePlus size={16}/></button>
        <button className="ta-icon" title="历史对话" aria-label="历史对话" disabled={sending||acting||loading}
          onClick={()=>{setSerial(n=>n+1);setPane(pane==='history'?'':'history');if(pane!=='history')void load(thread?.id||newThread,true);}}><History size={16}/></button>
      </div>
      <button type="button" title="收起画布助手" className="ta-icon ta-close" onClick={onClose}><X size={18}/></button>
      {pane==='model'&&config&&<ModelMenu config={config} planner={planner} busy={changing||sending}
        update={update} refresh={()=>loadConfig(true)} manage={()=>setPane('services')}/>}
      {pane==='history'&&<ThreadPicker list={threads} active={thread?.id} choose={key=>{closeMenus();void load(key);}} edit={edit}/>}
    </div>
    <div className="ta-main" ref={scroll} onScroll={e=>{
      const box=e.currentTarget;
      follow.current=box.scrollHeight-box.scrollTop-box.clientHeight<64;
      setBelow(!follow.current);
    }}>
      {loading?<div className="ta-empty">正在读取项目对话…</div>:!thread?.messages.length ?
        <Welcome fill={fill} selected={chosen.length>0}/>:<div className="ta-messages">
          {thread.messages.map((m,i)=>{
            const user=m.role==='user';
            const request=thread.messages[i-1];
            const text=m.pending&&last===m?stream:m.text;
            return user?<div className="ta-user" key={m.id}>
              <div className="ta-user-box">
                {!!m.refs.length&&<div className="ta-wrap">{m.refs.map(r=><button className="ta-chip" title={r.title} key={r.id} onClick={()=>onLocate([r.id])}>{r.label} · <span className="ta-ellipsis">{r.title}</span></button>)}</div>}
                {m.text}
              </div>
              <div className="ta-message-actions">
                <span>{modeName[m.mode]}</span>
                <button className="ta-icon" title="重新编辑" onClick={()=>fill(m.mode,m.text,m.refs.map(r=>r.id))}><Pencil size={13}/></button>
                <button className="ta-icon" title="复制需求" onClick={()=>copyText(m)}>{copied===m.id?<Check size={13}/>:<Copy size={13}/>}</button>
              </div>
            </div>:<div className="ta-reply" key={m.id}>
              <div className="ta-reply-name ta-row"><AssistantMark size={25}/><strong>画布助手</strong><small className="ta-ellipsis">{m.modelName||planner?.name}</small>{!!m.previewCount&&<small>已读 {m.previewCount} 帧</small>}</div>
              {text&&<Answer text={text}/>}
              {m.pending&&<div className="ta-phase" role="status"><LoaderCircle className="ta-spin" size={14}/>{phase||'正在处理请求…'}</div>}
              {m.error&&<div className="ta-warn">{m.error}</div>}
              {m.autoError&&<div className="ta-warn">{m.autoError}</div>}
              {!!m.steps?.length&&prefs&&<PlanCard key={m.id+'-'+(m.editedAt||0)} message={m} models={models} prefs={prefs} nodes={nodes} jobs={jobs} busy={busy} chosen={visibleIds}
                execute={(action,steps,refIds)=>execute(thread,m,action,steps,refIds)}
                assemble={()=>doAction(async()=>{
                  await onFlush();
                  const res=await agentApi.assemble(id,thread.id,m.id);
                  merge(res.thread);
                })}
                copy={()=>doAction(async()=>{const res=await agentApi.copy(id,thread.id,m.id);follow.current=true;merge(res.thread);})}
                locate={onLocate} preview={onPreview} attach={attach} notify={onNotify} stop={stop}/>}
              {!m.pending&&<div className="ta-message-actions">
                {m.text&&<><button className="ta-icon" title="复制回答" onClick={()=>copyText(m)}>{copied===m.id?<Check size={14}/>:<Copy size={14}/>}</button>
                  <button className="ta-link" onClick={()=>onText(m.text)}><Type size={14}/>放为文本</button></>}
                {request?.role==='user'&&<button className="ta-link" onClick={()=>fill(request.mode,request.text,request.refs.map(r=>r.id))}><RefreshCw size={12}/>{m.error?'编辑后重试':'重用需求'}</button>}
              </div>}
            </div>;
          })}
        </div>}
    </div>
    <div className="ta-notices">
      {below&&<button className="ta-to-end" title="回到最新消息" onClick={()=>{follow.current=true;scroll.current?.scrollTo({top:scroll.current.scrollHeight,behavior:'smooth'});}}><ArrowDown size={15}/></button>}
      {noPlanner&&<button className="ta-warn" onClick={()=>setPane('services')}>所选模型不可用，点击此处配置对话模型</button>}
      {error&&<div className="ta-warn ta-row" role="alert"><span className="ta-grow">{error}</span>
        {!config&&<button className="ta-link" onClick={()=>loadConfig(true)}>重试</button>}
        <button className="ta-icon" title="关闭提示" onClick={()=>setError('')}><X size={14}/></button></div>}
    </div>
    <Composer nodes={nodes} chosen={visibleIds} setChosen={select} mode={mode} setMode={setMode} config={config} planner={planner}
      busy={busy} stopping={stopping||making?.run?.status==='stopping'} canStop={!!last?.pending||!!making} generating={!!making}
      upload={upload} uploading={uploading} input={input} value={draft} change={t=>{setDraft(t);if(!t)setIgnorePrevious(false);}} submit={send} stop={stop}
      toggleVision={()=>{if(planner?.vision)void update({vision:!prefs?.vision});else setPane('model');}}
      cancelMenu={serial} settings={()=>{closeMenus();setPane('prefs');}}/>
    {settings&&config&&<Preferences config={config} startTab={pane} models={models} onSettings={onSettings}
      onClose={()=>setPane('')} saved={c=>{setConfig(c);setPane('');setError('');onNotify('助手设置已保存');}}/>}
    {drag&&<div className="ta-drop">松开即可添加到画布并引用</div>}
  </aside>;
}
