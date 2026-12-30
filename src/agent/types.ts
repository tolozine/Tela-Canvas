import type { CanvasNode, CanvasConnection, CanvasGroup, VideoMode, AudioMode, ProjectDoc, ModelOption, JobRecord } from '../types';

export type Mode = 'auto' | 'chat' | 'plan' | 'image' | 'video';
export type Effort = 'default' | 'low' | 'medium' | 'high';
export type Protocol = 'chat' | 'responses' | 'gemini' | 'anthropic';
export type Kind = 'text' | 'image' | 'video';
export interface ModelSpec { id:string; name:string; vision:boolean }
export interface Planner extends ModelSpec {
  key:string; group:string; local:boolean; type:Protocol | 'lms'; bytes?:number;
}
export interface Profile {
  id:string; type:Protocol; name:string; baseUrl:string; sourceId?:string;
  apiKey?:string; hasKey?:boolean; clearKey?:boolean; models:ModelSpec[];
}
export interface Prefs {
  model:string; effort:Effort; imageModel:string; videoModel:string;
  autoRun:boolean; instructions:string; vision:boolean; canvasContext:boolean;
}
export interface Config {
  prefs:Prefs; models:Planner[]; profiles:Profile[];
  sources:Pick<Profile,'id'|'type'|'name'|'baseUrl'>[];
}
export interface Step {
  key:string; kind:Kind; title:string; prompt:string; inputs:string[];
  ratio:string; resolution:string; seconds:number; videoMode:VideoMode;
  audioMode:AudioMode; model:string;
}
export interface Ref {
  id:string; key:string; kind:Kind|'audio'; label:string; title:string;
  width?:number; height?:number;
}
export interface RunningStep {
  key:string; kind:Kind; title:string; genId:string; outputId:string; model:string;
  status:'ready'|'waiting'|'running'|'completed'|'failed'|'skipped'|'cancelled';
  elapsedSeconds?:number; jobId?:string; error?:string;
}
export interface Run {
  id:string; status:'placed'|'running'|'stopping'|'assembling'|'cancelled'|'completed'|'failed';
  sequence?:{startedAt?:number;outputId?:string;duration?:number;error?:string};
  steps:RunningStep[]; createdAt:number; startedAt?:number; finishedAt?:number;
}
export interface Message {
  id:string; createdAt:number; role:'user'|'assistant'; text:string; mode:Mode; refs:Ref[];
  modelName?:string; model?:string; previewCount?:number; pending?:boolean;
  error?:string; autoError?:string; editedAt?:number; steps?:Step[]; run?:Run;
}
export interface Thread { id:string; projectId:string; title:string; updatedAt:number; messages:Message[] }
export interface ThreadSummary { id:string; title:string; updatedAt:number; count:number; busy:boolean }
export interface ThreadResponse { thread:Thread|null; threads:ThreadSummary[] }
export interface Patch { nodes:CanvasNode[]; connections:CanvasConnection[]; groups:CanvasGroup[]; agentRevision:number; updateOnly?:boolean }
export interface AgentProps {
  project:ProjectDoc; models:ModelOption[]; jobs:JobRecord[]; selectedIds:string[];
  open:boolean; width:number; event?:{projectId:string;threadId:string;updatedAt:number};
  ask?:{projectId:string;ids:string[];text:string};
  onClose:()=>void; onResize:(w:number)=>void; onFlush:()=>Promise<void>;
  onPatch:(projectId:string,p:Patch)=>void; onLocate:(ids:string[])=>void;
  onText:(text:string)=>void; onMedia:(files:File[])=>Promise<CanvasNode[]>;
  onPreview:(n:CanvasNode)=>void; onSettings:()=>void; onNotify:(message:string)=>void;
}
