import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  GraduationCap,
  User,
  Copy,
  Check,
  ThumbsUp,
  ThumbsDown,
  RotateCcw,
  CornerDownRight
} from 'lucide-react';
import { Message } from '../../types';
import { SourceCards } from './SourceCards';

interface MessageBubbleProps {
  message: Message;
  onFeedback?: (messageId: string, feedback: number) => void;
  onRetry?: (query: string) => void;
  onFollowUpClick?: (query: string) => void;
  lastUserQuery?: string;
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  onFeedback,
  onRetry,
  onFollowUpClick,
  lastUserQuery
}) => {
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<number>(message.feedback || 0);

  const isUser = message.role === 'user';

  const handleCopy = () => {
    navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleFeedback = (val: number) => {
    const nextVal = feedback === val ? 0 : val;
    setFeedback(nextVal);
    if (onFeedback) {
      onFeedback(message.id, nextVal);
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end mb-5">
        <div className="flex gap-2.5 max-w-[85%] sm:max-w-[75%] items-end">
          <div className="bg-indigo-600 text-white px-4 py-2.5 rounded-2xl rounded-br-sm shadow-sm text-sm leading-relaxed">
            {message.content}
          </div>
          <div className="w-7 h-7 rounded-full bg-slate-200 flex items-center justify-center text-slate-600 shrink-0 mb-0.5">
            <User className="w-4 h-4" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start mb-6 group">
      <div className="flex gap-3 max-w-[95%] sm:max-w-[88%] items-start">
        {/* Assistant Avatar */}
        <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center text-white shrink-0 shadow-sm shadow-indigo-200 mt-1">
          <GraduationCap className="w-4 h-4" />
        </div>

        {/* Bubble & Contents */}
        <div className="flex-1 min-w-0">
          <div className="bg-white border border-slate-200/80 rounded-2xl rounded-tl-sm p-4 sm:p-5 shadow-sm">
            {/* Markdown Output */}
            <div className="markdown-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {message.content}
              </ReactMarkdown>
            </div>

            {/* Collapsible Sources Section */}
            {message.sources && message.sources.length > 0 && (
              <SourceCards sources={message.sources} />
            )}

            {/* Assistant Action Bar */}
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-400">
              <div className="flex items-center gap-1">
                <button
                  onClick={handleCopy}
                  className="flex items-center gap-1 px-2 py-1 hover:text-slate-700 hover:bg-slate-100 rounded transition"
                  title="Copy response"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>

                {onRetry && lastUserQuery && (
                  <button
                    onClick={() => onRetry(lastUserQuery)}
                    className="flex items-center gap-1 px-2 py-1 hover:text-slate-700 hover:bg-slate-100 rounded transition"
                    title="Regenerate answer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  onClick={() => handleFeedback(1)}
                  className={`p-1 rounded transition ${
                    feedback === 1
                      ? 'text-indigo-600 bg-indigo-50 font-bold'
                      : 'hover:text-slate-700 hover:bg-slate-100'
                  }`}
                  title="Helpful response"
                >
                  <ThumbsUp className="w-3.5 h-3.5" />
                </button>

                <button
                  onClick={() => handleFeedback(-1)}
                  className={`p-1 rounded transition ${
                    feedback === -1
                      ? 'text-red-600 bg-red-50 font-bold'
                      : 'hover:text-slate-700 hover:bg-slate-100'
                  }`}
                  title="Not helpful"
                >
                  <ThumbsDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Suggested Follow-up Queries */}
          {message.followUps && message.followUps.length > 0 && onFollowUpClick && (
            <div className="mt-2.5 flex flex-col gap-1.5 pl-1">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                Suggested Follow-ups
              </span>
              <div className="flex flex-wrap gap-1.5">
                {message.followUps.slice(0, 4).map((q, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onFollowUpClick(q)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 hover:border-indigo-300 text-xs font-medium shadow-sm transition text-left"
                  >
                    <CornerDownRight className="w-3 h-3 text-indigo-500 shrink-0" />
                    <span>{q}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
