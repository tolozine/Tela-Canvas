import type { CanvasNode } from '../types';
import type { AdAssistResponse, AdGraphPatch, AdShot, ImageReviewReport, ImportedScript, RuleLibraryInfo, RulePromptCheckReport } from './types';
async function request<T>(part:string,init?:RequestInit):Promise<T> {
  const res=await fetch('/api/ads/'+part,init);
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw new Error(data?.error||'广告工作台服务未就绪，请重启 Tela Canvas');
  return data as T;
}
async function rulesReq<T>(part:string,body?:unknown):Promise<T> {
  const res=await fetch('/api/rules/'+part,body===undefined?{cache:'no-store'}:{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
  });
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw new Error(data?.error||'规则引擎请求失败');
  return data as T;
}
function post<T>(part:string,body:unknown) {
  return request<T>(part,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
}
export const adApi={
  import:(file:File)=>request<ImportedScript>('import',{
    method:'POST',headers:{'x-file-name':encodeURIComponent(file.name)},body:file
  }),
  parse:(text:string)=>post<ImportedScript>('parse',{text}),
  draft:(body:unknown)=>post<{shots?:AdShot[];prompts?:Pick<AdShot,'id'|'imagePrompt'|'videoPrompt'>[];masters?:{id:string;prompt:string}[]}>('draft',body),
  assist:(body:unknown)=>post<AdAssistResponse>('assist',body),
  render:(body:unknown)=>post<{patch:AdGraphPatch;jobIds:string[]}>('render',body),
  graph:(projectId:string)=>request<{patch:AdGraphPatch}>('graph?project='+encodeURIComponent(projectId),{cache:'no-store'})
};
export const rulesApi={
  library:()=>rulesReq<RuleLibraryInfo>('library'),
  importScript:(projectId:string,fileName:string)=>rulesReq<ImportedScript>('import',{projectId,fileName}),
  checkPrompts:(projectId:string)=>rulesReq<RulePromptCheckReport>('check-prompts',{projectId}),
  replaceClean:(projectId:string,nodeId:string,cleanRelPath:string)=>rulesReq<{node:CanvasNode}>('replace-clean',{projectId,nodeId,cleanRelPath}),
  reviewImage:(projectId:string,nodeId:string,shotId?:string)=>rulesReq<ImageReviewReport>('review-image',{projectId,nodeId,shotId}),
  videoQc:(projectId:string,nodeId:string)=>rulesReq<{qc:CanvasNode['videoQc']}>('video-qc',{projectId,nodeId})
};
