import { useState } from 'react';
import { Check, ChevronDown, Cloud, Cpu, Eye, LoaderCircle, Plus, RefreshCw, Search, Settings2, Trash2, X, ExternalLink } from 'lucide-react';
import type { ModelOption } from '../types';
import type { Config, Effort, ModelSpec, Planner, Prefs, Profile, Protocol } from './types';
import { agentApi, errorText } from './api';

export function ModelOptions({models,kind,value}:{models:ModelOption[];kind:'image'|'video';value:string}){
  const allowed=models.filter(m=>m.enabled && m.kinds.includes(kind));
  const groups=[...new Set(allowed.map(m=>m.group||'生成模型'))];
  return <>
    {(!allowed.some(m=>m.id===value)) && <option value={value} disabled>模型不可用，请重新选择</option>}
    {groups.map(group=><optgroup key={group} label={group}>
      {allowed.filter(m=>(m.group||'生成模型')===group).map(m=><option key={m.id} value={m.id}>{m.label}</option>)}
    </optgroup>)}
  </>;
}

export function ModelMenu({config,planner,update,manage,refresh,busy}:{
  config:Config;planner?:Planner;update:(patch:Partial<Prefs>)=>void;manage:()=>void;refresh:()=>void;busy:boolean;
}){
  const [query,setQuery]=useState('');
  const list=config.models.filter(m=>[m.name,m.group,m.key].some(s=>s.toLowerCase().includes(query.toLowerCase().trim())));
  const supported=planner && !['gemini','anthropic'].includes(planner.type);
  return <div className="ta-pop ta-model-menu" role="dialog" aria-label="选择助手模型">
    <div className="ta-pop-line">
      <strong>思考强度</strong>
      {supported?<label className="ta-flat-select" title={planner.type==='lms'?'本机模型默认关闭思考，中或高会开启思考':'部分兼容服务仅支持默认强度'}>
        <select aria-label="思考强度" disabled={busy} value={config.prefs.effort}
          onChange={e=>update({effort:e.target.value as Effort})}>
          <option value="default">默认</option><option value="low">低</option>
          <option value="medium">中</option><option value="high">高</option>
        </select><ChevronDown size={13}/>
      </label>:<span className="ta-dim">跟随模型</span>}
    </div>
    <div className="ta-list">
      {[...new Set(list.map(m=>m.group))].map(group=><div key={group}>
        <div className="ta-group-name">{group}</div>
        {list.filter(m=>m.group===group).map(m=>
          <button type="button" key={m.id} disabled={busy} className="ta-model-row" aria-pressed={m.id===config.prefs.model}
            title={m.key+(m.bytes?' · '+(m.bytes/1e9).toFixed(1)+' GB':'')+(m.vision?' · 可读图':'')}
            onClick={()=>update({model:m.id,vision:false,effort:'default'})}>
            {m.local?<Cpu className="ta-purple" size={16}/>:<Cloud className="ta-purple" size={16}/>}
            <span className="ta-ellipsis ta-grow">{m.name}</span>
            {m.vision&&<Eye className="ta-dim" size={14} aria-label="支持视觉"/>}
            {m.id===config.prefs.model && <Check size={16}/>}
          </button>)}
      </div>)}
      {!list.length&&<div className="ta-empty">{query?'没有匹配的模型':'请添加对话服务，或在 LM Studio 安装模型'}</div>}
    </div>
    <div className="ta-row ta-search"><Search size={15}/><input placeholder="搜索模型或分组" value={query} autoFocus onChange={e=>setQuery(e.target.value)}/><small>Esc</small></div>
    <div className="ta-row ta-between">
      <button type="button" className="ta-btn ghost" onClick={manage}><Settings2 size={14}/>管理对话模型</button>
      <button type="button" className="ta-btn ghost" onClick={refresh} disabled={busy}><RefreshCw size={13}/>刷新本机</button>
    </div>
  </div>;
}

const protocols:Record<Protocol,string>={
  chat:'OpenAI 兼容 · Chat Completions',responses:'OpenAI · Responses',gemini:'Gemini · GenerateContent',anthropic:'Anthropic · Messages'
};
const addresses:Record<Protocol,string>={
  chat:'http://127.0.0.1:11434/v1',responses:'https://api.openai.com/v1',
  gemini:'https://generativelanguage.googleapis.com/v1beta',anthropic:'https://api.anthropic.com/v1'
};
function AddService({onAdd,config}:{onAdd:(profile:Profile)=>void; config:Config}) {
  const [kind,setKind]=useState<string>('chat');
  const add=()=>{
    const src=config.sources.find(s=>kind==='linked-'+s.id);
    const type=src?.type||kind as Protocol;
    onAdd({id:crypto.randomUUID(),type,name:src?.name || '',sourceId:src?.id,baseUrl:src?.baseUrl||'',models:[]});
  };
  return <div className="ta-row">
    <select className="ta-field ta-grow" value={kind} aria-label="添加对话服务" onChange={e=>setKind(e.target.value)}>
      {Object.entries(protocols).map(([k,name])=><option key={k} value={k}>{name}</option>)}
      {config.sources.map(s=><option key={s.id} value={'linked-'+s.id}>复用 · {s.name}</option>)}
    </select>
    <button type="button" className="ta-btn" onClick={add}><Plus size={14}/>添加</button>
  </div>;
}
function Service({item,update,remove,prefer,preferred}:{
  item:Profile; update:(p:Partial<Profile>)=>void;remove:()=>void;prefer:(id:string)=>void;preferred:string
}) {
  const [message,setMessage]=useState('');
  const [expanded,setExpanded]=useState(item.models.length===0);
  const [reading,setReading]=useState(false);
  const [options,setOptions]=useState<ModelSpec[]>([]);
  const [filter,setFilter]=useState('');
  const discover=async()=>{
    setMessage(''); setReading(true);
    try {
      const {models}=await agentApi.discover(item);
      setOptions(models);
      if(!models.length) setMessage('没有发现模型，请手动输入 ID');
    } catch(e){setMessage(errorText(e));} finally {setReading(false);}
  };
  const edit=(idx:number,patch:Partial<ModelSpec>)=>update({models:item.models.map((m,i)=>idx===i?{...m,...patch}:m)});
  return <details open={expanded} className="ta-service" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary><ChevronDown size={14}/><span className="ta-grow ta-ellipsis">{item.name||'新建对话服务'}</span>
      <small>{item.models.length} 个模型</small></summary>
    <div className="ta-stack">
      <input aria-label="服务名称" className="ta-field" placeholder="服务名称，例如 我的本地服务" value={item.name} maxLength={60} onChange={e=>update({name:e.target.value})}/>
      {item.sourceId ? <div className="ta-tip">复用已启用平台的地址与密钥<br/>{item.baseUrl}</div> : <>
        <select aria-label="接口协议" className="ta-field" value={item.type} onChange={e=>{update({type:e.target.value as Protocol});setOptions([]);}}>
          {Object.entries(protocols).map(([k,name])=><option key={k} value={k}>{name}</option>)}
        </select>
        <label className="ta-caption">接口根地址
          <input type="url" aria-label="接口根地址" className="ta-field" placeholder={addresses[item.type]} autoComplete="off" value={item.baseUrl} onChange={e=>{update({baseUrl:e.target.value});setOptions([]);}}/>
        </label>
        <input aria-label="对话 API Key" className="ta-field" type="password" autoComplete="new-password" value={item.apiKey||''}
          placeholder={item.hasKey?'已保存密钥，留空保留':'API Key 本机无鉴权可留空'}
          onChange={e=>update({apiKey:e.target.value,clearKey:false})}/>
        {item.hasKey && <label className="ta-row"><input type="checkbox" checked={!!item.clearKey} onChange={e=>update({clearKey:e.target.checked,apiKey:''})}/>清除已保存密钥</label>}
      </>}
      <div className="ta-row ta-between">
        <button type="button" className="ta-btn" disabled={reading||!item.baseUrl} onClick={discover}>{reading?<LoaderCircle className="ta-spin" size={13}/>:<RefreshCw size={13}/>}拉取模型</button>
        <button type="button" className="ta-btn" onClick={()=>update({models:[...item.models,{id:'',name:'',vision:false}]})}><Plus size={14}/>手动输入</button>
      </div>
      {message&&<div className="ta-warn">{message}</div>}
      {!!options.length&&<div className="ta-discovered">
        <input placeholder="筛选可添加的模型" className="ta-field" value={filter} onChange={e=>setFilter(e.target.value)}/>
        <div className="ta-list">{options.filter(m=>(m.id+' '+m.name).toLowerCase().includes(filter.toLowerCase())).map(m=>{
          const exists=item.models.some(o=>o.id===m.id);
          return <button type="button" key={m.id} disabled={exists} className="ta-model-row" onClick={()=>update({models:[...item.models,m]})}>
            {exists?<Check size={14}/>:<Plus size={14}/>}<span className="ta-ellipsis">{m.id}</span>
          </button>;
        })}</div></div>}
      {item.models.map((m,i)=><div key={i} className="ta-sub-stack">
        <input aria-label="对话模型 ID" className="ta-field" placeholder="模型 ID" value={m.id} onChange={e=>edit(i,{id:e.target.value})}/>
        <div className="ta-row">
          <input aria-label="模型显示名" className="ta-field ta-grow" placeholder="显示名（可选）" value={m.name} onChange={e=>edit(i,{name:e.target.value})}/>
          <label className="ta-row"><input type="checkbox" checked={m.vision} onChange={e=>edit(i,{vision:e.target.checked})}/>视觉</label>
          <button type="button" disabled={!m.id} className="ta-btn ghost" onClick={()=>prefer('api:'+item.id+':'+m.id)}>{preferred==='api:'+item.id+':'+m.id?'✓ 首选':'设首选'}</button>
          <button className="ta-icon" title="移除模型" onClick={()=>update({models:item.models.filter((_,idx)=>idx!==i)})}><X size={15}/></button>
        </div>
      </div>)}
      <button type="button" className="ta-btn ghost danger" onClick={remove}><Trash2 size={13}/>移除此服务</button>
    </div>
  </details>;
}

export function Preferences({config,models,startTab,onSettings,onClose,saved}:{
  config:Config; models:ModelOption[]; startTab:'prefs'|'services';onSettings:()=>void;onClose:()=>void;saved:(config:Config)=>void
}) {
  const [tab,setTab]=useState(startTab);
  const [prefs,setPrefs]=useState(config.prefs);
  const [profiles,setProfiles]=useState(config.profiles);
  const [err,setErr]=useState('');
  const [saving,setSaving]=useState(false);
  const set=(p:Partial<Prefs>)=>setPrefs(old=>({...old,...p}));
  const prefer=(id:string)=>set({model:id,vision:false,effort:'default'});
  const local=config.models.filter(m=>m.type==='lms');
  const save=async()=>{
    setSaving(true);setErr('');
    try {
      const removed=prefs.model.startsWith('api:')&&!profiles.some(p=>p.models.some(m=>'api:'+p.id+':'+m.id===prefs.model));
      const change=removed?{...prefs,model:local[0]?.id||'lms:qwen3.5-9b',vision:false}:prefs;
      const next=await agentApi.save({prefs:change,...(profiles!==config.profiles?{profiles}:{})});
      saved(next);
    } catch(e){setErr(errorText(e));} finally{setSaving(false);}
  };
  return <section className="ta-prefs" role="dialog" aria-label="助手设置">
    <div className="ta-row ta-between ta-prefs-head"><strong>助手设置</strong><button className="ta-icon" title="关闭设置" onClick={onClose}><X size={17}/></button></div>
    <div className="ta-tabs">
      <button aria-pressed={tab==='prefs'} onClick={()=>setTab('prefs')}>创作偏好</button>
      <button aria-pressed={tab==='services'} onClick={()=>setTab('services')}>对话模型</button>
    </div>
    <div className="ta-prefs-scroll">
      {tab==='prefs'?<>
        <div className="ta-prefs-block">
          <strong>生成模型</strong>
          {(['image','video'] as const).map(k=>{
            const key=k==='image'?'imageModel':'videoModel';
            return <label key={key} className="ta-caption">{k==='image'?'默认生图':'默认视频'}
              <select className="ta-field" aria-label={k==='image'?'默认生图':'默认视频'} value={prefs[key]} onChange={e=>set({[key]:e.target.value})}>
                <ModelOptions models={models} kind={k} value={prefs[key]}/>
              </select>
            </label>;
          })}
          <button type="button" className="ta-link" onClick={onSettings}>配置 Tela、ComfyUI 与云端平台 <ExternalLink size={13}/></button>
        </div>
        <div className="ta-prefs-block">
          <label className="ta-caption">长期创作偏好
            <textarea maxLength={1600} value={prefs.instructions} onChange={e=>set({instructions:e.target.value})}
              className="ta-field" rows={5} placeholder="例如，偏好写实摄影，默认用 16:9 横屏，分镜先出关键帧。保持商品外观和品牌文字。"/>
          </label>
          <div className="ta-tip">保存后会随每次对话发送给所选模型，请勿填写密钥。</div>
        </div>
        <div className="ta-prefs-block">
          <label className="ta-switch-line"><span>自动执行本地方案<small>智能模式中明确要求生成，或使用生图、视频模式时，自动调用本机 Tela。规划与外部平台始终需要确认。</small></span>
            <input type="checkbox" role="switch" checked={prefs.autoRun} onChange={e=>set({autoRun:e.target.checked})}/></label>
          <label className="ta-switch-line"><span>附带画布摘要<small>把部分节点标题、文字、提示词和连线关系提供给对话模型。关闭时只引用指定的节点和对话历史。</small></span>
            <input type="checkbox" role="switch" checked={prefs.canvasContext} onChange={e=>set({canvasContext:e.target.checked})}/></label>
        </div>
      </>:<>
        <div className="ta-prefs-block">
          <strong>本机 LM Studio</strong>
          {local.map(m=><button key={m.id} className="ta-model-row" aria-pressed={prefs.model===m.id} onClick={()=>prefer(m.id)}>
            <Cpu size={15} className="ta-purple"/><span className="ta-grow ta-ellipsis">{m.name}</span>
            {m.vision&&<Eye size={14}/>}<small>{m.bytes?(m.bytes/1e9).toFixed(1)+' GB':''}</small>{prefs.model===m.id&&<Check size={14}/>}
          </button>)}
          <div className="ta-tip">{local.length?'模型按需加载。较大的模型可能需要更多内存和等待时间。':'未发现本机模型。安装 LM Studio 模型后在模型菜单中刷新。'}</div>
        </div>
        <div className="ta-prefs-block">
          <strong>其他对话服务</strong>
          <AddService config={config} onAdd={p=>setProfiles([p,...profiles])}/>
          <div className="ta-tip">可同时接入多个平台和本机地址。独立密钥由当前 Windows 账户加密保存。请使用对话模型 ID，支持图片输入时再勾选视觉。</div>
          {profiles.map(p=><Service key={p.id} item={p} preferred={prefs.model} prefer={prefer}
            update={change=>setProfiles(prev=>prev.map(v=>v.id===p.id?{...v,...change}:v))}
            remove={()=>setProfiles(prev=>prev.filter(v=>v.id!==p.id))}/>)}
        </div>
      </>}
    </div>
    {err&&<div className="ta-warn" role="alert">{err}</div>}
    <div className="ta-row ta-prefs-foot">
      <button className="ta-btn" onClick={onClose} disabled={saving}>取消</button>
      <button className="ta-btn primary ta-grow" onClick={save} disabled={saving}>{saving?'正在保存…':'保存设置'}</button>
    </div>
  </section>;
}
