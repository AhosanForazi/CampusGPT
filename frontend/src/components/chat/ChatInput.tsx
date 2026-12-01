import React, { useState, useRef, useEffect } from 'react';
import { ArrowUp, Loader2, Sparkles } from 'lucide-react';

interface ChatInputProps {
  onSendMessage: (message: string) => void;
  isLoading: boolean;
  disabled?: boolean;
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onSendMessage,
  isLoading,
  disabled = false
}) => {
  const [input, setInput] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea height
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      const scrollHeight = textareaRef.current.scrollHeight;
      textareaRef.current.style.height = `${Math.min(scrollHeight, 140)}px`;
    }
  }, [input]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleSubmit = () => {
    const trimmed = input.trim();
    if (trimmed && !isLoading && !disabled) {
      onSendMessage(trimmed);
      setInput('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto px-4 pb-4">
      <div className="relative bg-white border-2 border-indigo-300/90 hover:border-indigo-400 focus-within:border-indigo-600 focus-within:ring-4 focus-within:ring-indigo-100 rounded-2xl shadow-md shadow-slate-200/70 transition duration-200">
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything about your university..."
          disabled={isLoading || disabled}
          rows={1}
          className="w-full py-3.5 pl-4 pr-14 text-sm text-slate-800 placeholder-slate-400 bg-transparent resize-none focus:outline-none max-h-36 rounded-2xl"
        />

        <div className="absolute right-2.5 bottom-2.5">
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!input.trim() || isLoading || disabled}
            className={`w-8 h-8 rounded-xl flex items-center justify-center transition duration-150 ${
              input.trim() && !isLoading && !disabled
                ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-200'
                : 'bg-slate-100 text-slate-300 cursor-not-allowed'
            }`}
            title="Send question"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            ) : (
              <ArrowUp className="w-4 h-4 stroke-[2.5]" />
            )}
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between px-2 pt-1.5 text-[11px] text-slate-400">
        <span>Press <kbd className="px-1 py-0.5 bg-slate-100 rounded border border-slate-200">Enter</kbd> to send, <kbd className="px-1 py-0.5 bg-slate-100 rounded border border-slate-200">Shift + Enter</kbd> for new line</span>
        <span className="flex items-center gap-1 text-slate-400">
          <Sparkles className="w-3 h-3 text-amber-500" /> Grounded in official documents
        </span>
      </div>
    </div>
  );
};
