import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, CircleDashed, CopyPlus, Crosshair, Film, Image, Layers, LoaderCircle, Play, Plus, RotateCcw, Square, Trash2, Type } from 'lucide-react';
import type { CanvasNode, ModelOption, JobRecord } from '../types';
import type { Kind, Step, Message, Prefs, Ref, Run, RunningStep } from './types';
import { makeRefs } from './Composer';
import { formatDurationSec } from '../api';
import { Elapsed } from '../components/Elapsed';
import { IMAGE_RATIOS, VIDEO_RATIOS, VIDEO_DURATIONS } from '../utils/layout';
import { ModelOptions } from './Preferences';

const kinds={image:'生图',video:'视频',text:'文本'};
const runNames:Record<Run['status'],string>={placed:'已放入画布',running:'执行中',stopping:'正在停止',assembling:'合成成片中',cancelled:'已停止',failed:'有步骤未完成',completed:'已完成'};
const stageNames:Record<RunningStep['status'],string>={ready:'待执行',waiting:'等待上游',running:'排队中',completed:'完成',cancelled:'已停止',failed:'失败',skipped:'已跳过'};
const videoModes={'reference-to-video':'文生 / 参考视频','first-frame':'首帧生视频','first-last-frame':'首尾帧','extend':'视频续写'};
const stepIcon={image:Image,video:Film,text:Type};
type Props={
  message:Message; models:ModelOption[]; prefs:Prefs; nodes:CanvasNode[]; jobs:JobRecord[]; busy:boolean;
  chosen:string[];execute:(action:'place'|'run'|'resume'|'draft',steps:Step[],ids:string[])=>void; copy:()=>void; stop:()=>void;
  locate:(ids:string[])=>void;preview:(node:CanvasNode)=>void;attach:(node:CanvasNode)=>void;notify:(text:string)=>void;
  assemble:()=>void;
};
const makeStep=(kind:Kind,i:number,prefs:Prefs,previous?:Step):Step=>{
  const video=kind==='video';
  return {kind,key:'S'+i,title:kinds[kind]+' '+i,prompt:'',ratio:video?'16:9':'1:1',resolution:video?'832x480':'768x768',
    inputs:previous && previous.kind==='image' && video?[previous.key]:[],seconds:5,
    videoMode:previous?.kind==='image' && video?'first-frame':'reference-to-video',audioMode:'none',
    model:kind==='text'?'Plain Text':video?prefs.videoModel:prefs.imageModel};
};

function StepEditor({s,index,all,models,message,change,reorder,remove}:{
  s:Step;index:number;all:Step[];models:ModelOption[];message:Message;
  change:(patch:Partial<Step>)=>void;reorder:(by:number)=>void;remove:()=>void
}){
  const presets=s.kind==='video'?VIDEO_RATIOS:IMAGE_RATIOS;
  const inputs=[...message.refs.map(r=>({...r,name:r.label})),...all.slice(0,index).map(p=>({...p,name:p.key+' '+p.title}))].filter(r=>
    s.kind==='video'||['text','image'].includes(r.kind));
  const toggle=(key:string)=>{
    const ids=s.inputs.includes(key)?s.inputs.filter(k=>k!==key):[...s.inputs,key];
    const media=ids.map(k=>inputs.find(i=>i.key===k)?.kind).filter(k=>k!=='text');
    const videoMode=s.kind!=='video'?s.videoMode:
      media.length===1 && media[0]==='image'?'first-frame':media.length===1&&media[0]==='video'?'extend':'reference-to-video';
    change({inputs:ids,videoMode,audioMode:media.includes('audio')&&s.audioMode==='none'?'generate':s.audioMode});
  };
  return <div className="ta-editor ta-stack">
    <div className="ta-row">
      <input aria-label="步骤标题" maxLength={60} className="ta-field ta-grow" value={s.title} onChange={e=>change({title:e.target.value})}/>
      <button className="ta-icon" title="上移步骤" disabled={index===0} onClick={()=>reorder(-1)}><ArrowUp size={14}/></button>
      <button className="ta-icon" title="下移步骤" disabled={index===all.length-1} onClick={()=>reorder(1)}><ArrowDown size={14}/></button>
      <button className="ta-icon danger" title="删除步骤" disabled={all.length===1} onClick={remove}><Trash2 size={14}/></button>
    </div>
    <textarea aria-label="步骤提示词" rows={5} maxLength={4800} value={s.prompt} className="ta-field" placeholder={s.kind==='text'?'输入文字':'描述画面、构图、动作和光线'} onChange={e=>change({prompt:e.target.value})}/>
    {s.kind!=='text'&&<>
      {inputs.length>0&&<div className="ta-sub-stack">
        <span className="ta-dim">输入来源 · 按点选顺序连接</span>
        <div className="ta-wrap">
          {inputs.map(r=><button key={r.key} className="ta-chip" title={r.title} aria-pressed={s.inputs.includes(r.key)} onClick={()=>toggle(r.key)}>
            {s.inputs.includes(r.key)&&<b>{s.inputs.indexOf(r.key)+1}</b>}<span className="ta-ellipsis">{r.name}</span>
          </button>)}
        </div>
      </div>}
      <select className="ta-field" aria-label="步骤生成模型" value={s.model} onChange={e=>change({model:e.target.value})}>
        <ModelOptions models={models} kind={s.kind} value={s.model}/>
      </select>
      <div className="ta-row">
        <select className="ta-field ta-grow" aria-label="生成尺寸" value={s.resolution} onChange={e=>{
          const d=presets.find(r=>r.resolution===e.target.value);
          if(d) change({resolution:d.resolution,ratio:d.ratio});
        }}>{presets.map(p=><option key={p.resolution} value={p.resolution}>{p.label}</option>)}</select>
        {s.kind==='video'&&<select className="ta-field ta-seconds" aria-label="视频时长" value={s.seconds} onChange={e=>change({seconds:Number(e.target.value)})}>
          {VIDEO_DURATIONS.map(d=><option key={d.sec} value={d.sec}>{d.sec===2?'2.3':d.sec} 秒</option>)}
        </select>}
      </div>
      {s.kind==='video'&&<div className="ta-row">
        <select className="ta-field ta-grow" aria-label="视频模式" value={s.videoMode} onChange={e=>change({videoMode:e.target.value as Step['videoMode']})}>
          {Object.entries(videoModes).map(([id,label])=><option value={id} key={id}>{label}</option>)}
        </select>
        <select className="ta-field ta-grow" aria-label="音频" value={s.audioMode} onChange={e=>change({audioMode:e.target.value as Step['audioMode']})}>
          <option value="none">静音</option><option value="generate">生成声音</option><option value="forced">使用原音频</option>
        </select>
      </div>}
    </>}
  </div>;
}

export function PlanCard({message:m,models,prefs,jobs,nodes,busy,chosen,execute,copy,stop,locate,preview,attach,notify,assemble}:Props) {
  const run=m.run;
  const cacheKey='tela.agent.plan.'+m.id;
  const [draft,setDraft]=useState<{steps:Step[];refs:Ref[];dirty:boolean}>(()=>{
    try {
      const raw=sessionStorage.getItem(cacheKey);
      if(raw&&!m.run){
        const stored=JSON.parse(raw);
        if(Array.isArray(stored.steps)&&stored.stamp===(m.editedAt||0))return stored;
      }
    } catch {/* Optional cache */}
    return {steps:m.steps||[],refs:m.refs,dirty:false};
  });
  const [expanded,expand]=useState('');
  const [adding,setAdding]=useState(false);
  const steps=run?m.steps||[]:draft.steps;
  const refs=run?m.refs:draft.refs;
  const refIds=refs.map(r=>r.id);
  const save=(next:Step[],sources=refs)=>{
    const data={steps:next,refs:sources,dirty:true,stamp:m.editedAt||0};
    setDraft(data);
    try {sessionStorage.setItem(cacheKey,JSON.stringify(data));} catch {/* Optional cache */}
  };
  const rebind=()=>{
    const updated=makeRefs(nodes,chosen).map(({node,kind,label},i)=>({
      id:node.id,key:'R'+(i+1),title:node.title||node.fileName||label,label,kind,width:node.mediaWidth,height:node.mediaHeight
    }));
    const revised=steps.map(step=>{
      const inputs=step.inputs.filter(k=>k.startsWith('S')||updated.some(r=>r.key===k&&(step.kind==='video'||['image','text'].includes(r.kind))));
      return {...step,inputs};
    });
    save(revised,updated);
    expand(revised.find(s=>s.kind!=='text')?.key||'');
    notify('已更新方案素材，请在步骤里检查输入顺序');
  };
  const edit=(key:string,patch:Partial<Step>)=>save(steps.map(s=>s.key===key?{...s,...patch}:s));
  const reorder=(index:number,by:number)=>{
    const next=[...steps];
    const removed=next.splice(index,1)[0];
    if (by) next.splice(index+by,0,removed);
    else if(next.some(n=>n.inputs.includes(removed.key))&&!window.confirm('后续步骤将失去这个输入，仍要移除吗？'))return;
    const order=next.map(n=>n.key);
    if(next.some((s,i)=>s.inputs.some(k=>order.indexOf(k)>=i)))return notify('请把输入来源放在引用它的步骤之前');
    const rename=(k:string)=>k.startsWith('S')?'S'+(order.indexOf(k)+1):k;
    save(next.map(s=>({...s,key:rename(s.key),inputs:s.inputs.filter(k=>k.startsWith('R')||order.includes(k)).map(rename)})));
    expand(by?rename(removed.key):'');
  };
  const add=(kind:Kind)=>{
    const step=makeStep(kind,steps.length+1,prefs,steps.at(-1));
    save([...steps,step]); expand(step.key);setAdding(false);
  };
  const finalClip=run?.sequence?.outputId?nodes.find(n=>n.id===run.sequence?.outputId):undefined;
  const showAll=()=>run&&locate([...new Set([...run.steps.flatMap(s=>[s.genId,s.outputId]),...(finalClip?[finalClip.id]:[])])]);
  const rendered=run?.steps.filter(s=>s.status==='completed').length||0;
  const making=run?.status==='running'||run?.status==='stopping'||run?.status==='assembling';
  const numClips=run?.steps.filter(s=>s.kind==='video').length||0;
  const media=steps.filter(s=>s.kind!=='text');
  return <article className="ta-plan">
    <div className="ta-plan-head ta-row">
      <Layers size={15}/><strong>{run?runNames[run.status]:'创作方案'}</strong>
      <span className="ta-dim ta-grow">{run&&run.status!=='placed'?rendered+' / ':''}{steps.length} 步</span>
      {run?<button className="ta-btn ghost" title="在画布中查看整个方案" onClick={showAll}><Crosshair size={13}/>定位</button>:<>
        {draft.dirty&&<button disabled={busy} className="ta-btn ghost" onClick={()=>execute('draft',steps,refIds)}>保存草稿</button>}
        <button className="ta-btn ghost" disabled={steps.length>=16} onClick={()=>setAdding(!adding)}><Plus size={13}/>步骤</button></>}
    </div>
    {!run && (chosen.length>0 || refs.length>0) && chosen.join('|')!==refIds.join('|')&&
      <div className="ta-row ta-between ta-rebind">
        <span className="ta-dim ta-ellipsis" title={refs.map(r=>r.title).join('、')}>方案素材 {refs.length} 项</span>
        <button disabled={busy} className="ta-link" onClick={rebind}>{chosen.length?'换用输入框的 '+chosen.length+' 项引用':'移除方案引用'}</button>
      </div>}
    {adding&&!run&&<div className="ta-row ta-step-add">{(['text','image','video'] as Kind[]).map(k=>
      <button key={k} className="ta-btn ta-grow" onClick={()=>add(k)}>{kinds[k]}</button>)}</div>}
    {steps.map((s,i)=>{
      const exec=run?.steps[i];
      const job=exec?.jobId?jobs.find(j=>j.id===exec.jobId):undefined;
      const result=exec?nodes.find(n=>n.id===exec.outputId):undefined;
      const gen=exec?nodes.find(n=>n.id===exec.genId):undefined;
      const opened=expanded===s.key;
      const Icon=stepIcon[s.kind];
      const status=exec?.status;
      const ok=status==='completed', fail=status==='failed'||status==='cancelled'||status==='skipped';
      const StateIcon=ok?Check:fail?CircleAlert:status==='running'?LoaderCircle:CircleDashed;
      const summary=[kinds[s.kind],s.kind==='video'?(gen?.videoDurationSec||s.seconds)+' 秒':'',s.kind==='text'?'':(gen?.resolution||s.resolution).replace('x','×'),
        ...(!run && s.inputs.length?['引用 '+s.inputs.map(k=>refs.find(r=>r.key===k)?.label||k.replace(/^S(\d+)$/,'第$1步')).join('、')]:[])].filter(Boolean).join(' · ');
      const elapsed=exec?.elapsedSeconds||job?.elapsedSeconds;
      return <div key={s.key} className="ta-step" data-state={status}>
        <button className="ta-step-head" onClick={()=>expand(opened?'':s.key)} aria-expanded={opened}>
          <span className={'ta-step-icon '+s.kind}><Icon size={15}/></span>
          <span className="ta-grow">
            <span className="ta-ellipsis ta-step-name">{i+1}. {exec?.title||s.title}</span>
            <small className="ta-ellipsis">{summary}</small>
          </span>
          {status&&<span className="ta-stage"><StateIcon className={status==='running'?'ta-spin':''} size={13}/>
            {status==='running'&&job?.status==='running'?Math.round(job.percent)+'%':ok&&elapsed?formatDurationSec(elapsed):stageNames[status]}</span>}
          {opened?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
        </button>
        {status==='running'&&job&&<div className="ta-status-bar"><div style={{width:Math.max(3,job.percent)+'%'}}/><small>{job.phase} <Elapsed start={job.status==='running'?job.startedAt:0} seconds={elapsed}/></small></div>}
        {fail&&exec?.error&&<div className="ta-warn">{exec.error}</div>}
        {opened && (!run?<StepEditor s={s} index={i} message={{...m,refs}} all={steps} models={models} change={p=>edit(s.key,p)} reorder={n=>reorder(i,n)} remove={()=>reorder(i,0)}/>:
          <div className="ta-editor ta-stack">
            <div className="ta-read">{gen?.text||gen?.prompt||s.prompt}</div>
            {s.kind!=='text'&&<span className="ta-tip">{models.find(x=>x.id===(gen?.model||s.model))?.label||s.model}{s.kind==='video'?' · '+videoModes[gen?.videoMode||s.videoMode]:''}</span>}
            {gen&&<button className="ta-link" onClick={()=>locate([gen.id])}>查看画布节点 <ChevronRight size={13}/></button>}
          </div>)}
        {ok && result?.mediaUrl && <div className="ta-output">
          <button className="ta-output-preview" onClick={()=>preview(result)} aria-label="预览结果">
            {s.kind==='image'?<img loading="lazy" alt={s.title} src={result.mediaUrl}/>:<><video playsInline muted preload="metadata" src={result.mediaUrl+'#t=0.1'}/><Play size={19} fill="currentColor"/></>}
          </button>
          <div className="ta-row">
            <button className="ta-link" onClick={()=>locate([result.id])}><Crosshair size={13}/>查看结果</button>
            <button className="ta-link" onClick={()=>attach(result)}><Plus size={13}/>继续引用</button>
          </div>
        </div>}
      </div>;
    })}
    {run && ['failed','placed','cancelled'].includes(run.status) && media.length>0 && <p className="ta-tip ta-plan-note">{run.status==='placed'?'可先编辑画布节点和连线，再按画布执行。':'可先在画布修正参数。继续时保留成功结果，只运行未完成的步骤。'}</p>}
    {!run&&<p className="ta-tip ta-plan-note">点击步骤可改提示词、模型、尺寸和引用。</p>}
    {run?.status==='completed'&&numClips>1&&(finalClip?<div className="ta-step">
      <div className="ta-plan-head ta-row"><Film size={15}/><strong>合成成片</strong><span className="ta-dim">{numClips} 段 · {finalClip.mediaDuration?.toFixed(1)} 秒</span></div>
      <div className="ta-output">
        <button className="ta-output-preview" onClick={()=>preview(finalClip)} title="播放成片">
          <video playsInline muted preload="metadata" src={finalClip.mediaUrl+'#t=0.1'}/><Play size={19} fill="currentColor"/>
        </button>
        <div className="ta-row">
          <button className="ta-link" onClick={()=>locate([finalClip.id])}>定位成片</button>
          <button className="ta-link" onClick={()=>attach(finalClip)}>继续引用</button>
          <a className="ta-link" download={finalClip.fileName} href={finalClip.mediaUrl}>下载 MP4</a>
        </div>
      </div></div>:<div className="ta-plan-note ta-tip">
        {run.sequence?.error&&<p className="ta-warn">{run.sequence.error}</p>}
        可按步骤顺序拼接 {numClips} 段视频。沿用首段尺寸，比例不同会补黑边，保留所有原片。
      </div>)}
    <div className="ta-row ta-plan-actions">
      {!run ? <>
        {!!media.length&&<button disabled={busy} className="ta-btn" onClick={()=>execute('place',steps,refIds)}>只放画布</button>}
        <button disabled={busy} className="ta-btn primary ta-grow" onClick={()=>execute(media.length?'run':'place',steps,refIds)}>
          {media.length?<><Play size={13} fill="currentColor"/>执行方案</>:'放入画布'}
        </button>
      </>:making?
        <button className="ta-btn ta-grow danger" disabled={run.status==='stopping'} onClick={stop}><Square size={12} fill="currentColor"/>{run.status==='assembling'?'停止合成':'停止方案'}</button>:<>
          <button className="ta-btn ta-grow" disabled={busy} onClick={copy}><CopyPlus size={14}/>再做一版</button>
          {run.status==='completed'&&numClips>1&&!finalClip&&<button disabled={busy} className="ta-btn primary ta-grow" onClick={assemble}><Film size={14}/>合成成片</button>}
          {run.status!=='completed'&&!!media.length&&<button disabled={busy} className="ta-btn primary ta-grow" onClick={()=>execute('resume',steps,refIds)}>
            {run.status==='placed'?<><Play size={13}/>按画布执行</>:<><RotateCcw size={13}/>继续执行</>}
          </button>}
        </>}
    </div>
  </article>;
}
