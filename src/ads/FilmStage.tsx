import { AudioLines, Clapperboard, Crosshair, Download, FileVideo, Image, Play, Plus, ShieldCheck, Upload } from 'lucide-react';
import { AssetCard, assetKind, Preview } from './Assets';
import { activeNode, JobState, Thumbnail, type StageData } from './ProductionStages';
import { type AdPlan, type AdReference, prettyTime, shotRanges, uniqueRefs } from './types';
import { timelineIssue } from './Stages';

const videoResolutions:Record<string,[string,string][]>={
  '16:9':[['1920x1080','1080P · 1920×1080'],['1280x720','720P · 1280×720'],['832x480','832×480'],['640x384','640×384 · 快速']],
  '9:16':[['1080x1920','1080P · 1080×1920'],['720x1280','720P · 720×1280'],['480x832','480×832'],['384x640','384×640 · 快速']],
  '1:1':[['1024x1024','1080P · 1024×1024'],['768x768','768×768'],['512x512','512×512 · 快速']]
};
export function FilmStage({ad,nodes,jobs,busy,pick,preview,update,exclude,render,locate,setRole,filmLabel,runQc}:StageData&{
  update:(patch:Partial<AdPlan>)=>void;exclude:(ref:AdReference)=>void;render:()=>void;locate:(ids:string[])=>void;
  setRole:(ref:AdReference,role:string)=>void;
  filmLabel:string;
  runQc?:(nodeId:string)=>void;
}){
  const ranges=shotRanges(ad.shots);
  const sources=uniqueRefs([...ad.refs,...ad.shots.flatMap(s=>s.refs),...ad.filmRefs])
    .filter(r=>r.kind!=='image'&&!ad.excludedFilmRefs?.includes(r.nodeId));
  const globalIds=ad.refs.map(r=>r.nodeId);
  const selected=uniqueRefs(ad.shots.filter(s=>s.selectedImageId).map(s=>({nodeId:s.selectedImageId!,kind:'image' as const,role:s.title})));
  const media=new Map(nodes.map(node=>[node.id,node]));
  const outputs=nodes.filter(n=>n.adId===ad.id&&n.adRole==='film-result').slice().reverse();
  const latest=outputs[0];
  const active=activeNode(latest);
  const audioCount=sources.filter(s=>s.kind==='audio').length;
  const hasUnavailableImage=ad.shots.some(s=>!nodes.some(n=>n.id===s.selectedImageId&&assetKind(n)==='image'));
  const hasUnavailableRef=sources.some(r=>!media.has(r.nodeId));
  let issue=timelineIssue(ad);
  if(!issue&&!ad.shotsConfirmed)issue='请先确认分镜';
  if(!issue&&ad.shots.some(s=>!s.confirmed))issue='请先确认全部镜头的提示词';
  if(!issue&&hasUnavailableImage)issue='请为每个镜头选定一张图片';
  if(!issue&&hasUnavailableRef)issue='有参考素材已移除，请重新选择';
  if(!issue&&selected.length+sources.length>12)issue='单张整片卡最多 12 个引用文件';
  if(!issue&&audioCount&&ad.audioMode==='none')issue='已连接音频，请选择音频用途';
  if(!issue&&ad.audioMode==='forced'&&audioCount!==1)issue='沿用原音需要一条音频';
  const gen=nodes.find(n=>n.adId===ad.id&&n.adRole==='film');
  return <div className="ad-film">
    <div className="ad-film-board">
      <div className="ad-film-in ad-stack">
        <section className="ad-panel ad-stack">
          <div className="ad-row"><Image size={17}/><h2>分镜选定图</h2></div>
          <div className="ad-film-frames">{ad.shots.map((shot,i)=>{
            const node=shot.selectedImageId?media.get(shot.selectedImageId):undefined;
            return <div className="ad-feed" key={shot.id}>
              <Thumbnail node={node}/><div className="ad-flex"><strong>{String(i+1).padStart(2,'0')} · {shot.title}</strong>
                <small>{node?'图'+(selected.findIndex(r=>r.nodeId===node.id)+1):'等待选图'}</small>
              </div>
            </div>;
          })}</div>
        </section>
        {(['video','audio'] as const).map(kind=>{
          const Icon=kind==='video'?FileVideo:AudioLines;
          return <section className="ad-panel ad-stack ad-film-input" key={kind}>
            <div className="ad-row"><Icon size={17}/><h2 className="ad-flex">{kind==='video'?'参考视频':'音频'}</h2>
              <button className="ad-icon" title={kind==='video'?'添加参考视频':'添加音频'} onClick={()=>pick('film',kind)}><Plus size={17}/></button>
            </div>
            {sources.filter(r=>r.kind===kind).map((r,i)=><AssetCard key={r.nodeId} refItem={r} number={i+1} node={media.get(r.nodeId)}
              scope={globalIds.includes(r.nodeId)?'全片共用':'用于整片'} onPreview={preview} onRemove={()=>exclude(r)}
              editable onRole={role=>setRole(r,role)}/>)}
            {!sources.some(r=>r.kind===kind)&&
              <button className="ad-empty-bin" onClick={()=>pick('film',kind)}><Upload size={16}/>{kind==='video'?'上传参考视频':'上传音频'}</button>}
          </section>;
        })}
        {!!ad.excludedFilmRefs?.length&&<button className="ad-button" onClick={()=>update({excludedFilmRefs:[]})}>恢复排除的参考素材</button>}
      </div>
      <div className="ad-merge" aria-hidden="true"><span/><span/><span/></div>
      <section className="ad-panel ad-stack ad-film-result">
        <div className="ad-row ad-between"><h2 className="ad-row"><Clapperboard size={19}/>整片视频生成</h2>
          {gen&&<button className="ad-icon" title="定位画布生成卡" onClick={()=>locate([gen.id,...outputs.slice(0,1).map(n=>n.id)])}><Crosshair size={17}/></button>}
        </div>
        <div className="ad-row ad-wrap">
          <span className="ad-tag">{selected.length} 张分镜图</span>
          <span className="ad-tag">{sources.filter(s=>s.kind==='video').length} 段参考视频</span>
          <span className="ad-tag">{audioCount} 条音频</span>
        </div>
        {latest ? <div className="ad-stack">
          {latest.mediaUrl&&<Preview node={latest} playable/>}
          <JobState node={latest} jobs={jobs}/>
          {latest.videoQc && <div className="ad-doc ad-stack" style={{gap:5,fontSize:12}}>
            <div className="ad-row ad-between">
              <span className={'ad-tag '+(latest.videoQc.ok?'good':'')}>视频 QC：{latest.videoQc.ok?'PASS':'需复核'}</span>
              <small>{latest.videoQc.width}×{latest.videoQc.height} · {latest.videoQc.fps}fps · {latest.videoQc.duration}s · {latest.videoQc.has_audio?'有音轨':'静音'}</small>
            </div>
            {latest.videoQc.errors?.map((err,i)=><p className="ad-alert" key={i} style={{margin:0}}>{err}</p>)}
          </div>}
          <div className="ad-row ad-wrap">
            {latest.mediaUrl&&<a className="ad-button" href={latest.mediaUrl} download={latest.fileName}><Download size={16}/>下载 MP4</a>}
            {latest.mediaUrl&&runQc&&<button type="button" className="ad-button" disabled={!!busy} onClick={()=>runQc(latest.id)}><ShieldCheck size={15}/>运行视频 QC</button>}
          </div>
          {latest.usedPrompt&&<details><summary>查看实际提交的提示词</summary><pre className="ad-source">{latest.usedPrompt}</pre></details>}
        </div>:<div className="ad-film-placeholder"><Play size={27}/><span>成片预览</span></div>}
        {outputs.length>1&&<details><summary>此前生成 · {outputs.length-1} 个版本</summary>
          <div className="ad-stack">{outputs.slice(1).map(n=><div className="ad-row" key={n.id}>
            <button className="ad-button ad-flex" disabled={!n.mediaUrl} onClick={()=>preview(n)}>{n.title}</button>
            {n.mediaUrl&&<a className="ad-icon" title="下载历史成片" href={n.mediaUrl} download={n.fileName}><Download size={16}/></a>}
          </div>)}</div>
        </details>}
      </section>
    </div>
    <section className="ad-panel ad-stack ad-film-settings">
      <h2>整片生成设置</h2>
      <div className="ad-fields">
        <div className="ad-row ad-wrap"><span className="ad-tag">{filmLabel}</span><span className="ad-tag">多素材参考</span></div>
        <div className="ad-two">
          <label>输出尺寸<select className="ad-input" value={ad.filmResolution} onChange={e=>update({filmResolution:e.target.value})}>
            {(videoResolutions[ad.ratio]||videoResolutions['16:9']).map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select></label>
          <label>音频用途<select className="ad-input" value={ad.audioMode} onChange={e=>update({audioMode:e.target.value as AdPlan['audioMode']})}>
            <option value="generate">生成声音／参考所选音频</option><option value="forced">沿用单条原音</option><option value="none">静音</option>
          </select></label>
        </div>
        <details><summary>高级参数</summary>
          <label>采样步数<input className="ad-input" aria-label="整片采样步数" type="number" min={4} max={80} value={ad.renderSteps} onChange={e=>update({renderSteps:Number(e.target.value)})}/></label>
        </details>
      </div>
      <h3>镜头顺序 · {ad.duration} 秒</h3>
      <div className="ad-film-timeline">{ranges.map(({shot,start,end},i)=><div key={shot.id} className="ad-row">
        <span className="ad-tag">{prettyTime(start)}–{prettyTime(end)}</span><span className="ad-ellipsis">{i+1}. {shot.title}</span>
      </div>)}</div>
      <label className="ad-fields">整片导演指令<textarea className="ad-input" rows={4} maxLength={4000}
        placeholder="补充镜头衔接、统一机位、参考素材如何使用…" value={ad.filmDirection}
        onChange={e=>update({filmDirection:e.target.value})}/></label>
      <p className="ad-muted">每个镜头的时间码、视频提示词和参考关系会写入同一条任务。时间码用于指导生成节奏。</p>
      {issue&&<p className="ad-alert">{issue}</p>}
      <button className="ad-button primary ad-render" disabled={!!busy||!!issue||active} onClick={render}>
        <Play size={17}/>{active?'正在生成整片':'生成 '+ad.duration+' 秒视频'}
      </button>
    </section>
  </div>;
}
