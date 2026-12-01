import React, { useState, useEffect } from 'react';
import { 
  Settings as SettingsIcon, 
  Sparkles, 
  Database, 
  Sliders, 
  Trash2, 
  CheckCircle2, 
  AlertCircle, 
  RotateCw,
  Info
} from 'lucide-react';
import { SystemHealth } from '../../types';
import { systemService } from '../../services/api';

interface SettingsModalProps {
  topK: number;
  onTopKChange: (val: number) => void;
  similarityThreshold: number;
  onThresholdChange: (val: number) => void;
  onClearChats: () => Promise<void>;
  onRefreshDocs: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  topK,
  onTopKChange,
  similarityThreshold,
  onThresholdChange,
  onClearChats,
  onRefreshDocs
}) => {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [testingHealth, setTestingHealth] = useState(false);
  const [confirmClearChats, setConfirmClearChats] = useState(false);
  const [confirmClearVector, setConfirmClearVector] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const checkHealth = async () => {
    try {
      setTestingHealth(true);
      const res = await systemService.getHealth();
      setHealth(res);
    } catch (e: any) {
      console.error(e);
    } finally {
      setTestingHealth(false);
    }
  };

  useEffect(() => {
    checkHealth();
  }, []);

  const handleClearVector = async () => {
    try {
      await systemService.clearVectorDatabase();
      setActionMessage('Vector database successfully cleared.');
      setConfirmClearVector(false);
      onRefreshDocs();
      checkHealth();
    } catch (e: any) {
      setActionMessage(`Failed to clear vector database: ${e.message}`);
    }
  };

  const handleClearChatHistory = async () => {
    try {
      await onClearChats();
      setActionMessage('All chat history cleared.');
      setConfirmClearChats(false);
    } catch (e: any) {
      setActionMessage(`Failed to clear chats: ${e.message}`);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <SettingsIcon className="w-6 h-6 text-indigo-600" />
          Settings & RAG Configuration
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Inspect your AI model connectivity, vector database status, and tune retrieval hyperparameters.
        </p>
      </div>

      {actionMessage && (
        <div className="mb-6 p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-800 flex items-center justify-between">
          <span>{actionMessage}</span>
          <button onClick={() => setActionMessage(null)} className="text-indigo-500 hover:text-indigo-800 font-bold ml-2">×</button>
        </div>
      )}

      <div className="space-y-6">
        {/* Section 1: AI Model Configuration */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-500" />
              Google Gemini Model Integration
            </h3>
            <button
              onClick={checkHealth}
              disabled={testingHealth}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 rounded-md transition"
            >
              <RotateCw className={`w-3 h-3 ${testingHealth ? 'animate-spin' : ''}`} />
              <span>Test API</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block mb-1">Configured Model</span>
              <strong className="text-slate-800 font-mono text-sm">
                {health?.aiModel?.modelName || 'gemini-2.5-flash'}
              </strong>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block mb-1">API Key Status</span>
              {health?.aiModel?.configured ? (
                <div className="flex items-center gap-1.5 text-emerald-700 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Configured & Active</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-amber-700 font-medium">
                  <AlertCircle className="w-4 h-4 text-amber-600" />
                  <span>Missing in .env (Add GEMINI_API_KEY)</span>
                </div>
              )}
            </div>
          </div>

          {!health?.aiModel?.configured && (
            <div className="mt-3 p-3 bg-amber-50/70 border border-amber-200/70 rounded-xl text-xs text-amber-900 leading-relaxed">
              <strong>Tip:</strong> Add your Google AI Studio API key to <code>.env</code> as <code>GEMINI_API_KEY=AIzaSy...</code> and restart the backend. Retrieval and document search work fully offline without an API key!
            </div>
          )}
        </div>

        {/* Section 2: Retrieval Hyperparameters */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-4">
            <Sliders className="w-4 h-4 text-indigo-600" />
            RAG Retrieval Hyperparameters
          </h3>

          <div className="space-y-5 text-xs">
            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="font-medium text-slate-700">
                  Top-K Retrieved Chunks: <strong className="text-indigo-600 font-mono text-sm">{topK}</strong>
                </label>
                <span className="text-slate-400">Default: 6 (Range: 1–10)</span>
              </div>
              <input
                type="range"
                min="1"
                max="10"
                value={topK}
                onChange={(e) => onTopKChange(parseInt(e.target.value, 10))}
                className="w-full accent-indigo-600 cursor-pointer"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Controls how many document passages are retrieved and injected into the LLM context.
              </p>
            </div>

            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="font-medium text-slate-700">
                  Cosine Similarity Threshold: <strong className="text-indigo-600 font-mono text-sm">{similarityThreshold.toFixed(2)}</strong>
                </label>
                <span className="text-slate-400">Default: 0.25 (Range: 0.10–0.80)</span>
              </div>
              <input
                type="range"
                min="0.10"
                max="0.80"
                step="0.05"
                value={similarityThreshold}
                onChange={(e) => onThresholdChange(parseFloat(e.target.value))}
                className="w-full accent-indigo-600 cursor-pointer"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Filters out chunks whose cosine similarity falls below this score to eliminate irrelevant context.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-500 block">Chunk Size</span>
                <strong className="text-slate-800 font-mono">~500 tokens (~2,000 chars)</strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-500 block">Chunk Overlap</span>
                <strong className="text-slate-800 font-mono">~100 tokens (~400 chars)</strong>
              </div>
            </div>
          </div>
        </div>

        {/* Section 3: Vector Database Status */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-4">
            <Database className="w-4 h-4 text-emerald-600" />
            Vector Storage & Embeddings
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs mb-4">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 block mb-1">Embedding Engine</span>
              <strong className="text-slate-800 font-mono text-[11px] truncate block" title={health?.ragService?.embeddingModel}>
                {health?.ragService?.embeddingModel?.split('/').pop() || 'paraphrase-multilingual-MiniLM-L12-v2'}
              </strong>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 block mb-1">ChromaDB Status</span>
              <span className="font-semibold text-emerald-600">
                {health?.ragService?.chromaStatus || 'Connected'}
              </span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 block mb-1">Total Indexed Chunks</span>
              <strong className="text-slate-800 font-mono text-sm">
                {health?.ragService?.totalChunks ?? 0}
              </strong>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-3">
            {confirmClearVector ? (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleClearVector}
                  className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold shadow-sm"
                >
                  Yes, Clear All Embeddings
                </button>
                <button
                  onClick={() => setConfirmClearVector(false)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmClearVector(true)}
                className="px-3 py-1.5 border border-red-200 text-red-600 hover:bg-red-50 rounded-lg text-xs font-medium transition"
              >
                Clear ChromaDB Vector Store
              </button>
            )}

            {confirmClearChats ? (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleClearChatHistory}
                  className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold shadow-sm"
                >
                  Yes, Delete All Chats
                </button>
                <button
                  onClick={() => setConfirmClearChats(false)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmClearChats(true)}
                className="px-3 py-1.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-xs font-medium transition"
              >
                Clear All Chat History
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
