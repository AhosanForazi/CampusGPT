import React, { useState } from 'react';
import { Cpu, Search, CheckCircle2, FileText, ArrowRight, Clock, HelpCircle } from 'lucide-react';
import { Message } from '../../types';

interface RagDebugModalProps {
  lastMessage?: Message | null;
}

export const RagDebugModal: React.FC<RagDebugModalProps> = ({ lastMessage }) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'chunks' | 'raw'>('overview');

  const sources = lastMessage?.sources || [];
  const retrieval = lastMessage?.retrieval;
  const debug = lastMessage?.debugInfo;

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <Cpu className="w-6 h-6 text-indigo-600" />
          RAG Pipeline Inspector
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Inspect query embedding, vector similarity search, chunk ranking, and grounding context for the latest conversation message.
        </p>
      </div>

      {!lastMessage ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-400 text-xs">
          <HelpCircle className="w-8 h-8 mx-auto text-slate-300 mb-2" />
          Ask a question in the chat to see real-time vector retrieval analytics and grounding metrics.
        </div>
      ) : (
        <div className="space-y-6">
          {/* Query Summary Card */}
          <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
            <span className="text-xs font-semibold text-indigo-600 uppercase tracking-wider block mb-1">
              Active Question
            </span>
            <p className="text-base font-semibold text-slate-900">
              "{debug?.question || 'Latest question'}"
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-500 block">Retrieved Chunks</span>
                <strong className="text-slate-800 font-mono text-sm">{sources.length}</strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-500 block">Execution Latency</span>
                <strong className="text-indigo-600 font-mono text-sm">{retrieval?.executionTimeMs || 0} ms</strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-500 block">Top Match Score</span>
                <strong className="text-emerald-600 font-mono text-sm">
                  {sources.length > 0 ? `${Math.round(sources[0].relevanceScore * 100)}%` : 'N/A'}
                </strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-500 block">Top Document Page</span>
                <strong className="text-slate-800 font-mono text-sm">
                  {sources.length > 0 ? `Page ${sources[0].page}` : 'N/A'}
                </strong>
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex border-b border-slate-200 gap-4 text-xs font-semibold">
            <button
              onClick={() => setActiveTab('overview')}
              className={`pb-2.5 transition border-b-2 ${
                activeTab === 'overview'
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Retrieval Ranking ({sources.length})
            </button>
            <button
              onClick={() => setActiveTab('chunks')}
              className={`pb-2.5 transition border-b-2 ${
                activeTab === 'chunks'
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Grounding Excerpts
            </button>
            <button
              onClick={() => setActiveTab('raw')}
              className={`pb-2.5 transition border-b-2 ${
                activeTab === 'raw'
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Raw JSON Telemetry
            </button>
          </div>

          {/* Tab 1: Retrieval Ranking */}
          {activeTab === 'overview' && (
            <div className="space-y-3">
              {sources.map((src, idx) => (
                <div key={idx} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm text-xs">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-indigo-50 text-indigo-700 font-bold flex items-center justify-center text-[10px]">
                        #{idx + 1}
                      </span>
                      <strong className="text-slate-800 font-medium">{src.documentName}</strong>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">
                        Page {src.page}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold font-mono">
                        Score: {(src.relevanceScore).toFixed(4)} ({Math.round(src.relevanceScore * 100)}%)
                      </span>
                    </div>
                  </div>
                  <p className="text-slate-600 line-clamp-3 bg-slate-50 p-2.5 rounded-lg border border-slate-100 font-sans">
                    {src.excerpt}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Tab 2: Grounding Excerpts */}
          {activeTab === 'chunks' && (
            <div className="space-y-4">
              {sources.map((src, idx) => (
                <div key={idx} className="bg-white border border-slate-200 rounded-xl p-4 text-xs">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                    <span className="font-semibold text-slate-800">Passage #{idx + 1} — {src.documentName} (Page {src.page})</span>
                    <span className="text-slate-400 text-[10px]">Chunk ID: {src.chunkId}</span>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-slate-700 text-xs leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-200/70">
                    {src.excerpt}
                  </pre>
                </div>
              ))}
            </div>
          )}

          {/* Tab 3: Raw JSON */}
          {activeTab === 'raw' && (
            <div className="bg-slate-900 text-slate-100 p-4 rounded-xl text-xs font-mono overflow-x-auto">
              <pre>{JSON.stringify({ retrieval, sources, debug }, null, 2)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
