import React, { useEffect } from 'react';
import { X, Download } from 'lucide-react';

interface Props {
  url: string;
  kind: 'image' | 'video';
  title: string;
  meta?: string;
  onClose: () => void;
}

export const Lightbox: React.FC<Props> = ({ url, kind, title, meta, onClose }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-black/82 backdrop-blur-sm flex flex-col items-center justify-center p-6" onClick={onClose}>
      <div className="w-full max-w-5xl flex items-center justify-between text-white/90 mb-3" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0">
          <div className="text-sm font-medium truncate">{title}</div>
          {meta && <div className="text-xs text-white/60 truncate mt-0.5">{meta}</div>}
        </div>
        <div className="flex items-center gap-2">
          <a
            href={url}
            download={title}
            className="px-3 py-1.5 rounded-xl bg-white/12 hover:bg-white/20 text-xs flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> 下载
          </a>
          <button onClick={onClose} className="p-2 rounded-xl bg-white/12 hover:bg-white/20">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      <div className="max-w-5xl max-h-[82vh] flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
        {kind === 'video' ? (
          <video src={url} controls autoPlay loop className="max-w-full max-h-[80vh] rounded-2xl shadow-2xl" />
        ) : (
          <img src={url} alt={title} className="max-w-full max-h-[80vh] rounded-2xl shadow-2xl object-contain" />
        )}
      </div>
    </div>
  );
};
