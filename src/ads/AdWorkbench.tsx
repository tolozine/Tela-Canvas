import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Clapperboard, Grid2X2, LayoutGrid, LoaderCircle, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { CanvasNode, JobRecord, ModelOption, ProjectDoc } from '../types';
import { agentApi } from '../agent/api';
import { adApi, rulesApi } from './api';
import { AssetPicker, assetAccept, assetKind, assetNames, ReferenceShelf, reference, type PickerConfig } from './Assets';
import { bindAssetsToAd, BriefForm, buildImported, ScriptImport, Storyboard, timelineIssue } from './Stages';
import { ImageStage, PromptEditor, ShotList, type ShowPicker } from './ProductionStages';
import { MasterStage } from './MasterStage';
import { FilmStage } from './FilmStage';
import { AdAssistant } from './AdAssistant';
import { emptyAd, ensureMasterFrames, uniqueRefs, type AdAssistPatch, type AdGraphPatch, type AdMasterFrame, type AdPlan, type AdShot, type AdStage, type ImageReviewReport, type RuleLibraryInfo, type RulePromptCheckReport } from './types';
import './ad.css';

const stages = ['广告策划','分镜','分镜提示词','母版锁定','图片生成','视频生成'];
interface Props {
  project:ProjectDoc;stage:AdStage;models:ModelOption[];jobs:JobRecord[];focusShot?:string;filmLabel:string;
  setStage:(value:AdStage)=>void;onSave:(ad:AdPlan)=>void;onFlush:()=>Promise<void>;
  onGraph:(patch:AdGraphPatch)=>void;onClose:()=>void;onOpenProjects?:()=>void;onOpenChatSettings?:()=>void;onLocate:(ids:string[])=>void;
  onDeleteNode:(id:string)=>void;onSyncNodes:(updater:(prev:CanvasNode[])=>CanvasNode[])=>void;
  onNotify:(msg:string)=>void;onPreview:(n:CanvasNode)=>void;onUpload:(files:File[])=>Promise<CanvasNode[]>;
}

function fillPrompt(ad:AdPlan,shot:AdShot):AdShot {
  const sources=uniqueRefs([...ad.refs,...shot.refs]).filter(r=>r.kind==='image');
  const hints=sources.map((ref,i)=>ref.role?'从 @图'+(i+1)+' 取'+ref.role:'').filter(Boolean);
  const ratioLabel=ad.ratio==='9:16'?'9:16 竖屏构图':ad.ratio==='1:1'?'1:1 方形构图':(ad.ratio||'16:9')+' 横屏构图';
  const imagePrompt=shot.imagePrompt.trim()||[ratioLabel+'。',shot.visual,...hints,shot.dialogue&&'可见文字根据分镜原稿确定，保留指定品牌。'].filter(Boolean).join('\n');
  const videoPrompt=shot.videoPrompt.trim()||[
    ratioLabel+'，以该镜头的选定分镜图为画面基准。',shot.motion,shot.audio&&'声音：'+shot.audio,
    shot.dialogue&&'原稿对白或字幕：'+shot.dialogue
  ].filter(Boolean).join('\n');
  return {...shot,imagePrompt,videoPrompt};
}

export function AdWorkbench({project,stage,setStage,models,jobs,focusShot,filmLabel,onSave,onFlush,onGraph,onClose,onOpenProjects,onOpenChatSettings,onLocate,onDeleteNode,onSyncNodes,onNotify,onPreview,onUpload}:Props) {
  const [initial] = useState(()=>project.data.ad||emptyAd(project.projectTitle));
  const ad=project.data.ad||initial;
  const current=useRef(ad);
  current.current=ad;
  const [selected,setSelected]=useState(focusShot||ad.shots[0]?.id||'');
  const [busy,setBusy]=useState('');
  const activeWork=useRef(false);
  const [error,setError]=useState('');
  const [picker,setPicker]=useState<PickerConfig>();
  const [ruleLibrary,setRuleLibrary]=useState<RuleLibraryInfo|null>(null);
  const [importCheck,setImportCheck]=useState<{ok:boolean;output:string}|null>(null);
  const [promptCheck,setPromptCheck]=useState<RulePromptCheckReport|null>(null);
  const [reviews,setReviews]=useState<Record<string,ImageReviewReport>>({});
  const [reviewingId,setReviewingId]=useState('');
  const [assistantOpen,setAssistantOpen]=useState(false);
  const [assistantPrompt,setAssistantPrompt]=useState<string|undefined>();
  const [assistUndoStack,setAssistUndoStack]=useState<AdPlan[]>([]);
  const body = useRef<HTMLDivElement>(null);
  useEffect(()=>{ void rulesApi.library().then(setRuleLibrary).catch(()=>{}); },[]);
  const nodes=project.data.nodes;
  const shot=ad.shots.find(s=>s.id===selected)||ad.shots[0];
  const title=ad.title.trim()||'新建广告';
  const mastersList=ensureMasterFrames(ad);
  const done=[!!ad.title&&!!(ad.brief||ad.source||ad.shots.length),ad.shotsConfirmed,
    ad.shots.length>0&&ad.shots.every(s=>s.confirmed),
    mastersList.some(m=>m.lockedNodeId&&nodes.some(n=>n.id===m.lockedNodeId&&assetKind(n)==='image')),
    ad.shots.length>0&&ad.shots.every(s=>nodes.some(n=>n.id===s.selectedImageId&&assetKind(n)==='image')),
    nodes.some(n=>n.adId===ad.id&&n.adRole==='film-result'&&n.status==='success')];

  const update=(fields:Partial<AdPlan>)=>{
    const now=current.current;
    const next={...now,...fields,modifiedAt:Math.max(Date.now(),now.modifiedAt+1)};
    current.current=next;
    onSave(next);
    return next;
  };
  const changeStage=(value:AdStage)=>{
    setStage(value);setError('');body.current?.scrollTo(0,0);
  };
  const editShot=(id:string,fields:Partial<AdShot>)=>{
    update({shots:current.current.shots.map(s=>s.id===id?{...s,...fields}:s)});
  };
  const apply=async(label:string,work:()=>Promise<void>)=>{
    if(activeWork.current)return;
    activeWork.current=true;setBusy(label);setError('');
    try{await work();}
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{activeWork.current=false;setBusy('');}
  };
  const saved=async()=>{
    if(!project.data.ad)update({});
    await onFlush();
    return current.current;
  };
  const importScript=(input:File|string,extraMedia:File[]=[])=>apply('解析策划案',async()=>{
    if(current.current.shots.length&&!window.confirm('用这份策划案替换当前策划信息与分镜？已生成的素材会保留。'))return;
    if(typeof input!=='string'&&input.size>12*1024*1024)throw new Error('策划案文件超过 12 MB');
    const data=typeof input==='string'?await adApi.parse(input):await adApi.import(input);
    let allNodes=project.data.nodes;
    if(extraMedia.length){
      const specs=data.plan?.assets||[];
      const wanted=new Set(specs.filter(s=>!s.prohibited&&s.fileName).map(s=>s.fileName.toLowerCase()));
      const picked=wanted.size?extraMedia.filter(f=>wanted.has(f.name.toLowerCase())):extraMedia;
      const toUp=picked.length?picked:extraMedia.slice(0,12);
      const uploaded=await onUpload(toUp);
      allNodes=[...allNodes,...uploaded];
    }
    const patch=buildImported(current.current,data,allNodes);
    update(patch);
    setSelected(data.shots[0]?.id||'');
    const assetCount=data.plan?.assets?.filter(a=>!a.prohibited).length||0;
    onNotify('已导入完整策划案：'+data.shots.length+' 个镜头'+(assetCount?'，识别 '+assetCount+' 项参考图':''));
  });
  const importFromRuleLibrary=(fileName:string)=>apply('导入规则库策划案与参考图',async()=>{
    if(current.current.shots.length&&!window.confirm('从本地规则库导入「'+fileName+'」并替换当前策划与分镜？已生成的素材会保留。'))return;
    await onFlush();
    const data=await rulesApi.importScript(project.id,fileName);
    const added=data.addedNodes||[];
    if(added.length) onSyncNodes(prev=>[...prev,...added.filter(a=>!prev.some(p=>p.id===a.id))]);
    const patch=buildImported(current.current,data,[...project.data.nodes,...added]);
    update(patch);
    setImportCheck(data.checkReport||null);
    setPromptCheck(null);
    setSelected(data.shots[0]?.id||'');
    onNotify('已导入规则库策划案：'+data.shots.length+' 个镜头，自动加载 '+added.length+' 张干净参考图');
  });
  const runRuleCheck=()=>apply('规则前检',async()=>{
    await saved();
    const report=await rulesApi.checkPrompts(project.id);
    setPromptCheck(report);
    onNotify(report.ok
      ? `规则前检通过（${report.summary.passed} 通过，${report.summary.warned} 警告）`
      : `规则前检拦截 ${report.summary.blocked} 个镜头，请按提示修复`);
  });
  const replaceCleanRef=(nodeId:string,cleanRelPath:string)=>apply('替换干净裁切参考图',async()=>{
    await saved();
    const {node}=await rulesApi.replaceClean(project.id,nodeId,cleanRelPath);
    onSyncNodes(prev=>prev.map(n=>n.id===node.id?node:n));
    const report=await rulesApi.checkPrompts(project.id);
    setPromptCheck(report);
    onNotify('已自动替换为干净裁切版：'+node.fileName);
  });
  const generateMasters=(masterIds:string[])=>apply('提交母版生成',async()=>{
    const ensured=ensureMasterFrames(current.current);
    if(!current.current.masterFrames?.length || current.current.masterFrames.length < 4){
      update({masterFrames:ensured});
    }
    const data=await saved();
    const result=await adApi.render({projectId:project.id,modifiedAt:data.modifiedAt,action:'master',masterIds,requestId:crypto.randomUUID()});
    onGraph(result.patch);
    onNotify('已提交 '+result.jobIds.length+' 条母版生成任务');
  });
  const draftMasters=()=>apply('AI 生成 4 套母版提示词',async()=>{
    const config=await agentApi.config();
    const model=config.models.find(m=>m.id===config.prefs.model);
    if(!model)throw new Error('请先在画布助手选择可用对话模型');
    const data=await saved();
    const res=await adApi.draft({projectId:project.id,modifiedAt:data.modifiedAt,action:'masters',allowExternal:!model.local});
    const byId=new Map((res.masters||[]).map(m=>[m.id,m.prompt]));
    const next=ensureMasterFrames(current.current).map(m=>byId.get(m.id)?{...m,prompt:byId.get(m.id)!}:m);
    update({masterFrames:next});
    onNotify('已生成角色、产品、环境、风格 4 套母版提示词');
  });
  const updateMaster=(masterId:string,patch:Partial<AdMasterFrame>)=>{
    const base=ensureMasterFrames(current.current);
    update({masterFrames:base.map(m=>m.id===masterId?{...m,...patch}:m)});
  };
  const reviewCandidate=async(node:CanvasNode,shotId?:string)=>{
    if(reviewingId)return;
    setReviewingId(node.id);setError('');
    try{
      await saved();
      const report=await rulesApi.reviewImage(project.id,node.id,shotId);
      setReviews(prev=>({...prev,[node.id]:report}));
      onNotify(`独立审核完成：${report.status}`);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setReviewingId('');}
  };
  const runVideoQc=(nodeId:string)=>apply('视频自动质检',async()=>{
    await saved();
    const {qc}=await rulesApi.videoQc(project.id,nodeId);
    if(qc) onSyncNodes(prev=>prev.map(n=>n.id===nodeId?{...n,videoQc:qc}:n));
    onNotify(qc?.ok?'视频 QC 通过':'视频 QC 发现问题，请查看详情');
  });
  const applyAssistPatch=(patch:AdAssistPatch)=>{
    const snap=structuredClone(current.current);
    setAssistUndoStack(prev=>[...prev.slice(-10),snap]);
    const nextFields:Partial<AdPlan>={...(patch.briefFields||{})};
    if(patch.shotUpdates?.length){
      const byId=new Map(patch.shotUpdates.map(u=>[u.id,u]));
      nextFields.shots=current.current.shots.map(s=>{
        const u=byId.get(s.id);
        if(!u)return s;
        const {id:_ignore,...rest}=u;
        return {...s,...rest};
      });
    }
    if(patch.masterUpdates?.length){
      const byId=new Map(patch.masterUpdates.map(u=>[u.id,u.prompt]));
      nextFields.masterFrames=ensureMasterFrames(current.current).map(m=>byId.has(m.id)?{...m,prompt:byId.get(m.id)!}:m);
    }
    update(nextFields);
    onNotify('已应用 AI 助手修改（可随时撤销）');
  };
  const undoAssistPatch=()=>{
    setAssistUndoStack(prev=>{
      if(!prev.length)return prev;
      const last=prev[prev.length-1];
      update(last);
      onNotify('已撤销上一次 AI 助手修改');
      return prev.slice(0,-1);
    });
  };
  const openAssistantWith=(prompt?:string)=>{
    setAssistantOpen(true);
    if(prompt)setAssistantPrompt(prompt);
  };
  const uploadProposalAssets=(files:File[])=>apply('匹配并上传参考图',async()=>{
    const specs=current.current.assetSpecs||[];
    const allowed=files.filter(f=>/\.(png|jpe?g|webp|bmp|mp4|mov|webm|mp3|wav|m4a)$/i.test(f.name));
    if(!allowed.length)throw new Error('未找到可用的图片、视频或音频文件');
    const wantedNames=new Set(specs.filter(s=>!s.prohibited&&s.fileName).map(s=>s.fileName.toLowerCase()));
    const matchedFiles=wantedNames.size?allowed.filter(f=>wantedNames.has(f.name.toLowerCase())):allowed;
    const toUpload=matchedFiles.length?matchedFiles:allowed.slice(0,12);
    const uploaded=await onUpload(toUpload);
    const allNodes=[...project.data.nodes,...uploaded];
    if(specs.length){
      const bound=bindAssetsToAd(current.current,allNodes);
      update({refs:bound.refs,shots:bound.shots});
      onNotify('已上传 '+uploaded.length+' 个参考素材，并按策划案边界自动绑定');
    }else{
      const extra=uploaded.flatMap(n=>{const r=reference(n);return r?[r]:[];});
      update({refs:uniqueRefs([...current.current.refs,...extra])});
      onNotify('已上传并添加 '+extra.length+' 个全片参考素材');
    }
  });
  const plan=async(ids:string[]|null)=>{
    await apply(ids?'生成提示词':'规划分镜',async()=>{
      if(!ids&&ad.shots.length&&!window.confirm('让助手重新拆分当前脚本？原分镜将被替换，已生成素材会保留。'))return;
      const config=await agentApi.config();
      const model=config.models.find(m=>m.id===config.prefs.model);
      if(!model)throw new Error('请先在画布助手选择可用对话模型');
      if(!model.local&&!window.confirm('将策划和分镜文字发给「'+model.name+'」进行整理，可能产生费用。继续？'))return;
      const data=await saved();
      const params={projectId:project.id,modifiedAt:data.modifiedAt,allowExternal:!model.local};
      if(!ids){
        const draft=await adApi.draft({...params,action:'split'});
        if(!draft.shots?.length)throw new Error('未收到镜头，请调整需求后重试');
        if(current.current.modifiedAt!==data.modifiedAt)throw new Error('草稿生成期间方案已修改，请重新发起');
        update({shots:draft.shots,shotsConfirmed:false,warnings:[]});setSelected(draft.shots[0].id);
        changeStage(1);
        return;
      }
      const replacements=new Map<string,Pick<AdShot,'imagePrompt'|'videoPrompt'>>();
      for(let offset=0;offset<ids.length;offset+=5){
        setBusy('整理提示词 '+Math.min(offset+5,ids.length)+' / '+ids.length);
        const draft=await adApi.draft({...params,action:'prompts',shotIds:ids.slice(offset,offset+5)});
        for(const entry of draft.prompts||[])replacements.set(entry.id,entry);
      }
      if(current.current.modifiedAt!==data.modifiedAt)throw new Error('生成期间方案已修改，请重新发起');
      update({shots:current.current.shots.map(s=>replacements.has(s.id)?{...s,...replacements.get(s.id),confirmed:false}:s)});
    });
  };

  const openPicker:ShowPicker=(where,kind,shotId)=>{
    setPicker({
      kind,multiple:where!=='select'&&where!=='master-select',title:(where==='select'?'选定分镜图':where==='master-select'?'选定母图':'添加'+assetNames[kind]),
      accept(selectedNodes){
        const attachments=selectedNodes.flatMap(n=>{
          const item=reference(n);
          return item?.kind===kind?[item]:[];
        });
        if(!attachments.length)return;
        const data=current.current;
        if(where==='global')update({refs:uniqueRefs([...data.refs,...attachments]),shots:data.shots.map(s=>({...s,confirmed:false}))});
        if(where==='shot'&&shotId){
          const row=data.shots.find(s=>s.id===shotId);
          if(row)editShot(shotId,{refs:uniqueRefs([...row.refs,...attachments]),...(stage===4?{}:{confirmed:false})});
        }
        if(where==='master'&&shotId){
          const mf=ensureMasterFrames(data).find(m=>m.id===shotId);
          if(mf)updateMaster(shotId,{refs:uniqueRefs([...(mf.refs||[]),...attachments])});
        }
        if(where==='master-select'&&shotId){
          updateMaster(shotId,{lockedNodeId:attachments[0].nodeId});
        }
        if(where==='select'&&shotId)editShot(shotId,{selectedImageId:attachments[0].nodeId});
        if(where==='film')update({
          filmRefs:uniqueRefs([...data.filmRefs,...attachments]),
          excludedFilmRefs:data.excludedFilmRefs?.filter(id=>!attachments.some(r=>r.nodeId===id)),
          ...(kind==='audio'&&data.audioMode==='none'?{audioMode:'generate'}:{})
        });
        setPicker(undefined);
      }
    });
  };
  const generate=(kind:'image'|'film',ids?:string[])=>apply(kind==='image'?'提交生图':'提交整片',async()=>{
    const data=await saved();
    const allowExternal=kind==='image'&&data.imageModel!=='tela:minimax-h3';
    if(allowExternal&&!window.confirm('使用所选生图服务，提示词和参考图会发给对应服务，可能产生费用。继续？'))return;
    const result=await adApi.render({projectId:project.id,modifiedAt:data.modifiedAt,action:kind,
      requestId:crypto.randomUUID(),shotIds:ids,allowExternal});
    onGraph(result.patch);
    onNotify(kind==='film'?'已提交一条整片视频任务':'已提交 '+result.jobIds.length+' 条生图任务');
  });
  const sync=(navigate?:AdStage,locate=false)=>apply('更新画布',async()=>{
    const data=await saved();
    const {patch}=await adApi.render({projectId:project.id,modifiedAt:data.modifiedAt,action:'sync'});
    onGraph(patch);
    if(navigate!==undefined)changeStage(navigate);
    if(locate)onLocate(patch.nodes.map(node=>node.id));
    else onNotify('已更新画布节点和连线');
  });
  const settleShots=()=>{
    const reason=timelineIssue(current.current);
    if(reason){setError(reason);return;}
    update({shotsConfirmed:true,shots:current.current.shots.map(s=>fillPrompt(current.current,s))});
    void sync(2);
  };
  const data={ad,nodes,jobs,busy,pick:openPicker,preview:onPreview};
  return <section className="ad-workbench" aria-label="广告工作台"
    onKeyDown={e=>{
      if(e.key==='Escape'&&!e.nativeEvent.isComposing&&e.target instanceof Element&&!e.target.closest('input,textarea')){
        if(picker)setPicker(undefined);else onClose();
      }
    }}>
    <header className="ad-top ad-row">
      <button className="ad-button ghost" onClick={onClose}><ArrowLeft size={17}/>返回画布</button>
      {onOpenProjects && <button className="ad-button ghost" onClick={onOpenProjects}><LayoutGrid size={15}/>项目列表</button>}
      <div className="ad-brand"><Clapperboard size={18}/><strong>广告工作台</strong></div>
      <span className="ad-title ad-ellipsis">{title}</span>
      <span className="ad-tag">{ad.duration} 秒 · {ad.ratio}</span>
      <span className="ad-flex"/>
      {busy&&<span className="ad-row ad-muted"><LoaderCircle size={15} className="ad-spin"/>{busy}</span>}
      <button className={'ad-button '+(assistantOpen?'selected':'')} onClick={()=>setAssistantOpen(v=>!v)}>
        <Sparkles size={15}/>AI 修改助手
      </button>
      <button className="ad-button" disabled={!!busy||!ad.shots.length} onClick={()=>sync(undefined,true)}><Grid2X2 size={15}/>画布总览</button>
      <button className="ad-icon" title="关闭广告工作台" onClick={onClose}><X size={18}/></button>
    </header>
    <nav className="ad-stepper" aria-label="广告制作阶段">
      {stages.map((label,index)=><button key={label} className="ad-step" aria-current={index===stage?'step':undefined} onClick={()=>changeStage(index as AdStage)}>
        <span className="ad-step-number">{done[index]&&index!==stage?<Check size={14}/>:index+1}</span><span>{label}</span>
        {index<stages.length-1&&<ChevronRight size={15} className="ad-step-arrow"/>}
      </button>)}
    </nav>
    {error&&<div className="ad-workbench-error ad-row ad-alert" role="alert"><span className="ad-flex">{error}</span><button className="ad-icon" title="关闭错误提示" onClick={()=>setError('')}><X size={15}/></button></div>}
    <div className="ad-body">
    <div className="ad-main" ref={body}>
      {stage===0&&<div className="ad-columns ad-brief">
        <section className="ad-panel ad-stack">
          <div className="ad-row ad-between ad-wrap">
            <h2>全片策划</h2>
            <button className="ad-button" disabled={!!busy} onClick={()=>plan(null)}>
              <Sparkles size={14}/>交给助手拆分
            </button>
          </div>
          <BriefForm ad={ad} update={fields=>update({...fields,shotsConfirmed:false})}/>
          <h2>参考素材</h2>
          <ReferenceShelf refs={ad.refs} nodes={nodes} scope="全片共用" onPreview={onPreview}
            add={kind=>openPicker('global',kind)} edit={(id,role)=>update({refs:current.current.refs.map(r=>r.nodeId===id?{...r,role}:r)})}
            remove={id=>update({refs:current.current.refs.filter(r=>r.nodeId!==id),shots:current.current.shots.map(s=>({...s,confirmed:false}))})}/>
        </section>
        <ScriptImport ad={ad} nodes={nodes} busy={busy} ruleLibrary={ruleLibrary} importFromLibrary={importFromRuleLibrary} checkSummary={importCheck}
          importFile={importScript} parse={importScript}
          uploadAssets={uploadProposalAssets}
          onNext={()=>{if(!project.data.ad)update({});changeStage(1);}}
          removeSource={()=>update({source:undefined,warnings:[],assetSpecs:[]})}/>
      </div>}
      {stage===1&&<Storyboard ad={ad} busy={busy} focusShot={focusShot} setShots={shots=>update({shots,shotsConfirmed:false})} confirm={settleShots}/>}
      {stage===2&&(shot?<div className="ad-stack">
        <div className="ad-row ad-between ad-wrap">
          <h2>分镜提示词</h2>
          <div className="ad-row ad-wrap">
            <button className="ad-button" disabled={!!busy} onClick={runRuleCheck}><ShieldCheck size={14}/>规则前检</button>
            <button className="ad-button" disabled={!!busy} onClick={()=>update({shots:ad.shots.map(s=>fillPrompt(ad,s))})}><RefreshCw size={14}/>批量填入空白提示词</button>
            <button className="ad-button" disabled={!!busy} onClick={()=>{
              const ids=ad.shots.filter(s=>!s.confirmed).map(s=>s.id);
              if(ids.length)void plan(ids);else onNotify('全部镜头已确认，可逐条重写');
            }}>AI 生成未确认提示词</button>
          </div>
        </div>
        <div className="ad-columns ad-prompts-columns">
          <ShotList ad={ad} nodes={nodes} selected={shot.id} select={setSelected} checks={promptCheck?.shots}/>
          <PromptEditor {...data} shot={shot} check={promptCheck?.shots.find(c=>c.shotId===shot.id)} replaceClean={replaceCleanRef}
            askAssistant={openAssistantWith}
            template={()=>editShot(shot.id,fillPrompt(ad,shot))}
            update={fields=>editShot(shot.id,fields)} writeAI={()=>plan([shot.id])}
            confirmAll={()=>update({shots:ad.shots.map(s=>({...s,confirmed:true}))})} next={()=>changeStage(3)}/>
        </div></div>:<div className="ad-panel ad-empty">先建立分镜，再生成图片与视频提示词。</div>)}
      {stage===3&&<MasterStage {...data} models={models} setModel={id=>update({imageModel:id})}
        generateMasters={generateMasters} updateMaster={updateMaster} draftMasters={draftMasters}
        deleteCandidate={(masterId,node)=>{
          if(node.adRole==='master-result'){
            const cur=ensureMasterFrames(current.current).find(m=>m.id===masterId);
            if(cur?.lockedNodeId===node.id)updateMaster(masterId,{lockedNodeId:''});
            onDeleteNode(node.id);
            onNotify('已删除母版候选图');
          }else{
            updateMaster(masterId,{lockedNodeId:''});
            onNotify('已取消锁定母版');
          }
        }}
        reviews={reviews} reviewNode={reviewCandidate} reviewingId={reviewingId} next={()=>changeStage(4)}/>}
      {stage===4&&<ImageStage {...data} models={models} focusShot={focusShot} setModel={id=>update({imageModel:id})}
        selectImage={(id,mediaId)=>editShot(id,{selectedImageId:mediaId})}
        deleteCandidate={(shotId,node)=>{
          if(node.adRole==='image-result'){
            if(ad.shots.some(s=>s.id===shotId&&s.selectedImageId===node.id))editShot(shotId,{selectedImageId:undefined});
            onDeleteNode(node.id);
            onNotify('已删除生成图');
          }else{
            editShot(shotId,{selectedImageId:undefined});
            onNotify('已取消选用该图');
          }
        }}
        generate={ids=>generate('image',ids)} openMasters={()=>changeStage(3)}
        reviews={reviews} reviewNode={reviewCandidate} reviewingId={reviewingId} next={()=>sync(5)}/>}
      {stage===5&&<FilmStage {...data} filmLabel={filmLabel} update={update} render={()=>generate('film')} locate={onLocate} runQc={runVideoQc}
        setRole={(ref,role)=>update({filmRefs:uniqueRefs([...ad.filmRefs,{...ref,role}])})}
        exclude={ref=>update({filmRefs:ad.filmRefs.filter(r=>r.nodeId!==ref.nodeId),
          excludedFilmRefs:[...new Set([...(ad.excludedFilmRefs||[]),ref.nodeId])]})}/>}
    </div>
    {assistantOpen && (
      <AdAssistant
        projectId={project.id}
        ad={ad}
        stage={stage}
        selectedShotId={shot?.id}
        promptCheck={promptCheck}
        pendingPrompt={assistantPrompt}
        onClearPending={()=>setAssistantPrompt(undefined)}
        onFlush={async()=>{await saved();}}
        onApplyPatch={applyAssistPatch}
        onUndoPatch={undoAssistPatch}
        canUndo={assistUndoStack.length>0}
        onOpenChatSettings={onOpenChatSettings}
        onClose={()=>setAssistantOpen(false)}
      />
    )}
    </div>
    {picker&&<AssetPicker config={picker} nodes={nodes} close={()=>setPicker(undefined)} upload={async files=>{
      const allowed=assetAccept(picker.kind).split(',');
      const compatible=files.filter(file=>allowed.some(ext=>file.name.toLowerCase().endsWith(ext)));
      if(!compatible.length)throw new Error('请选择可用的'+assetNames[picker.kind]+'文件');
      const uploaded=(await onUpload(compatible)).filter(n=>assetKind(n)===picker.kind);
      if(!uploaded.length)throw new Error('没有可用的'+assetNames[picker.kind]+'文件，请检查格式');
      picker.accept(uploaded);
    }}/>}
  </section>;
}
