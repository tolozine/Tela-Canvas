import { useRef, useState, type RefObject } from 'react';
import { ArrowLeft, ArrowUp, AudioLines, Check, ChevronDown, CirclePlus, Cloud, Eye, EyeOff, Film, Image, Layers, LoaderCircle, MessagesSquare, Plus, Search, SlidersHorizontal, Sparkles, Square, Type, Upload, X } from 'lucide-react';
import type { CanvasNode } from '../types';
import type { Config, Mode, Planner, Ref } from './types';

const modes = {
  auto: {name:'智能',icon:Sparkles,hint:'根据需求选择对话或制作方案'},
  chat: {name:'对话',icon:MessagesSquare,hint:'只讨论，不生成画布节点'},
  plan: {name:'规划',icon:Layers,hint:'拆分镜头并设计工作流'},
  image:{name:'生图',icon:Image,hint:'只设计图片生成步骤'},
  video:{name:'视频',icon:Film,hint:'创建视频或图生视频方案'}
};
const placeholders:Record<Mode,string>={
  auto:'问问题，或描述你想搭建的工作流…',chat:'和助手讨论创意、风格或提示词…',
  plan:'描述目标、时长和镜头，助手会拆成步骤…', image:'描述画面，或引用图1、图2进行编辑…', video:'描述主体动作、镜头和时长…'
};
export function kindOf(n:CanvasNode):Ref['kind']|null {
  if(n.model==='Viewer'||n.type==='load_image'||n.displayMode==='full'){
    if(!n.mediaUrl && !n.filePath)return null;
    return n.mediaKind==='audio'?'audio':n.mediaKind==='video'||n.type==='video'?'video':'image';
  }
  return (n.text||n.prompt||n.usedPrompt)?.trim()?'text':null;
}
export function makeRefs(nodes:CanvasNode[],ids:string[]){
  const counts={image:0,video:0,text:0,audio:0};
  const names={image:'图',video:'视频',text:'文字',audio:'音频'};
  const all=new Map(nodes.map(n=>[n.id,n]));
  return ids.flatMap(id=>{
    const n=all.get(id),kind=n&&kindOf(n);
    if(!n||!kind)return [];
    return [{node:n,kind,label:names[kind]+(++counts[kind])}];
  });
}
function Thumb({n}:{n:CanvasNode}){
  const kind=kindOf(n);
  if(kind==='image'&&n.mediaUrl?.startsWith('/'))return <img alt="" loading="lazy" className="ta-thumb" src={n.mediaUrl}/>;
  const Icon=kind==='video'?Film:kind==='audio'?AudioLines:kind==='image'?Image:Type;
  return <span className="ta-thumb"><Icon size={15}/></span>;
}
type Props={
  nodes:CanvasNode[]; chosen:string[]; setChosen:(ids:string[])=>void; mode:Mode; setMode:(m:Mode)=>void;
  planner?:Planner; config:Config|null; busy:boolean; stopping:boolean; generating:boolean; canStop:boolean;
  upload:(files:File[])=>void; uploading:boolean; input:RefObject<HTMLTextAreaElement|null>; settings:()=>void;
  value:string;change:(s:string)=>void;submit:()=>void;stop:()=>void;toggleVision:()=>void; cancelMenu:number;
};
export function Composer({nodes,chosen,setChosen,mode,setMode,planner,config,busy,stopping,generating,canStop,upload,uploading,input,settings,value,change,submit,stop,toggleVision,cancelMenu}:Props){
  const file=useRef<HTMLInputElement>(null);
  const [which,setWhich]=useState<{name:string;serial:number}>();
  const [search,setSearch]=useState('');
  const popup=which?.serial===cancelMenu?which.name:'';
  const menu=(name:string)=>setWhich(popup===name||!name?undefined:{name,serial:cancelMenu});
  const refs=makeRefs(nodes,chosen);
  const active=modes[mode];
  const Icon=active.icon;
  const prefs=config?.prefs;
  const hasVisual=refs.some(r=>r.kind==='image'||r.kind==='video');
  const move=(i:number)=>{
    const next=[...chosen];[next[i-1],next[i]]=[next[i],next[i-1]];setChosen(next);
  };
  const attach=(id:string)=>setChosen(chosen.includes(id)?chosen.filter(k=>k!==id):[...chosen,id]);
  const rows=popup==='refs'?nodes.filter(n=>kindOf(n)&&[n.title,n.fileName,n.prompt,n.text].some(x=>x?.toLowerCase().includes(search.trim().toLowerCase())) ||
    (kindOf(n)&&!search.trim())):[];
  return <footer className="ta-footer">
    {planner&&!planner.local&&<div className="ta-cloud"><Cloud size={13}/>将发送对话、偏好和引用信息至 {planner.group}{prefs?.vision&&hasVisual?'，含预览图':''}</div>}
    <div className="ta-composer">
      {refs.length>0&&<div className="ta-wrap ta-ref-tray">
        {refs.map(({node:n,label},i)=><div key={n.id} className="ta-ref" title={n.title || n.fileName}>
          {i>0&&<button type="button" title="向前移动引用" onClick={()=>move(i)}><ArrowLeft size={12}/></button>}
          <button type="button" title={'插入'+label} onClick={()=>{
            const pos=input.current?.selectionStart??value.length;
            change(value.slice(0,pos)+label+value.slice(pos));input.current?.focus();
            requestAnimationFrame(()=>input.current?.setSelectionRange(pos+label.length,pos+label.length));
          }}><Thumb n={n}/>{label}</button>
          <button title={'移除'+label} onClick={()=>attach(n.id)}><X size={12}/></button>
        </div>)}
        <button className="ta-icon" title="清空引用" onClick={()=>setChosen([])}><X size={14}/></button>
      </div>}
      <textarea className="ta-message-input" aria-label="给画布助手发送消息" ref={input} rows={3} maxLength={6000}
        value={value} onChange={e=>change(e.target.value)} placeholder={placeholders[mode]}
        onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();if(!busy&&!uploading)submit();}
        }} onPaste={e=>{
          const files=Array.from(e.clipboardData.files).filter(f=>/^(image|video|audio)\//.test(f.type));
          if(files.length){e.preventDefault();upload(files);}
        }}/>
      {(hasVisual||prefs?.canvasContext||prefs?.autoRun)&&<div className="ta-indications">
        {hasVisual&&<button className="ta-link" title={planner?.vision?'开启后发送本地图片和视频首帧的缩略图给助手':'此模型不读图，附件仍可用于图像和视频生成。可切换带眼睛图标的模型。'} onClick={toggleVision}>
          {planner?.vision&&prefs?.vision?<><Eye size={13}/>读取预览图</>:<><EyeOff size={13}/>仅作为生成参考</>}
        </button>}
        {prefs?.canvasContext&&<span>画布摘要</span>}
        {prefs?.autoRun&&mode!=='chat'&&mode!=='plan'&&<span>本地自动执行</span>}
      </div>}
      <div className="ta-row ta-controls" data-menu>
        <input ref={file} type="file" accept="image/*,video/*,audio/*" multiple hidden onChange={e=>{
          if(e.target.files?.length)upload(Array.from(e.target.files));e.target.value='';
        }}/>
        <button className="ta-icon ta-circle" aria-label="添加引用" title="上传文件或引用画布节点" onClick={()=>{setSearch('');menu('refs');}} disabled={uploading}>
          {uploading?<LoaderCircle size={16} className="ta-spin"/>:<Plus size={18}/>}
        </button>
        <button type="button" className="ta-mode" title="选择工作模式" onClick={()=>menu('mode')}><Icon size={14}/>{active.name}<ChevronDown size={13}/></button>
        <div className="ta-grow"/>
        {value.length>5500&&<small>{value.length}/6000</small>}
        <button className="ta-icon" title="助手设置与创作偏好" aria-label="助手设置" onClick={settings} disabled={!config}><SlidersHorizontal size={17}/></button>
        {canStop?<button title={generating?'停止方案':'停止回答'} className="ta-icon ta-circle ta-stop" disabled={stopping} onClick={stop}><Square size={12} fill="currentColor"/></button>:
          <button className="ta-icon ta-circle ta-send" title="发送 · Enter，换行 · Shift+Enter" aria-label="发送" disabled={!value.trim()||busy||!planner||uploading} onClick={submit}><ArrowUp size={18} strokeWidth={2.2}/></button>}
        {popup==='mode'&&<div className="ta-pop ta-mode-menu">
          {(Object.keys(modes) as Mode[]).map(k=>{const v=modes[k],Glyph=v.icon;
            return <button key={k} className="ta-model-row" aria-pressed={mode===k} onClick={()=>{setMode(k);menu('');input.current?.focus();}}>
              <Glyph size={16}/><span className="ta-grow">{v.name}<small>{v.hint}</small></span>{mode===k&&<Check size={15}/>}</button>;
          })}
        </div>}
        {popup==='refs'&&<div className="ta-pop ta-refs-menu">
          <button className="ta-model-row" onClick={()=>{menu('');file.current?.click();}}><Upload size={15}/>上传图片、视频或音频</button>
          <div className="ta-group-name">引用画布节点 · {chosen.length}/12</div>
          <div className="ta-row ta-search"><Search size={14}/><input placeholder="搜索素材、文本或提示词" autoFocus value={search} onChange={e=>setSearch(e.target.value)}/></div>
          <div className="ta-list">{rows.map(n=><button key={n.id} className="ta-model-row" aria-pressed={chosen.includes(n.id)} onClick={()=>attach(n.id)}>
            <Thumb n={n}/><span className="ta-grow ta-ellipsis">{n.title||n.fileName||n.type}<small className="ta-ellipsis">{n.fileName||n.text||n.prompt}</small></span>
            {chosen.includes(n.id)?<Check size={15}/>:<CirclePlus size={15}/>}
          </button>)}
          {!rows.length&&<div className="ta-empty">未找到可引用的节点</div>}</div>
          <button className="ta-btn" onClick={()=>{menu('');input.current?.focus();}}>完成选择</button>
        </div>}
      </div>
    </div>
  </footer>;
}
