import React from 'react';
import { GraduationCap, ArrowLeft } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}

export const AuthShell: React.FC<AuthShellProps> = ({ title, subtitle, children }) => {
  const { navigate } = useAuth();

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-[#f8fafc] via-white to-indigo-50/40 flex flex-col justify-center py-8 px-4">
      <div className="w-full max-w-md mx-auto">
        <button
          type="button"
          onClick={() => navigate('landing')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-indigo-700 mb-6 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to CampusGPT Home</span>
        </button>

        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-lg shadow-slate-200/50 p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-sm shadow-indigo-200">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">{title}</h1>
              <p className="text-xs text-slate-500">{subtitle}</p>
            </div>
          </div>

          {children}
        </div>
      </div>
    </div>
  );
};
