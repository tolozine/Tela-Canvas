import { useEffect, useRef } from 'react';
import { Check, ChevronRight, Image, LoaderCircle, Lock, Plus, RefreshCw, ShieldAlert, ShieldCheck, Sparkles, Square, Trash2, Upload } from 'lucide-react';
import type { CanvasNode, JobRecord, ModelOption } from '../types';
import { Elapsed } from '../components/Elapsed';
import { api } from '../api';
import { ModelOptions } from '../agent/Preferences';
import { assetKind, Preview, ReferenceShelf, type AssetKind } from './Assets';
import { type AdPlan, type AdShot, type ImageReviewReport, type RuleShotCheck, ensureMasterFrames, prettyTime, shotRanges, uniqueRefs } from './types';

export type ShowPicker=(target:'global'|'shot'|'film'|'select'|'master'|'master-select',kind:AssetKind,shotId?:string)=>void;
export interface StageData {
  ad:AdPlan;nodes:CanvasNode[];jobs:JobRecord[];busy:string;
  pick:ShowPicker;preview:(node:CanvasNode)=>void;
}
export const activeNode=(node?:CanvasNode)=>node?.status==='running'||node?.status==='queued';
export function JobState({node,jobs}:{node:CanvasNode;jobs:JobRecord[]}) {
  const job=jobs.find(j=>j.id===node.jobId);
  const busy=activeNode(node);
  return <div className="ad-job">
    <div className="ad-row ad-wrap">
      {busy?<LoaderCircle size={14} className="ad-spin"/>:node.status==='success'?<Check size={15}/>:null}
      <span className="ad-flex">{node.status==='success'?'已完成':busy?job?.phase||node.phase||'等待生成':node.phase||'任务未完成'}</span>
      <small><Elapsed start={busy?job?.startedAt:0} seconds={node.elapsedSeconds??job?.elapsedSeconds}/></small>
      {busy&&node.jobId&&<button className="ad-icon" title="停止生成" onClick={()=>api.cancelJob(node.jobId!).catch(()=>{})}><Square size={13}/></button>}
    </div>
    {busy&&<progress value={job?.percent||node.percent||0} max={100}/>}
    {node.error&&<p className="ad-alert">{node.error}</p>}
  </div>;
}

export function Thumbnail({node}:{node?:CanvasNode}){
  return node?.mediaUrl?<img src={node.mediaUrl} alt="" loading="lazy"/>:<span className="ad-thumb-placeholder"><Image size={18}/></span>;
}
export function ShotList({ad,nodes,selected,select,checks}:{
  ad:AdPlan;nodes:CanvasNode[];selected?:string;select:(id:string)=>void;checks?:RuleShotCheck[];
}){
  const ranges=shotRanges(ad.shots);
  return <section className="ad-panel ad-stage-list">
    <div className="ad-row ad-between"><h2>分镜列表</h2><small>{ad.shots.length} 个镜头</small></div>
    {ad.shots.map((shot,i)=>{
      const thumb=nodes.find(n=>n.id===shot.selectedImageId)||nodes.find(n=>n.adShotId===shot.id&&n.adRole==='image-result'&&n.status==='success')||
        nodes.find(n=>n.id===shot.refs.find(r=>r.kind==='image')?.nodeId);
      const time=shot.duration?prettyTime(ranges[i].start)+'–'+prettyTime(ranges[i].end):'待设置时间';
      const chk=checks?.find(c=>c.shotId===shot.id);
      return <button type="button" className="ad-shotrow" aria-pressed={shot.id===selected} key={shot.id} onClick={()=>select(shot.id)}>
        <Thumbnail node={thumb}/><span className="ad-flex ad-ellipsis"><strong>{String(i+1).padStart(2,'0')} {shot.title}</strong>
          <small>{time}{shot.pipelineMode?' · '+shot.pipelineMode:''}</small>
          <span className="ad-row" style={{gap:4}}>
            <span className={'ad-tag '+(shot.confirmed?'good':'')}>{shot.confirmed?'已确认':shot.imagePrompt?'待确认':'待补写'}</span>
            {chk && <span className={'ad-tag '+(chk.status==='PASS'?'good':'')}>{chk.status==='PASS'?'前检通过':chk.status==='BLOCKED'?'拦截':'警告'}</span>}
          </span>
        </span><ChevronRight size={14}/>
      </button>;
    })}
  </section>;
}

export function PromptEditor({ad,nodes,busy,pick,preview,shot,check,replaceClean,askAssistant,update,template,writeAI,confirmAll,next}:StageData&{
  shot:AdShot;check?:RuleShotCheck;replaceClean?:(nodeId:string,cleanRelPath:string)=>void;
  askAssistant?:(prompt?:string)=>void;
  update:(fields:Partial<AdShot>)=>void;template:()=>void;writeAI:()=>void;confirmAll:()=>void;next:()=>void;
}){
  const refs=uniqueRefs([...ad.refs,...shot.refs]);
  const global=ad.refs.map(ref=>ref.nodeId);
  const index=ad.shots.indexOf(shot);
  return <section className="ad-panel ad-stack">
    <div className="ad-row ad-between ad-wrap">
      <div className="ad-row ad-wrap">
        <h2>镜头 {String(index+1).padStart(2,'0')} · {shot.title}</h2>
        {shot.pipelineMode && <span className="ad-tag">{shot.pipelineMode}</span>}
        {shot.cameraVisible!==undefined && <span className="ad-tag">{shot.cameraVisible?'顶摄可见':'顶摄画外'}</span>}
      </div>
      <span className="ad-tag">{shot.duration||'–'} 秒</span>
    </div>
    <div className="ad-original"><span className="ad-tag">原分镜</span> {shot.original||[shot.visual,shot.motion,shot.dialogue].filter(Boolean).join('，')}
      {shot.lightZones&&<div style={{marginTop:4}}><small>预期光效分区：{shot.lightZones}</small></div>}
    </div>
    {check && (check.errors.length>0 || check.warnings.length>0) && <div className="ad-alert ad-stack" style={{gap:6}}>
      <div className="ad-row ad-between ad-wrap">
        <strong className="ad-row"><ShieldAlert size={15}/>规则前检：{check.status==='BLOCKED'?'存在阻塞项（生图前须修复）':'有优化建议'}</strong>
        {askAssistant && <button type="button" className="ad-button primary" onClick={()=>askAssistant(
          `请修复镜头「${shot.title}」的以下规则前检问题并直接更新该镜头的提示词：\n${[...check.errors, ...check.warnings].map(x=>'- '+x).join('\n')}`
        )}><Sparkles size={13}/>让 AI 助手一键修复</button>}
      </div>
      {check.errors.map((e,i)=><div key={'e'+i}>• [拦截] {e}</div>)}
      {check.warnings.map((w,i)=><div key={'w'+i}>• [提示] {w}</div>)}
      {replaceClean && check.replacements?.filter(r=>r.nodeId).map((r,i)=><button key={i} type="button" className="ad-button primary" onClick={()=>replaceClean(r.nodeId,r.cleanRelPath)}>
        <RefreshCw size={13}/>一键将「{r.originalName}」替换为干净裁切版
      </button>)}
    </div>}
    <h3>本镜头引用</h3>
    <ReferenceShelf refs={refs} nodes={nodes} scope="本镜头" globalIds={global} add={k=>pick('shot',k,shot.id)}
      edit={(id,role)=>update({refs:shot.refs.map(r=>r.nodeId===id?{...r,role}:r),confirmed:false})}
      remove={id=>update({refs:shot.refs.filter(r=>r.nodeId!==id),confirmed:false})}
      hideGlobalRemove onPreview={preview}/>
    <div className="ad-two ad-prompts">
      {([['imagePrompt','生图提示词'],['videoPrompt','视频提示词']] as const).map(([key,label])=><label key={key}>{label}
        <textarea className="ad-input" value={shot[key]} maxLength={3600} rows={6} onChange={e=>update({[key]:e.target.value,confirmed:false})}/>
      </label>)}
    </div>
    <label className="ad-fields">本镜头负向排除词（可选，会与全片负向词合并）
      <input className="ad-input" value={shot.negativePrompt||''} maxLength={800} placeholder="如：主体位移、产品变形、畸形手指、乱码文字…"
        onChange={e=>update({negativePrompt:e.target.value})}/>
    </label>
    <div className="ad-row ad-wrap">
      <button className="ad-button" disabled={!!busy} onClick={template}><RefreshCw size={14}/>从分镜填入空白</button>
      <button className="ad-button" disabled={!!busy} onClick={writeAI}>AI 重写本镜头</button>
      {askAssistant && <button type="button" className="ad-button" onClick={()=>askAssistant()}><Sparkles size={14}/>打开 AI 助手微调</button>}
      <span className="ad-muted ad-flex">{ad.shots.filter(s=>s.confirmed).length} / {ad.shots.length} 个镜头已确认</span>
      <button className="ad-button" disabled={!shot.imagePrompt.trim()||!shot.videoPrompt.trim()||shot.confirmed} onClick={()=>update({confirmed:true})}><Check size={15}/>确认提示词</button>
      <button className="ad-button" disabled={ad.shots.some(s=>!s.imagePrompt.trim()||!s.videoPrompt.trim())||ad.shots.every(s=>s.confirmed)} onClick={confirmAll}>确认全部</button>
      <button className="ad-button primary" onClick={next} disabled={!ad.shots.some(s=>s.confirmed)}>进入母版锁定 <ChevronRight size={15}/></button>
    </div>
  </section>;
}

export function ImageStage({ad,nodes,busy,jobs,pick,preview,models,setModel,selectImage,deleteCandidate,generate,openMasters,reviews,reviewNode,reviewingId,next,focusShot}:StageData&{
  models:ModelOption[];setModel:(id:string)=>void;selectImage:(shotId:string,nodeId:string)=>void;
  deleteCandidate:(shotId:string,node:CanvasNode)=>void;
  generate:(ids:string[])=>void;
  openMasters:()=>void;
  reviews?:Record<string,ImageReviewReport>;
  reviewNode?:(node:CanvasNode,shotId?:string)=>void;
  reviewingId?:string;
  next:()=>void;focusShot?:string;
}){
  const focus=useRef<HTMLElement>(null);
  useEffect(()=>{focus.current?.scrollIntoView({block:'nearest'});},[focusShot]);
  const hasSelection=ad.shots.filter(s=>nodes.some(n=>n.id===s.selectedImageId&&assetKind(n)==='image')).length;
  const busyShot=(id:string)=>nodes.some(n=>n.adShotId===id&&n.adRole==='image-result'&&activeNode(n));
  const missing=ad.shots.filter(s=>s.confirmed&&!s.selectedImageId&&!busyShot(s.id)&&
    !nodes.some(n=>n.adShotId===s.id&&n.adRole==='image-result'&&n.status==='success'));
  const masters=ensureMasterFrames(ad);
  const lockedMasters=masters.filter(m=>m.lockedNodeId&&nodes.some(n=>n.id===m.lockedNodeId&&assetKind(n)==='image'));
  const mCast=masters.find(m=>m.id==='MASTER_CAST');
  const mProd=masters.find(m=>m.id==='MASTER_PRODUCT');
  const mRoom=masters.find(m=>m.id==='MASTER_ROOM_TV');
  const mStyle=masters.find(m=>m.id==='MASTER_STYLE');
  return <section className="ad-panel ad-stack">
    <div className="ad-row ad-wrap ad-between">
      <div><h2>选择各镜头的分镜图</h2><small>{hasSelection} / {ad.shots.length} 个镜头已选</small></div>
      <div className="ad-row ad-wrap">
        <select className="ad-input ad-fit" aria-label="广告生图模型" value={ad.imageModel} onChange={e=>setModel(e.target.value)}>
          <ModelOptions models={models} kind="image" value={ad.imageModel}/>
        </select>
        <button className="ad-button" onClick={()=>generate(missing.map(s=>s.id))} disabled={!!busy||!missing.length}><Image size={16}/>批量生成待出图镜头</button>
        <button className="ad-button primary" disabled={hasSelection!==ad.shots.length||!ad.shots.length} onClick={next}>进入整片生成 <ChevronRight size={14}/></button>
      </div>
    </div>
    <div className="ad-doc ad-row ad-between ad-wrap" style={{gap:10}}>
      <div className="ad-row ad-wrap" style={{gap:8}}>
        <strong className="ad-row"><Lock size={14}/>母版一致性锁定（{lockedMasters.length}/{masters.length}）：</strong>
        {masters.map(mf=>{
          const mNode=mf.lockedNodeId?nodes.find(n=>n.id===mf.lockedNodeId):undefined;
          const locked=Boolean(mNode&&assetKind(mNode)==='image');
          const shortName=mf.id==='MASTER_CAST'?'角色母版':mf.id==='MASTER_PRODUCT'?'产品母版':mf.id==='MASTER_ROOM_TV'?'环境母版':'风格母版';
          return <button key={mf.id} type="button" className="ad-button ghost"
            style={{minHeight:28,padding:'2px 7px',border:'1px solid var(--ad-line)'}}
            onClick={()=>locked&&mNode?preview(mNode):openMasters()}>
            {locked&&mNode?.mediaUrl&&<img src={mNode.mediaUrl} alt="" style={{width:20,height:20,objectFit:'cover',borderRadius:4}}/>}
            <span>{shortName}</span>
            <span className={'ad-tag '+(locked?'good':'')}>{locked?(mf.injectMode==='off'?'已关闭':'已锁'):'未锁'}</span>
          </button>;
        })}
      </div>
      <button type="button" className="ad-button" onClick={openMasters}><Lock size={13}/>前往调整母版</button>
    </div>
    {(!mCast?.lockedNodeId || !mProd?.lockedNodeId) && <div className="ad-alert ad-row ad-between ad-wrap">
      <span>提示：尚未锁定「角色母版」或「产品母版」，直接批量生图容易出现演员或产品外观不一致，建议先到上一步「母版锁定」定稿。</span>
      <button type="button" className="ad-button" onClick={openMasters}>去锁定母版</button>
    </div>}
    <div className="ad-image-rows">
      {ad.shots.map((shot,i)=>{
        const generated=nodes.filter(n=>n.adRole==='image-result'&&n.adShotId===shot.id).reverse();
        const picked=nodes.find(n=>n.id===shot.selectedImageId);
        const list=picked&&!generated.some(n=>n.id===picked.id)?[picked,...generated]:generated;
        const wantsProduct=shot.pipelineMode==='PRODUCT_LOCKED'||shot.pipelineMode==='SYNC_COMP_OR_3D'||shot.cameraVisible===true||!shot.pipelineMode;
        const wantsRoom=shot.pipelineMode!=='AI_ACTING'||!shot.pipelineMode;
        const inherited=[
          ...(mCast?.lockedNodeId&&mCast.injectMode!=='off'?[{nodeId:mCast.lockedNodeId,kind:'image' as const,role:'角色母版'}]:[]),
          ...(mProd?.lockedNodeId&&mProd.injectMode!=='off'&&(mProd.injectMode==='all'||wantsProduct)?[{nodeId:mProd.lockedNodeId,kind:'image' as const,role:'产品母版'}]:[]),
          ...(mRoom?.lockedNodeId&&mRoom.injectMode!=='off'&&(mRoom.injectMode==='all'||wantsRoom)?[{nodeId:mRoom.lockedNodeId,kind:'image' as const,role:'环境母版'}]:[]),
          ...(mStyle?.lockedNodeId&&mStyle.injectMode!=='off'?[{nodeId:mStyle.lockedNodeId,kind:'image' as const,role:'风格母版'}]:[])
        ];
        const submitRefs=uniqueRefs([...inherited,...shot.refs,...ad.refs]).filter(r=>r.kind==='image').slice(0,4);
        return <article className="ad-image-row" key={shot.id} ref={shot.id===focusShot?focus:undefined}>
          <div className="ad-row ad-wrap">
            <span className="ad-index">{String(i+1).padStart(2,'0')}</span>
            <h3 className="ad-flex">{shot.title} {shot.pipelineMode && <span className="ad-tag" style={{marginLeft:6}}>{shot.pipelineMode}</span>}</h3>
            <button className="ad-button" onClick={()=>pick('shot','image',shot.id)}><Plus size={14}/>添加参考图</button>
            <button className="ad-button" onClick={()=>pick('select','image',shot.id)}><Upload size={15}/>上传或选图</button>
            <button className="ad-button" onClick={()=>generate([shot.id])} disabled={!shot.confirmed||!!busy||busyShot(shot.id)}><Plus size={14}/>{generated.length?'再出一张':'生成图片'}</button>
          </div>
          {submitRefs.length>0 && <div className="ad-row ad-wrap" style={{gap:6}}>
            <small>本次生成提交参考图（{submitRefs.length}）：</small>
            {submitRefs.map((ref,rIdx)=>{
              const rNode=nodes.find(n=>n.id===ref.nodeId);
              return <button key={ref.nodeId} type="button" className="ad-button ghost" style={{minHeight:26,padding:'2px 6px',border:'1px solid var(--ad-line)'}}
                onClick={()=>rNode&&preview(rNode)} title={ref.role||rNode?.fileName}>
                {rNode?.mediaUrl && <img src={rNode.mediaUrl} alt="" style={{width:20,height:20,objectFit:'cover',borderRadius:4}}/>}
                <span>图{rIdx+1} · {rNode?.fileName||rNode?.title||'参考图'}</span>
              </button>;
            })}
          </div>}
          {!shot.confirmed&&<small>确认本镜头的提示词后可生成，也可直接选择已有图片。</small>}
          <div className="ad-candidates">{list.map(node=>{
            const rev=reviews?.[node.id];
            return <div className="ad-candidate" data-selected={node.id===shot.selectedImageId} key={node.id}>
              {node.mediaUrl&&<Preview node={node} onPreview={()=>preview(node)}/>}
              {node.adRole==='image-result'&&<JobState node={node} jobs={jobs}/>}
              <div className="ad-row" style={{marginTop:6}}>
                {assetKind(node)==='image'&&<button className={'ad-button ad-flex '+(node.id===shot.selectedImageId?'selected':'')} onClick={()=>selectImage(shot.id,node.id)}>
                  {node.id===shot.selectedImageId?<><Check size={14}/>已选用</>:'选用这张'}
                </button>}
                {assetKind(node)==='image'&&reviewNode&&<button className="ad-icon" title="AI 只读独立审核（按 IMAGE_REVIEW_CHECKLIST）"
                  disabled={!!reviewingId} onClick={()=>reviewNode(node,shot.id)}>
                  {reviewingId===node.id?<LoaderCircle size={14} className="ad-spin"/>:<ShieldCheck size={14}/>}
                </button>}
                {!activeNode(node)&&<button className="ad-icon" title={node.adRole==='image-result'?'删除这张生成图':'取消选用此图'} onClick={()=>deleteCandidate(shot.id,node)}>
                  <Trash2 size={14}/>
                </button>}
              </div>
              {rev && <div className="ad-doc" style={{marginTop:6,fontSize:11.5}}>
                <div className="ad-row ad-between">
                  <span className={'ad-tag '+(rev.status==='PASS'?'good':'')}>审核：{rev.status}</span>
                  <small>{rev.modelName}</small>
                </div>
                <p style={{margin:'4px 0'}}>{rev.summary}</p>
                {rev.minimalFix && <p className="ad-alert" style={{margin:'4px 0'}}>建议修正：{rev.minimalFix}</p>}
                {rev.items?.length>0 && <details><summary>逐项证据（{rev.items.length}）</summary>
                  {rev.items.map((it,k)=><div key={k} style={{marginTop:3}}>• <strong>{it.check}</strong> [{it.verdict}]：{it.evidence}</div>)}
                </details>}
              </div>}
            </div>;
          })}</div>
          {!list.length&&<div className="ad-empty">生成图片或从画布选一张。</div>}
        </article>;
      })}
    </div>
  </section>;
}
