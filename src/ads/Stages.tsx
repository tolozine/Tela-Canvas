import { useRef, useState } from 'react';
import { ArrowDown, ArrowLeftRight, ArrowUp, BookOpen, Check, ChevronDown, ChevronRight, FileText, FolderOpen, Plus, Scissors, ShieldAlert, ShieldCheck, Trash2, Upload } from 'lucide-react';
import type { CanvasNode } from '../types';
import { type AdAssetSpec, type AdPlan, type AdReference, type AdShot, type ImportedScript, type RuleLibraryInfo, prettyTime, shotRanges, emptyShot, uniqueRefs } from './types';
import { assetKind } from './Assets';

function formatAssetRole(spec: AdAssetSpec): string {
  const parts = [spec.usage, spec.boundary ? '限制：' + spec.boundary : ''].filter(Boolean);
  return parts.join('｜').slice(0, 120);
}

function shotMatchesScope(shot: AdShot, scope: string): boolean {
  if (!scope) return false;
  const tokens = scope.match(/S\d+[A-Z]?\*?/gi) || [];
  if (!tokens.length) return false;
  const hay = (shot.title + ' ' + shot.original).toUpperCase();
  return tokens.some((tok) => {
    const clean = tok.toUpperCase();
    if (clean.endsWith('*')) return hay.includes(clean.slice(0, -1));
    return new RegExp(`\\b${clean}\\b`).test(hay) || hay.includes(clean);
  });
}

export function bindAssetsToAd(ad: AdPlan, nodes: CanvasNode[]): { refs: AdReference[]; shots: AdShot[]; matchedCount: number } {
  const specs = ad.assetSpecs || [];
  if (!specs.length) return { refs: ad.refs, shots: ad.shots, matchedCount: 0 };
  const mediaNodes = nodes.filter((n) => !!assetKind(n));
  const findNode = (spec: AdAssetSpec) => {
    if (!spec.fileName) return undefined;
    const target = spec.fileName.toLowerCase();
    return mediaNodes.find((n) => {
      const fn = (n.fileName || n.title || '').toLowerCase();
      return fn === target || fn.endsWith('/' + target) || fn.endsWith('-' + target);
    });
  };

  let globalRefs = [...ad.refs];
  let shots = ad.shots.map((s) => ({ ...s, refs: [...s.refs] }));
  let matchedCount = 0;

  for (const spec of specs) {
    if (spec.prohibited) continue;
    const node = findNode(spec);
    if (!node) continue;
    const kind = assetKind(node);
    if (!kind) continue;
    matchedCount++;
    const ref: AdReference = { nodeId: node.id, kind, role: formatAssetRole(spec) };
    const matchedShots = shots.filter((s) => shotMatchesScope(s, spec.allowedShots));
    if (matchedShots.length > 0 && matchedShots.length < shots.length) {
      shots = shots.map((s) =>
        shotMatchesScope(s, spec.allowedShots) ? { ...s, refs: uniqueRefs([...s.refs, ref]) } : s
      );
    } else {
      globalRefs = uniqueRefs([...globalRefs, ref]);
    }
  }
  return { refs: globalRefs, shots, matchedCount };
}

export function BriefForm({ad,update}:{ad:AdPlan;update:(fields:Partial<AdPlan>)=>void}) {
  return <div className="ad-fields">
    <label>广告名称<input className="ad-input" value={ad.title} maxLength={100} onChange={e=>update({title:e.target.value})}/></label>
    <label>创作需求<textarea className="ad-input" rows={4} maxLength={5000} placeholder="产品、目标、叙事方向或广告创意" value={ad.brief} onChange={e=>update({brief:e.target.value})}/></label>
    <div className="ad-two">
      <label>产品卖点<input className="ad-input" maxLength={800} value={ad.sellingPoint} onChange={e=>update({sellingPoint:e.target.value})}/></label>
      <label>目标受众<input className="ad-input" maxLength={400} value={ad.audience} onChange={e=>update({audience:e.target.value})}/></label>
    </div>
    <div className="ad-two">
      <label>成片秒数<input type="number" className="ad-input" min={1} max={60} step=".1" value={ad.duration||''}
        onChange={e=>update({duration:Number(e.target.value)})}/></label>
      <label>画幅<select className="ad-input" value={ad.ratio} onChange={e=>{
        const ratio=e.target.value;update({ratio,filmResolution:ratio==='9:16'?'480x832':ratio==='1:1'?'768x768':'832x480'});
      }}><option>16:9</option><option>9:16</option><option>1:1</option></select></label>
    </div>
    <label>全片共用设定 · 限制与边界<textarea className="ad-input" rows={4} maxLength={4000} value={ad.constraints}
      placeholder="人物/空间/产品硬件锁定、一致性规则、受限参考与防污染边界等" onChange={e=>update({constraints:e.target.value})}/></label>
    <label>通用负向排除词 / 生成禁忌<textarea className="ad-input" rows={2} maxLength={2000} value={ad.negativePrompt||''}
      placeholder="画面严禁出现的元素（如品牌乱码、畸形手指、结构变形、多余文字、水印等）" onChange={e=>update({negativePrompt:e.target.value})}/></label>
  </div>;
}
export function ScriptImport({ad,nodes,busy,ruleLibrary,importFromLibrary,checkSummary,importFile,parse,uploadAssets,onNext,removeSource}:{
  ad:AdPlan;nodes:CanvasNode[];busy:string;
  ruleLibrary?:RuleLibraryInfo|null;importFromLibrary?:(fileName:string)=>void;checkSummary?:{ok:boolean;output:string}|null;
  importFile:(f:File,extraMedia?:File[])=>void;parse:(text:string)=>void;
  uploadAssets:(files:File[])=>void;onNext:()=>void;removeSource:()=>void;
}) {
  const [paste,setPaste]=useState(false);
  const [text,setText]=useState('');
  const [showSource,setShowSource]=useState(false);
  const [importMenuOpen,setImportMenuOpen]=useState(false);
  const [dragging,setDragging]=useState(false);
  const file=useRef<HTMLInputElement>(null);
  const assetFiles=useRef<HTMLInputElement>(null);
  const assetDir=useRef<HTMLInputElement>(null);
  const ranges=shotRanges(ad.shots);
  const specs=ad.assetSpecs||[];
  const hasRules=Boolean(ruleLibrary?.available && ruleLibrary.scripts.length > 0 && importFromLibrary);
  const isSpecMatched=(spec:AdAssetSpec)=>!!spec.fileName && nodes.some(n=>{
    const fn=(n.fileName||n.title||'').toLowerCase();
    const target=spec.fileName.toLowerCase();
    return !!assetKind(n) && (fn===target||fn.endsWith('/'+target)||fn.endsWith('-'+target));
  });
  const missingSpecs=specs.filter(s=>!s.prohibited&&s.fileName&&!isSpecMatched(s));
  return <section
    className="ad-panel ad-stack"
    style={dragging ? { outline: '2px dashed var(--ad-accent)', outlineOffset: -2 } : undefined}
    onDragOver={e=>{e.preventDefault();if(!dragging)setDragging(true);}}
    onDragLeave={e=>{if(e.currentTarget===e.target)setDragging(false);}}
    onDrop={e=>{
      e.preventDefault();
      setDragging(false);
      const dropped=Array.from(e.dataTransfer.files);
      const doc=dropped.find(f=>/\.(docx?|xlsx?|md|markdown|txt)$/i.test(f.name));
      const media=dropped.filter(f=>/\.(png|jpe?g|webp|bmp|mp4|mov|webm|mp3|wav|m4a)$/i.test(f.name));
      if(doc&&!busy)importFile(doc,media);
      else if(media.length&&!busy)uploadAssets(media);
    }}
  >
    <input type="file" aria-label="选择策划案文档" hidden ref={file} accept=".doc,.docx,.xls,.xlsx,.md,.markdown,.txt"
      onChange={e=>{const f=e.target.files?.[0];if(f)importFile(f);e.currentTarget.value='';}}/>
    <div className="ad-row ad-between ad-wrap" style={{position:'relative'}}>
      <h2>导入完整策划案 / 分镜</h2>
      <div className="ad-row ad-wrap" style={{gap:6}}>
        <button type="button" className="ad-button primary" disabled={!!busy} onClick={()=>{setImportMenuOpen(false);file.current?.click();}}
          title="支持 Word / Excel / Markdown，也可直接把策划案和参考图拖入本卡片">
          <Upload size={14}/>上传策划案
        </button>
        <button type="button" className={'ad-button '+(paste?'selected':'')} onClick={()=>{setImportMenuOpen(false);setPaste(v=>!v);}}>
          粘贴文本
        </button>
        {hasRules && (
          <div style={{position:'relative'}}>
            <button type="button" className={'ad-button '+(importMenuOpen?'selected':'')} disabled={!!busy}
              onClick={()=>setImportMenuOpen(v=>!v)}>
              <BookOpen size={14}/>规则库 ({ruleLibrary!.scripts.length})<ChevronDown size={13}/>
            </button>
            {importMenuOpen && (
              <div
                className="ad-panel ad-stack"
                style={{
                  position:'absolute',right:0,top:'calc(100% + 6px)',zIndex:30,
                  width:360,maxWidth:'82vw',padding:10,gap:6,
                  boxShadow:'0 16px 40px rgba(15,23,42,.18)'
                }}
              >
                <div className="ad-row ad-between">
                  <strong style={{fontSize:12}}>本地规则库策划案</strong>
                  {ruleLibrary!.manifestSummary && (
                    <small>{ruleLibrary!.manifestSummary.cleanRefCount} 张干净图 · {ruleLibrary!.manifestSummary.forbiddenRawCount} 条拦截</small>
                  )}
                </div>
                <div className="ad-stack" style={{gap:4,maxHeight:260,overflowY:'auto'}}>
                  {ruleLibrary!.scripts.map(s=>(
                    <button
                      key={s.fileName}
                      type="button"
                      disabled={!!busy}
                      className="ad-button"
                      style={{justifyContent:'space-between',textAlign:'left',width:'100%',padding:'7px 10px',height:'auto'}}
                      onClick={()=>{
                        setImportMenuOpen(false);
                        importFromLibrary!(s.fileName);
                      }}
                    >
                      <span className="ad-ellipsis" style={{fontWeight:600}}>
                        {s.episodeId ? `${s.episodeId} ` : ''}{s.title}
                      </span>
                      <small style={{flexShrink:0,marginLeft:8}}>{s.shotCount}镜·{s.duration}s·{s.ratio}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
    {checkSummary && <details className="ad-doc" style={{padding:'8px 10px'}}>
      <summary className="ad-row" style={{cursor:'pointer'}}>
        <ShieldCheck size={14}/>
        <span className={'ad-tag '+(checkSummary.ok?'good':'')}>{checkSummary.ok?'规则校验 PASS':'规则校验有提示'}</span>
        <small className="ad-ellipsis">本地规则校验输出</small>
      </summary>
      <pre className="ad-source" style={{marginTop:8}}>{checkSummary.output}</pre>
    </details>}
    {paste&&<div className="ad-stack">
      <textarea aria-label="粘贴策划案或脚本内容" className="ad-input" rows={6} maxLength={45000} value={text}
        placeholder={'粘贴完整 Markdown 策划案或分镜脚本…'} onChange={e=>setText(e.target.value)}/>
      <button className="ad-button primary" disabled={!text.trim()||!!busy} onClick={()=>{parse(text);setPaste(false);}}>解析策划案</button>
    </div>}
    {ad.source && <div className="ad-stack">
      <div className="ad-row ad-doc"><FileText size={17}/><strong className="ad-flex ad-ellipsis">{ad.source.name}</strong>
        <button className="ad-button ghost" onClick={()=>setShowSource(v=>!v)}>{showSource?'收起原文':'查看原文'}</button>
        <button className="ad-icon" title="解除策划案来源关联" onClick={removeSource}><Trash2 size={15}/></button>
      </div>
      {showSource&&<pre className="ad-source">{ad.source.text}</pre>}
    </div>}
    {!!specs.length && <div className="ad-stack">
      <div className="ad-row ad-between ad-wrap">
        <h3 className="ad-row"><ShieldAlert size={15}/>策划案参考图与边界清单（{specs.length - specs.filter(s=>s.prohibited).length - missingSpecs.length}/{specs.length - specs.filter(s=>s.prohibited).length} 已绑定）</h3>
        <div className="ad-row">
          <input type="file" hidden multiple ref={assetFiles} accept=".png,.jpg,.jpeg,.webp,.bmp,.mp4,.mov,.mp3,.wav,.m4a"
            onChange={e=>{const fs=Array.from(e.target.files||[]);if(fs.length)uploadAssets(fs);e.currentTarget.value='';}}/>
          <input type="file" hidden ref={assetDir} {...({webkitdirectory:'',directory:''} as Record<string,string>)}
            onChange={e=>{const fs=Array.from(e.target.files||[]);if(fs.length)uploadAssets(fs);e.currentTarget.value='';}}/>
          <button type="button" className="ad-button" disabled={!!busy} onClick={()=>assetFiles.current?.click()}><Upload size={14}/>批量上传参考图</button>
          <button type="button" className="ad-button" disabled={!!busy} onClick={()=>assetDir.current?.click()}><FolderOpen size={14}/>选择素材目录自动匹配</button>
        </div>
      </div>
      <div className="ad-table-scroll"><table className="ad-table">
        <thead><tr><th>参考资产</th><th>文件名 / 状态</th><th>绑定用途与限制边界</th><th>适用镜头</th></tr></thead>
        <tbody>{specs.map(spec=>{
          const matched=isSpecMatched(spec);
          return <tr key={spec.id+'-'+spec.fileName}>
            <td><strong>{spec.id}</strong><br/><small>{spec.label}</small></td>
            <td>
              <small style={{wordBreak:'break-all'}}>{spec.fileName||'—'}</small><br/>
              <span className={'ad-tag '+(spec.prohibited?'':matched?'good':'')}>{spec.prohibited?'禁传正向生图':matched?'已绑定':'待上传'}</span>
            </td>
            <td>{spec.usage}{spec.boundary&&<><br/><small>边界：{spec.boundary}</small></>}</td>
            <td><small>{spec.allowedShots||'全片共用'}</small></td>
          </tr>;
        })}</tbody>
      </table></div>
    </div>}
    {!!ad.shots.length ? <>
      <h2>分镜预览</h2>
      <div className="ad-table-scroll"><table className="ad-table">
        <thead><tr><th>镜头</th><th>时间码</th><th>画面</th><th>动作与运镜</th></tr></thead>
        <tbody>{ranges.slice(0,8).map(({start,end},i)=><tr key={ad.shots[i].id}>
          <td>{String(i+1).padStart(2,'0')} {ad.shots[i].title}</td><td>{ad.shots[i].duration?prettyTime(start)+'–'+prettyTime(end):'待设置'}</td>
          <td>{ad.shots[i].visual}</td><td>{ad.shots[i].motion||'—'}</td>
        </tr>)}</tbody>
      </table></div>
      {ad.shots.length>8&&<small>另有 {ad.shots.length-8} 个镜头，可在分镜页查看。</small>}
      {ad.warnings.map(warning=><p className="ad-muted" key={warning}>{warning}</p>)}
    </>:<div className="ad-empty">上传完整策划案后，将自动填充广告名称、卖点、受众、限制与边界、参考图清单和分镜表。</div>}
    <footer className="ad-row ad-end"><span className="ad-muted ad-flex">{ad.shots.length ? ad.shots.length+' 个镜头' : ''}</span>
      <button className="ad-button primary" disabled={!!busy} onClick={onNext}>进入分镜 <ChevronRight size={15}/></button>
    </footer>
  </section>;
}
export function buildImported(ad:AdPlan,input:ImportedScript,nodes:CanvasNode[]=[]):Partial<AdPlan> {
  const hasPreboundRefs = input.shots.some(s=>Array.isArray(s.refs)&&s.refs.length>0);
  const rawShots = input.shots.map(s=>({...s,confirmed:Boolean(s.confirmed),refs:Array.isArray(s.refs)?s.refs:[] as AdReference[]}));
  const tail = shotRanges(rawShots).at(-1);
  const p = input.plan || {};
  const ratio = p.ratio && ['16:9','9:16','1:1'].includes(p.ratio) ? p.ratio : ad.ratio;
  const filmResolution = ratio==='9:16'?'480x832':ratio==='1:1'?'768x768':'832x480';
  const durationFromShots = tail && tail.end>=1 && tail.end<=60 && input.shots.every(s=>s.duration) ? Math.round(tail.end*1000)/1000 : 0;
  const duration = p.duration && p.duration>=1 && p.duration<=60 ? p.duration : (durationFromShots || ad.duration);
  const draftPlan: AdPlan = {
    ...ad,
    ...(p.title ? { title: p.title } : {}),
    ...(p.brief ? { brief: p.brief } : {}),
    ...(p.sellingPoint ? { sellingPoint: p.sellingPoint } : {}),
    ...(p.audience ? { audience: p.audience } : {}),
    ...(p.constraints ? { constraints: p.constraints } : {}),
    ...(p.negativePrompt ? { negativePrompt: p.negativePrompt } : {}),
    assetSpecs: p.assets || [],
    masterFrames: p.masterFrames || [],
    ruleSource: p.ruleSource,
    duration,
    ratio,
    filmResolution,
    source: input.source,
    warnings: input.warnings,
    refs: hasPreboundRefs ? [] : ad.refs,
    shots: rawShots,
    shotsConfirmed: false
  };
  const bound = hasPreboundRefs ? { refs: draftPlan.refs, shots: rawShots, matchedCount: 0 } : bindAssetsToAd(draftPlan, nodes);
  return {
    title: draftPlan.title,
    brief: draftPlan.brief,
    sellingPoint: draftPlan.sellingPoint,
    audience: draftPlan.audience,
    constraints: draftPlan.constraints,
    negativePrompt: draftPlan.negativePrompt,
    assetSpecs: draftPlan.assetSpecs,
    masterFrames: draftPlan.masterFrames,
    ruleSource: draftPlan.ruleSource,
    duration: draftPlan.duration,
    ratio: draftPlan.ratio,
    filmResolution: draftPlan.filmResolution,
    source: draftPlan.source,
    warnings: draftPlan.warnings,
    refs: bound.refs,
    shots: bound.shots,
    shotsConfirmed: false
  };
}
export function timelineIssue(ad:AdPlan) {
  if(!ad.shots.length)return '请先添加镜头';
  if(!Number.isFinite(ad.duration)||ad.duration<1||ad.duration>60)return '整片时长须在 1 至 60 秒内，可回策划页调整';
  const ranges=shotRanges(ad.shots);
  let cursor=0;
  for(const [index, range] of ranges.entries()){
    const shot=ad.shots[index];
    if(!shot.visual.trim()&&!shot.imagePrompt.trim()&&!shot.videoPrompt.trim())return '镜头 '+(index+1)+' 缺少画面说明';
    if(!(Number(shot.duration)>0))return '镜头 '+(index+1)+' 没有有效时长';
    if(!Number.isFinite(range.start)||Math.abs(range.start-cursor)>.02)return '镜头 '+(index+1)+' 有空档或重叠，可连续排时';
    cursor=range.end;
  }
  if(Math.abs(cursor-ad.duration)>.02)return '分镜共 '+Number(cursor.toFixed(3))+' 秒，成片设为 '+ad.duration+' 秒';
  return '';
}
function cleanTime(shots:AdShot[]) {
  return shots.map(s=>({...s,start:null}));
}

export function Storyboard({ad,setShots,busy,confirm,focusShot}:{
  ad:AdPlan;setShots:(shots:AdShot[])=>void;busy:string;confirm:()=>void;focusShot?:string
}){
  const [selected,setSelected]=useState(focusShot||ad.shots[0]?.id||'');
  const [source,showSource]=useState(false);
  const index=Math.max(0,ad.shots.findIndex(s=>s.id===selected));
  const active=ad.shots[index];
  const ranges=shotRanges(ad.shots);
  const issue=timelineIssue(ad);
  const edit=(fields:Partial<AdShot>)=>{
    setShots(ad.shots.map(s=>s.id===active?.id?{...s,...fields,confirmed:false}:s));
  };
  const add=()=>{
    if(ad.shots.length>=32)return;
    const fresh=emptyShot(ad.shots.length+1);
    setShots([...ad.shots,fresh]);setSelected(fresh.id);
  };
  const reorder=(by:number)=>{
    const next=ad.shots.slice();
    if(!next[index+by])return;
    [next[index],next[index+by]]=[next[index+by],next[index]];
    setShots(cleanTime(next));
  };
  const split=()=>{
    if(!active||ad.shots.length>=32)return;
    const first=active.duration?Math.floor(active.duration*500)/1000:null;
    const second=active.duration&&first?Number((active.duration-first).toFixed(3)):null;
    const next={...emptyShot(index+2),title:active.title+' · 后段',duration:second,visual:active.visual,motion:active.motion,
      audio:active.audio,original:active.original,refs:active.refs};
    const items=[...ad.shots.slice(0,index),{...active,title:active.title+' · 前段',duration:first,confirmed:false},next,...ad.shots.slice(index+1)];
    setShots(cleanTime(items));setSelected(next.id);
  };
  const merge=()=>{
    const following=ad.shots[index+1];
    if(!active||!following)return;
    const combine=(a:string,b:string)=>[a,b].filter(Boolean).join('\n');
    const item={...active,duration:active.duration&&following.duration?active.duration+following.duration:null,
      visual:combine(active.visual,following.visual),motion:combine(active.motion,following.motion),
      audio:combine(active.audio,following.audio),dialogue:combine(active.dialogue,following.dialogue),
      original:combine(active.original,following.original),refs:[...active.refs,...following.refs],confirmed:false};
    setShots(cleanTime(ad.shots.flatMap((s,i)=>i===index?[item]:i===index+1?[]:[s])));
  };
  const equal=()=>{
    if(!ad.shots.length||ad.duration<=0)return;
    let previous=0;
    setShots(ad.shots.map((s,i)=>{
      const end=Math.round(ad.duration*(i+1)*1000/ad.shots.length)/1000;
      const duration=Number((end-previous).toFixed(3));previous=end;
      return {...s,duration,start:null};
    }));
  };
  return <div className="ad-columns ad-shots">
    <section className="ad-panel ad-stack">
      <div className="ad-row ad-between"><h2>镜头顺序</h2><span className="ad-muted">{ad.shots.length} 个 · {Number((ranges.at(-1)?.end||0).toFixed(3))} 秒</span></div>
      <div className="ad-row ad-wrap">
        <button className="ad-button" onClick={add} disabled={ad.shots.length>=32}><Plus size={15}/>新增镜头</button>
        <button className="ad-button" onClick={()=>setShots(cleanTime(ad.shots))} disabled={!ad.shots.length}>连续排时</button>
        <button className="ad-button" onClick={equal} disabled={!ad.shots.length}>均分总时长</button>
      </div>
      <div className="ad-shotlist">
        {ad.shots.map((shot,i)=><button className="ad-shotrow" key={shot.id} aria-pressed={i===index} onClick={()=>setSelected(shot.id)}>
          <span className="ad-index">{String(i+1).padStart(2,'0')}</span>
          <span className="ad-flex"><strong>{shot.title}</strong><small>{shot.duration?prettyTime(ranges[i].start)+'–'+prettyTime(ranges[i].end):'待设置时长'}</small></span>
          <ChevronRight size={14}/>
        </button>)}
        {!ad.shots.length&&<p className="ad-empty">暂无镜头。添加后填写画面和时长。</p>}
      </div>
    </section>
    <section className="ad-panel ad-stack">
      {active&&<>
        <div className="ad-row ad-between ad-wrap">
          <h2>编辑镜头 {String(index+1).padStart(2,'0')}</h2>
          <div className="ad-row">
            <button className="ad-icon" title="上移镜头" disabled={index===0} onClick={()=>reorder(-1)}><ArrowUp size={16}/></button>
            <button className="ad-icon" title="下移镜头" disabled={index===ad.shots.length-1} onClick={()=>reorder(1)}><ArrowDown size={16}/></button>
            <button className="ad-button" title="拆分为两条，可分别编辑" onClick={split} disabled={ad.shots.length>=32}><Scissors size={14}/>拆分</button>
            <button className="ad-button" onClick={merge} disabled={index===ad.shots.length-1}><ArrowLeftRight size={14}/>与下一条合并</button>
            <button className="ad-icon" title="删除镜头" onClick={()=>{if(window.confirm('从工作台移除这个镜头？已生成的素材会保留。'))setShots(cleanTime(ad.shots.filter(s=>s.id!==active.id)));}}><Trash2 size={15}/></button>
          </div>
        </div>
        <div className="ad-fields">
          <div className="ad-three">
            <label>镜头名称<input className="ad-input" aria-label="镜头名称" maxLength={90} value={active.title} onChange={e=>edit({title:e.target.value})}/></label>
            <label>开始时间（秒）<input className="ad-input" type="number" min={0} step=".001" value={active.start??''}
              placeholder={'接续 · '+ranges[index].start} onChange={e=>edit({start:e.target.value===''?null:Number(e.target.value)})}/></label>
            <label>时长（秒）<input className="ad-input" type="number" min={.1} step=".001" value={active.duration??''}
              onChange={e=>edit({duration:e.target.value===''?null:Number(e.target.value)})}/></label>
          </div>
          {([['visual','画面'],['motion','动作与运镜'],['dialogue','对白或字幕'],['audio','声音']] as const).map(([k,title])=>
            <label key={k}>{title}<textarea className="ad-input" rows={2} value={active[k]} maxLength={1600} onChange={e=>edit({[k]:e.target.value})}/></label>)}
        </div>
        {active.original&&<div><button className="ad-button ghost" onClick={()=>showSource(v=>!v)}>{source?'收起脚本原文':'查看脚本原文'}</button>
          {source&&<pre className="ad-source">{active.original}</pre>}</div>}
      </>}
      {!active&&<div className="ad-empty">分镜会显示在这里。</div>}
      <div className="ad-row ad-end ad-wrap">
        {issue&&<span className="ad-muted ad-flex">{issue}</span>}
        <button className="ad-button primary" disabled={!!issue||!!busy} onClick={confirm}><Check size={16}/>确认分镜并放入画布</button>
      </div>
    </section>
  </div>;
}
