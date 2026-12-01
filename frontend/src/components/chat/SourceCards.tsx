import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, FileText, Globe, ExternalLink, CheckCircle2 } from 'lucide-react';
import { SourceItem } from '../../types';

interface SourceCardsProps {
  sources: SourceItem[];
}

export const SourceCards: React.FC<SourceCardsProps> = ({ sources }) => {
  const [isGroupOpen, setIsGroupOpen] = useState(false);
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);

  if (!sources || sources.length === 0) return null;

  return (
    <div className="mt-3 pt-3 border-t border-slate-100">
      <button
        type="button"
        onClick={() => setIsGroupOpen((prev) => !prev)}
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-indigo-50/70 border border-slate-200/80 hover:border-indigo-200 text-xs font-semibold text-slate-600 hover:text-indigo-700 transition"
      >
        <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
        <span>Grounded Sources ({sources.length})</span>
        {isGroupOpen ? (
          <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
        )}
      </button>

      {isGroupOpen && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2.5">
          {sources.map((src, idx) => {
            const isExpanded = expandedIndex === idx;
            const pct = Math.round(src.relevanceScore * 100);
            const isWeb = src.sourceType === 'webpage';

            return (
              <div
                key={src.chunkId || idx}
                className={`rounded-lg border text-xs transition duration-150 ${
                  isExpanded
                    ? 'bg-slate-50/90 border-indigo-300 shadow-sm'
                    : 'bg-white hover:bg-slate-50/80 border-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedIndex(isExpanded ? null : idx)}
                  className="w-full p-2.5 flex items-center justify-between text-left"
                >
                  <div className="flex items-center gap-2 min-w-0 pr-2">
                    {isWeb ? (
                      <Globe className="w-4 h-4 text-indigo-500 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 truncate text-xs" title={src.documentName}>
                        {src.documentName}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                        <span className="font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-200/50">
                          {isWeb ? (src.category || 'Web Page') : `Page ${src.page}`}
                        </span>
                        <span>• Match: {pct}%</span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 text-slate-400 hover:text-slate-600">
                    {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-3 pb-3 pt-1 border-t border-slate-200/60 text-slate-700 text-[12px] leading-relaxed">
                    <div className="bg-white p-2.5 rounded border border-slate-200/80 max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-slate-600">
                      {src.excerpt}
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400 gap-2">
                      {src.sourceUrl ? (
                        <a
                          href={src.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 font-medium truncate"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">Open Official Source</span>
                        </a>
                      ) : (
                        <span className="truncate">Chunk: {src.chunkId}</span>
                      )}
                      <span className="flex items-center gap-1 text-emerald-600 font-medium shrink-0">
                        <CheckCircle2 className="w-3 h-3" /> Grounded
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
