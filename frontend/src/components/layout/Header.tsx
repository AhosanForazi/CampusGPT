import React from 'react';
import { PanelLeft, BookOpen, User as UserIcon } from 'lucide-react';

interface HeaderProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  activeTitle?: string;
  onOpenProfile?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  sidebarOpen,
  onToggleSidebar,
  activeTitle = 'New Chat',
  onOpenProfile
}) => {
  return (
    <header className="h-14 border-b border-slate-200/70 bg-white/80 backdrop-blur-sm px-4 flex items-center justify-between shrink-0 z-10">
      <div className="flex items-center gap-3 min-w-0">
        {!sidebarOpen && (
          <button
            onClick={onToggleSidebar}
            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition shrink-0"
            title="Open sidebar"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        )}
        <h1 className="font-medium text-slate-800 text-sm truncate max-w-md">
          {activeTitle}
        </h1>
      </div>

      <div className="flex items-center gap-2 text-xs shrink-0">
        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200 text-slate-600">
          <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
          <span className="font-medium">NSTU Knowledge Base</span>
        </div>
        {onOpenProfile && (
          <button
            type="button"
            onClick={onOpenProfile}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-indigo-700 hover:bg-slate-50 transition"
            title="Profile & Account"
          >
            <UserIcon className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  );
};
