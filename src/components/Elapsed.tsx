import {useEffect, useState} from 'react';
import {formatDurationSec} from '../api';

// Local clock keeps ticking even when an engine only reports stage transitions.
export function Elapsed({start,seconds=0}:{start?:number;seconds?:number}){
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    if(!start)return;
    setNow(Date.now());
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[start]);
  const elapsed=start?Math.max(seconds,(now-start)/1000):seconds;
  return <>{formatDurationSec(elapsed)}</>;
}
