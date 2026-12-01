import React, { useState, useMemo } from 'react';
import {
  Files,
  Trash2,
  RotateCw,
  CheckCircle2,
  Clock,
  AlertCircle,
  Search,
  BookOpen,
  Globe,
  ExternalLink,
  Layers,
  Link2,
  Loader2,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { DocumentItem } from '../../types';
import { FileUploadDropzone } from './FileUploadDropzone';

interface DocumentLibraryProps {
  documents: DocumentItem[];
  onUpload: (file: File) => Promise<void>;
  onIngestUrl: (url: string, category?: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onReprocess: (id: string) => Promise<void>;
  isUploading: boolean;
  onRefresh: () => void;
}

const PAGE_SIZE = 20;

export const DocumentLibrary: React.FC<DocumentLibraryProps> = ({
  documents,
  onUpload,
  onIngestUrl,
  onDelete,
  onReprocess,
  isUploading,
  onRefresh
}) => {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [page, setPage] = useState(1);
  const [reprocessingId, setReprocessingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [urlInput, setUrlInput] = useState('');
  const [isIngestingUrl, setIsIngestingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  const categories = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of documents) {
      const cat = d.category || (d.sourceType === 'webpage' ? 'Web Page' : 'PDF Document');
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return ['All', ...Object.keys(counts).sort((a, b) => counts[b] - counts[a])];
  }, [documents]);

  const filtered = useMemo(() => {
    return documents.filter((d) => {
      const matchesSearch =
        d.name.toLowerCase().includes(search.toLowerCase()) ||
        (d.sourceUrl || '').toLowerCase().includes(search.toLowerCase());
      const cat = d.category || (d.sourceType === 'webpage' ? 'Web Page' : 'PDF Document');
      const matchesCategory = selectedCategory === 'All' || cat === selectedCategory;
      return matchesSearch && matchesCategory;
    });
  }, [documents, search, selectedCategory]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedDocs = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleSearchChange = (val: string) => {
    setSearch(val);
    setPage(1);
  };

  const handleCategoryChange = (cat: string) => {
    setSelectedCategory(cat);
    setPage(1);
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlError(null);
    const trimmed = urlInput.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      setUrlError('Please enter a valid URL starting with https:// or http://');
      return;
    }
    try {
      setIsIngestingUrl(true);
      await onIngestUrl(trimmed);
      setUrlInput('');
      onRefresh();
    } catch (err: any) {
      setUrlError(err.response?.data?.error || err.message || 'Failed to ingest URL.');
    } finally {
      setIsIngestingUrl(false);
    }
  };

  const handleReprocess = async (id: string) => {
    try {
      setReprocessingId(id);
      await onReprocess(id);
      onRefresh();
    } finally {
      setReprocessingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
      onRefresh();
    } catch (e) {
      console.error(e);
    }
  };

  const formatSize = (bytes: number) => {
    if (!bytes) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const getStatusBadge = (doc: DocumentItem) => {
    switch (doc.status) {
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3" /> Indexed
          </span>
        );
      case 'processing':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200 animate-pulse">
            <Clock className="w-3 h-3" /> Processing
          </span>
        );
      case 'failed':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-50 text-red-700 border border-red-200" title={doc.errorMessage}>
            <AlertCircle className="w-3 h-3" /> Failed
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Files className="w-6 h-6 text-indigo-600" />
            NSTU Knowledge Library
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Official NSTU web pages, policies, notices, convocation guides, Research Cell circulars, and uploaded PDFs indexed in ChromaDB.
          </p>
        </div>

        <button
          onClick={onRefresh}
          className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 rounded-lg border border-slate-200 shadow-sm transition self-start sm:self-auto"
        >
          <RotateCw className="w-3.5 h-3.5 text-slate-500" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Upload PDF & Add URL Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        <div className="lg:col-span-2">
          <FileUploadDropzone onFileUpload={onUpload} isUploading={isUploading} />
        </div>

        <form
          onSubmit={handleUrlSubmit}
          className="bg-white border border-slate-200/80 rounded-2xl p-5 flex flex-col justify-between shadow-sm"
        >
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 mb-1">
              <Link2 className="w-4 h-4 text-indigo-600" />
              <span>Index NSTU Web Page or PDF URL</span>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Fetch and embed a new notice, policy page, or circular directly by URL.
            </p>
            <input
              type="url"
              placeholder="https://nstu.edu.bd/services/ViewNoticeDetails/..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              disabled={isIngestingUrl}
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-indigo-400 focus:outline-none"
            />
            {urlError && (
              <p className="mt-1.5 text-[11px] text-red-600">{urlError}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={!urlInput.trim() || isIngestingUrl}
            className="mt-3 w-full py-2 px-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-medium rounded-lg transition flex items-center justify-center gap-1.5"
          >
            {isIngestingUrl ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Fetching & Indexing...</span>
              </>
            ) : (
              <span>Ingest URL</span>
            )}
          </button>
        </form>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5 mb-4">
        {categories.map((cat) => {
          const active = selectedCategory === cat;
          return (
            <button
              key={cat}
              onClick={() => handleCategoryChange(cat)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition border ${
                active
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300 hover:text-indigo-700'
              }`}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* Search & Stats Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="Search by document title or URL..."
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-white text-xs text-slate-800 placeholder-slate-400 rounded-lg border border-slate-200 focus:border-indigo-400 focus:outline-none transition shadow-sm"
          />
        </div>

        <div className="text-xs text-slate-500 flex items-center gap-3">
          <span>Showing: <strong className="text-slate-800">{filtered.length}</strong> of {documents.length} sources</span>
          <span>•</span>
          <span>Total Chunks: <strong className="text-slate-800">{documents.reduce((acc, d) => acc + (d.chunksCount || 0), 0)}</strong></span>
        </div>
      </div>

      {/* Documents Table */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden">
        {pagedDocs.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-xs">
            {search || selectedCategory !== 'All'
              ? 'No indexed sources matched your filter.'
              : 'No documents indexed yet.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Source Document / Page</th>
                  <th className="py-3 px-3 font-semibold">Category</th>
                  <th className="py-3 px-3 font-semibold">Status</th>
                  <th className="py-3 px-3 font-semibold">Pages</th>
                  <th className="py-3 px-3 font-semibold">Chunks</th>
                  <th className="py-3 px-3 font-semibold">Size</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedDocs.map((doc) => {
                  const isReprocessing = reprocessingId === doc.id;
                  const isConfirming = confirmDeleteId === doc.id;
                  const isWeb = doc.sourceType === 'webpage';

                  return (
                    <tr key={doc.id} className="hover:bg-slate-50/60 transition">
                      <td className="py-3 px-4 font-medium text-slate-800 max-w-md">
                        <div className="flex items-start gap-2.5">
                          {isWeb ? (
                            <Globe className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                          ) : (
                            <BookOpen className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-slate-800" title={doc.name}>
                              {doc.name}
                            </p>
                            {doc.sourceUrl && (
                              <a
                                href={doc.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:underline truncate max-w-sm mt-0.5"
                              >
                                <span className="truncate">{doc.sourceUrl}</span>
                                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                              </a>
                            )}
                            {doc.errorMessage && (
                              <p className="text-[11px] text-slate-500 truncate mt-0.5" title={doc.errorMessage}>
                                {doc.errorMessage}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium">
                          {doc.category || (isWeb ? 'Web Page' : 'PDF')}
                        </span>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {getStatusBadge(doc)}
                      </td>

                      <td className="py-3 px-3 text-slate-600 font-mono">
                        {doc.pageCount || '1'}
                      </td>

                      <td className="py-3 px-3 text-slate-600 font-mono">
                        <span className="inline-flex items-center gap-1 font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">
                          <Layers className="w-3 h-3" />
                          {doc.chunksCount || 0}
                        </span>
                      </td>

                      <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                        {formatSize(doc.fileSize)}
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => handleDelete(doc.id)}
                              className="px-2 py-1 bg-red-600 hover:bg-red-700 text-white rounded font-medium text-[11px] shadow-sm"
                            >
                              Confirm
                            </button>
                            <button
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              onClick={() => handleReprocess(doc.id)}
                              disabled={isReprocessing}
                              className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition"
                              title="Reprocess source"
                            >
                              <RotateCw className={`w-3.5 h-3.5 ${isReprocessing ? 'animate-spin text-indigo-600' : ''}`} />
                            </button>

                            <button
                              onClick={() => setConfirmDeleteId(doc.id)}
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition"
                              title="Remove from vector database"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page <strong>{safePage}</strong> of <strong>{totalPages}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage === 1}
                className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage === totalPages}
                className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
