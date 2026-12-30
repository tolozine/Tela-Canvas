import { useId } from 'react';

export function AssistantMark({size=32}:{size?:number}) {
  const id=useId().replaceAll(':','');
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 48 48" fill="none" className="ta-mark">
    <defs>
      <linearGradient id={id+'a'} x1=".22" y1=".03" x2=".65" y2=".87">
        <stop stopColor="#ffdf9b"/><stop offset=".52" stopColor="#ff9e59"/><stop offset="1" stopColor="#fa7142"/>
      </linearGradient>
      <linearGradient id={id+'b'} x1=".28" y1="0" x2=".99" y2=".77">
        <stop stopColor="#662c18"/><stop offset="1" stopColor="#321f19"/>
      </linearGradient>
    </defs>
    <path fill={`url(#${id}a)`} d="M24 3C11 3 3 10.8 3 23.4 3 35.5 11.6 43 24 43c3.1 0 6-.4 8.7-1.4l7 2a1.6 1.6 0 0 0 2-2.1l-2-6.1A19.4 19.4 0 0 0 45 22.8C45 10.7 37.3 3 24 3Z"/>
    <path d="M10.5 12.8c4.8-6.2 15.2-7.2 20.8-5.5" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" opacity=".48"/>
    <path fill={`url(#${id}b)`} d="M9 23c0-6.2 4.4-10.1 10.7-10.1h8.6C34.6 12.9 39 16.8 39 23c0 6.8-4.4 10.5-15 10.5S9 29.8 9 23Z"/>
    <rect x="16" y="18" width="4.6" height="9.2" rx="2.3" fill="#fff8e8"/>
    <rect x="27.5" y="18" width="4.6" height="9.2" rx="2.3" fill="#fff8e8"/>
    <path d="m39.6 1.4 1.7 5.3 5.2 1.9-5.2 1.8-1.7 5.3-1.8-5.3-5.1-1.8 5.1-1.9z" fill="#fff7dd" stroke="#ffad68" strokeWidth="1.2" strokeLinejoin="round"/>
  </svg>;
}
