import type { Config, Thread, ThreadResponse, Profile, ModelSpec, Patch } from './types';

async function call(url:string,body?:unknown) {
  const res = await fetch('/api/agent/'+url, body===undefined ? {cache:'no-store'} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  if(!res.ok) {
    const err=await res.json().catch(()=>({}));
    throw new Error(err.error||'助手接口连接失败，请检查本地服务');
  }
  return res;
}
async function json<T>(url:string,body?:unknown) {
  const r=await call(url,body);
  if (!r.headers.get('content-type')?.includes('json')) throw new Error('当前服务版本未启用画布助手，请重启 Tela Canvas');
  return await r.json() as T;
}
type Update = {type:'start'|'done';thread:Thread;patch?:Patch|null} | {type:'phase'|'text';text:string} | {type:'ping'};
export const agentApi = {
  config:(refresh=false)=>json<Config>('config'+(refresh?'?refresh=1':'')),
  save:(cfg:Partial<Pick<Config,'profiles'>> & {prefs?:Partial<Config['prefs']>})=>json<Config>('config',cfg),
  discover:(p:Profile)=>json<{models:ModelSpec[]}>('discover',p),
  threads:(projectId:string,id?:string)=>json<ThreadResponse>('threads?project='+encodeURIComponent(projectId)+(id?'&id='+encodeURIComponent(id):'')),
  edit:(projectId:string,threadId:string,action:'delete'|'rename',title?:string)=>json<ThreadResponse>('threads',{projectId,threadId,action,title}),
  execute:(payload:unknown)=>json<{thread:Thread;patch:Patch|null}>('execute',payload),
  draft:(payload:unknown)=>json<{thread:Thread}>('draft',payload),
  assemble:(projectId:string,threadId:string,messageId:string)=>json<{thread:Thread}>('assemble',{projectId,threadId,messageId}),
  stop:(projectId:string,threadId:string,runId:string)=>json<{thread:Thread}>('stop',{projectId,threadId,runId}),
  copy:(projectId:string,threadId:string,messageId:string)=>json<{thread:Thread}>('copy',{projectId,threadId,messageId}),
  cancel:(projectId:string,threadId:string)=>json<{ok:true}>('cancel',{projectId,threadId}),
  async send(payload:unknown, update:(e:Update)=>void) {
    const response=await call('turn',payload);
    if(!response.body) throw new Error('未收到助手响应');
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest='';
    for(;;) {
      const {value,done}=await reader.read();
      const lines=(rest+(value||'')).split('\n');
      rest=lines.pop()||'';
      for (const line of lines) {
        if(!line.trim()) continue;
        const e=JSON.parse(line) as Update;
        update(e);
        if (e.type==='done') return e.thread;
      }
      if(done) break;
    }
    throw new Error('对话连接中断，重新打开会话可查看进度');
  }
};
export const errorText = (e:unknown)=>e instanceof Error?e.message:String(e);
