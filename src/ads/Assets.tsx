import { useState } from 'react';
import { AudioLines, FileVideo, Image, Plus, Search, Upload, X } from 'lucide-react';
import type { CanvasNode } from '../types';
import type { AdReference } from './types';

export type AssetKind = AdReference['kind'];
export const assetKinds:AssetKind[]=['image','video','audio'];
export const assetNames={image:'图片',video:'视频',audio:'声音'};
const glyphs={image:Image,video:FileVideo,audio:AudioLines};
const prefix={image:'图',video:'视频',audio:'音频'};
const extensions={image:'.png,.jpg,.jpeg,.webp,.bmp',video:'.mp4,.mov,.mkv,.webm,.avi',audio:'.wav,.mp3,.m4a,.flac,.ogg,.aac'};
export const assetAccept=(kind?:AssetKind)=>kind?extensions[kind]:Object.values(extensions).join(',');
export function assetKind(node:CanvasNode):AssetKind|undefined {
  if(!node.filePath||!node.mediaUrl)return;
  return node.mediaKind==='image'||node.mediaKind==='video'||node.mediaKind==='audio'?node.mediaKind:undefined;
}
export function reference(node:CanvasNode):AdReference|undefined {
  const kind=assetKind(node);
  if(kind)return {nodeId:node.id,kind,role:''};
}
export function Preview({node,playable=false,onPreview}:{node:CanvasNode;playable?:boolean;onPreview?:()=>void}) {
  const kind=assetKind(node);
  if(kind==='audio'){
    return <div className="ad-sound">
      <AudioLines size={19}/>
      {playable?<audio controls preload="none" src={node.mediaUrl}/>:<span>{node.mediaDuration?.toFixed(1)||'–'} 秒</span>}
    </div>;
  }
  if(kind==='video'&&playable)return <video className="ad-media" controls playsInline preload="metadata" src={node.mediaUrl}/>;
  return <button type="button" className="ad-preview" onClick={onPreview} disabled={!onPreview} aria-label={node.title||'素材预览'}>
    {kind==='video'?<><video className="ad-media" muted playsInline preload="metadata" src={node.mediaUrl+'#t=0.1'}/><FileVideo size={17} className="ad-playmark"/></>:
      kind==='image'?<img className="ad-media" src={node.mediaUrl} alt={node.title||node.fileName||'参考图'} loading="lazy"/>:<Image size={24}/>}
  </button>;
}

export function AssetCard({node,refItem,number,scope,editable,onRole,onRemove,onPreview}:{
  node?:CanvasNode;refItem:AdReference;number:number;scope?:string;editable?:boolean;
  onRole?:(text:string)=>void;onRemove?:()=>void;onPreview?:(node:CanvasNode)=>void
}){
  const kind=refItem.kind;
  const title=node?.title || node?.fileName || '素材已移除';
  return <div className="ad-asset">
    {node?<Preview node={node} playable={kind!=='image'} onPreview={()=>onPreview?.(node)}/>:<div className="ad-no-media">素材已移除</div>}
    <div className="ad-row ad-asset-caption">
      <span className="ad-tag">{prefix[kind]}{number}</span>
      <strong className="ad-ellipsis ad-flex" title={title}>{title}</strong>
      {onRemove&&<button className="ad-icon" type="button" aria-label={scope==='全片共用'?'从整片排除':'移除参考'} onClick={onRemove}><X size={13}/></button>}
    </div>
    {onRole&&editable?<input placeholder={kind==='image'?'用途，如场景基准':kind==='video'?'用途，如参考运镜':'用途，如环境声'}
      aria-label={'编辑'+prefix[kind]+number+'的用途'} className="ad-input ad-role" maxLength={120} value={refItem.role} onChange={e=>onRole(e.target.value)}/>:
      refItem.role&&<small className="ad-ellipsis" title={refItem.role}>{refItem.role}</small>}
    {scope&&<small className="ad-scope">{scope}</small>}
  </div>;
}

export function ReferenceShelf({refs,nodes,add,edit,remove,scope,onPreview,only=assetKinds,globalIds=[],hideGlobalRemove=false}:{
  refs:AdReference[]; nodes:CanvasNode[]; add:(kind:AssetKind)=>void;
  edit?:(id:string,role:string)=>void;remove?:(id:string)=>void;
  scope?:string;only?:AssetKind[];globalIds?:string[];onPreview?:(node:CanvasNode)=>void;hideGlobalRemove?:boolean
}){
  const media=new Map(nodes.map(node=>[node.id,node]));
  return <div className="ad-reference-grid" style={{gridTemplateColumns:only.length===1?'1fr':undefined}}>
    {only.map(kind=>{
      const Icon=glyphs[kind];
      const list=refs.filter(ref=>ref.kind===kind);
      return <section className="ad-reference-bin" key={kind} aria-label={assetNames[kind]+'参考'}>
        <div className="ad-row ad-reference-head">
          <Icon size={16}/><strong className="ad-flex">{assetNames[kind]}</strong>
          <button className="ad-icon" type="button" title={'添加'+assetNames[kind]} aria-label={'添加'+assetNames[kind]} onClick={()=>add(kind)}><Plus size={16}/></button>
        </div>
        {list.length?<div className="ad-asset-grid">{list.map((ref,i)=>{
          const global=globalIds.includes(ref.nodeId);
          return <AssetCard key={ref.nodeId} node={media.get(ref.nodeId)} refItem={ref} number={i+1}
            scope={global?'全片共用':scope} editable={!!edit&&!global}
            onRole={edit?text=>edit(ref.nodeId,text):undefined}
            onRemove={remove&&(!global||!hideGlobalRemove)?()=>remove(ref.nodeId):undefined} onPreview={onPreview}/>;
        })}</div>:<button type="button" className="ad-empty-bin" onClick={()=>add(kind)}>
          <Plus size={16}/> 添加{assetNames[kind]}
        </button>}
      </section>;
    })}
  </div>;
}

export interface PickerConfig {
  title:string;
  kind:AssetKind;
  multiple?:boolean;
  accept:(nodes:CanvasNode[])=>void;
}
export function AssetPicker({config,nodes,upload,close}:{
  config:PickerConfig;nodes:CanvasNode[];upload:(files:File[])=>Promise<void>;close:()=>void
}){
  const [checked,setChecked]=useState<string[]>([]);
  const [query,setQuery]=useState('');
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const list=nodes.filter(n=>assetKind(n)===config.kind&&[n.title,n.fileName].join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  const importFiles=async(files:File[])=>{
    if(!files.length||loading)return;
    setLoading(true);setError('');
    try{await upload(config.multiple?files:files.slice(0,1));}
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setLoading(false);}
  };
  return <div className="ad-overlay" onClick={e=>{if(e.target===e.currentTarget&&!loading)close();}}>
    <div className="ad-dialog" role="dialog" aria-modal="true" aria-label={config.title}>
      <header className="ad-row"><h2 className="ad-flex">{config.title}</h2><button className="ad-icon" title="关闭素材选择" disabled={loading} onClick={close}><X size={19}/></button></header>
      <label className="ad-dropzone" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void importFiles([...e.dataTransfer.files]);}}>
        <Upload size={18}/><span>{loading?'上传中…':'拖放或上传 '+assetNames[config.kind]}</span>
        <input aria-label={'上传'+assetNames[config.kind]} type="file" accept={assetAccept(config.kind)} multiple={config.multiple} disabled={loading}
          onChange={e=>{void importFiles(Array.from(e.target.files||[]));e.currentTarget.value='';}}/>
      </label>
      <label className="ad-search"><Search size={15}/><input autoFocus placeholder="搜索画布素材" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <div className="ad-picker-list">
        {list.map(n=><button type="button" className="ad-choice" title={n.title||n.fileName} key={n.id} aria-pressed={checked.includes(n.id)}
          onClick={()=>setChecked(prev=>prev.includes(n.id)?prev.filter(id=>id!==n.id):config.multiple?[...prev,n.id]:[n.id])}>
          {n.mediaKind==='image'?<img src={n.mediaUrl} loading="lazy" alt=""/>:n.mediaKind==='video'?<FileVideo size={21}/>:<AudioLines size={21}/>}
          <span className="ad-ellipsis">{n.title||n.fileName}</span>
        </button>)}
        {!list.length&&<p className="ad-muted">画布上还没有匹配的{assetNames[config.kind]}</p>}
      </div>
      {error&&<p className="ad-alert" role="alert">{error}</p>}
      <footer className="ad-row ad-end">
        <button className="ad-button" onClick={close} disabled={loading}>取消</button>
        <button className="ad-button primary" disabled={!checked.length||loading} onClick={()=>config.accept(checked.flatMap(id=>list.filter(n=>n.id===id)))}>使用所选素材</button>
      </footer>
    </div>
  </div>;
}
