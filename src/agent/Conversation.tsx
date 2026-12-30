import { useState } from 'react';
import { ArrowUpRight, Check, ChevronRight, Clapperboard, Images, MessageSquare, Pencil, Search, Trash2, WandSparkles, X } from 'lucide-react';
import type { Mode, ThreadSummary } from './types';
import { AssistantMark } from './AssistantMark';

export function Welcome({fill,selected}:{fill:(m:Mode,text:string)=>void;selected:boolean}){
  const suggestions=selected?[
    {icon:WandSparkles,label:'分析选中素材，给我创作建议',mode:'chat',text:'请根据选中的素材，分析适合的构图、用光和镜头运动，并给我三条创作建议。'},
    {icon:Images,label:'用参考图制作一张广告海报',mode:'image',text:'用参考图制作一张 16:9 广告海报，保持主体外观，优化光影层次，给标题留出空间。'},
    {icon:Clapperboard,label:'让这张图动起来，制作 5 秒视频',mode:'video',text:'以图1为首帧，生成 5 秒横屏视频。镜头缓慢前推，保留原图的场景、主体和构图，运动自然。'}
  ] as const:[
    {icon:Clapperboard,label:'为一条 15 秒广告规划分镜',mode:'plan',text:'帮我规划一条 15 秒的咖啡机商业广告，分三个镜头，每个镜头先出一张关键帧，再生成 5 秒横屏视频。保持同一间现代厨房和同一台机身外观。'},
    {icon:Images,label:'生成一张有电影感的产品海报',mode:'image',text:'帮我生成一张 16:9 的电影感产品海报。黑色耳机悬浮在水面上方，细碎水珠折射光线，逆光勾勒产品边缘，右侧留白。'},
    {icon:WandSparkles,label:'先生成首帧，再让画面动起来',mode:'auto',text:'先画一张 16:9 现代桌面上的极简机械键盘，柔光侧逆光勾勒质感。再以这张图为首帧生成一段 3 秒视频，镜头缓慢平移，光影轻柔流动。'}
  ] as const;
  return <div className="ta-welcome">
    <div className="ta-mascot"><AssistantMark size={51}/></div>
    <h2>今天想创作什么？</h2>
    <p>{selected?'已引用画布节点，可以直接描述你的想法。':'和我聊聊想法，或选中画布素材开始创作。'}</p>
    <div className="ta-prompts">{suggestions.map(s=>{
      const Icon=s.icon;
      return <button key={s.label} onClick={()=>fill(s.mode,s.text)}><Icon size={16}/><span className="ta-grow">{s.label}</span><ArrowUpRight size={14}/></button>;
    })}</div>
  </div>;
}

export function ThreadPicker({list,active,choose,edit}:{
  list:ThreadSummary[];active?:string;choose:(id:string)=>void;edit:(id:string,action:'rename'|'delete',title?:string)=>void
}){
  const [editing,setEditing]=useState('');
  const [title,setTitle]=useState('');
  const [filter,setFilter]=useState('');
  const results=list.filter(t=>t.title.toLowerCase().includes(filter.toLowerCase().trim()));
  return <div className="ta-pop ta-history" role="dialog" aria-label="项目对话">
    <div className="ta-pop-line"><strong>当前画布的对话</strong><small>{list.length} 条</small></div>
    <div className="ta-row ta-search"><Search size={14}/><input placeholder="搜索对话" autoFocus value={filter} onChange={e=>setFilter(e.target.value)}/></div>
    <div className="ta-list">
      {results.map(t=>{
        const commit=()=>{ if(title.trim())edit(t.id,'rename',title.trim());setEditing(''); };
        return <div className="ta-row ta-thread-line" data-active={active===t.id} key={t.id}>
          {editing===t.id?<><input className="ta-field ta-grow" aria-label="对话名称" autoFocus value={title} maxLength={64} onChange={e=>setTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)commit();}}/>
            <button className="ta-icon" title="确认" onClick={commit}><Check size={15}/></button>
            <button className="ta-icon" title="取消" onClick={()=>setEditing('')}><X size={15}/></button>
          </>:<>
            <button className="ta-row ta-grow" onClick={()=>choose(t.id)}>
              <MessageSquare size={15}/><span className="ta-grow ta-ellipsis">{t.title}
                <small>{t.busy?'进行中 · ':''}{t.count} 条消息 · {new Date(t.updatedAt).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}</small>
              </span>
            </button>
            <button className="ta-icon" disabled={t.busy} title="重命名对话" onClick={()=>{setEditing(t.id);setTitle(t.title);}}><Pencil size={13}/></button>
            <button className="ta-icon danger" disabled={t.busy} title="删除对话" onClick={()=>{if(window.confirm('删除这段对话？画布节点和本地生成文件会保留。'))edit(t.id,'delete');}}><Trash2 size={14}/></button>
          </>}
        </div>;
      })}
      {!results.length&&<div className="ta-empty">{list.length?'没有匹配的对话':'发送第一条消息后会保存在这里'}</div>}
    </div>
  </div>;
}

// Render only a small, inert subset of Markdown. Assistant text never becomes HTML.
function inline(text:string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part,i)=>part.startsWith('**')&&part.endsWith('**')?
    <strong key={i}>{part.slice(2,-2)}</strong>:part.startsWith('`')&&part.endsWith('`')?<code key={i}>{part.slice(1,-1)}</code>:part);
}
export function Answer({text}:{text:string}){
  return <div className="ta-answer">{text.split('\n').map((line,i)=>{
    if(/^#{1,4} /.test(line))return <strong key={i}>{inline(line.replace(/^#+ /,''))}</strong>;
    if(/^\s*[-*] /.test(line))return <div className="ta-bullet" key={i}><ChevronRight size={13}/><span>{inline(line.replace(/^\s*[-*] /,''))}</span></div>;
    return <div key={i}>{line?inline(line):<br/>}</div>;
  })}</div>;
}
