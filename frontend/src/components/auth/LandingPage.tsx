import React from 'react';
import { GraduationCap, ShieldCheck, BookOpenCheck, Lock, ArrowRight, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export const LandingPage: React.FC = () => {
  const { navigate } = useAuth();

  return (
    <div className="min-h-[100dvh] bg-gradient-to-b from-[#f8fafc] via-white to-[#f1f5f9] text-slate-900 flex flex-col">
      {/* Top Navbar */}
      <header className="border-b border-slate-200/70 bg-white/80 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-sm shadow-indigo-200">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-slate-900 tracking-tight">CampusGPT</span>
                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                  NSTU
                </span>
              </div>
              <p className="text-[11px] text-slate-500 hidden sm:block">Noakhali Science and Technology University</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => navigate('login')}
              className="px-3.5 py-2 text-sm font-medium text-slate-700 hover:text-indigo-700 hover:bg-slate-100 rounded-xl transition"
            >
              Sign In
            </button>
            <button
              onClick={() => navigate('signup')}
              className="px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm shadow-indigo-200 transition flex items-center gap-1.5"
            >
              <span>Create Account</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1 flex flex-col justify-center max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16 w-full">
        <div className="text-center max-w-2xl mx-auto">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200/80 text-indigo-700 text-xs font-semibold mb-6">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>Official NSTU Grounded Knowledge Assistant</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-tight mb-4">
            Verified University Answers, Private Conversations.
          </h1>
          <p className="text-base sm:text-lg text-slate-600 leading-relaxed mb-8">
            Ask about NSTU academic programs, official policies, notices, 3rd Convocation details, and Research Cell circulars in English or বাংলা — backed by real citations and strict user-isolated chat history.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              onClick={() => navigate('signup')}
              className="w-full sm:w-auto px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl shadow-md shadow-indigo-200/80 transition flex items-center justify-center gap-2"
            >
              <span>Get Started Free</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => navigate('login')}
              className="w-full sm:w-auto px-6 py-3 bg-white hover:bg-slate-50 text-slate-700 font-semibold rounded-xl border border-slate-200 shadow-sm transition"
            >
              Sign In to Your Chats
            </button>
          </div>
        </div>

        {/* Feature Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-14">
          <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
              <BookOpenCheck className="w-5 h-5" />
            </div>
            <h2 className="font-semibold text-slate-900 text-sm mb-1.5">Grounded NSTU Sources</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Retrieves directly from indexed official NSTU web pages, PDFs, convocation notices, and Research Cell guidelines.
            </p>
          </div>

          <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3">
              <Lock className="w-5 h-5" />
            </div>
            <h2 className="font-semibold text-slate-900 text-sm mb-1.5">Private User Isolation</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Every conversation belongs exclusively to your verified account and is protected by backend authorization and PostgreSQL Row Level Security.
            </p>
          </div>

          <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center mb-3">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h2 className="font-semibold text-slate-900 text-sm mb-1.5">Full Account Control</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Manage your academic profile, rename or delete conversations anytime, or permanently delete your account and chat history.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
};
