import React from 'react';
import {
  GraduationCap,
  Award,
  Building2,
  FlaskConical,
  ScrollText,
  Sparkles,
  ArrowUpRight
} from 'lucide-react';

interface WelcomeScreenProps {
  onSelectPrompt: (prompt: string) => void;
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({ onSelectPrompt }) => {
  const suggestedQuestions = [
    {
      title: "NSTU 3rd Convocation",
      description: "Important dates, graduate eligibility, fee structure, and payment deadlines",
      prompt: "What are the important dates, eligibility, and registration fees for the NSTU 3rd Convocation?",
      icon: Award,
      color: "text-indigo-600 bg-indigo-50"
    },
    {
      title: "Faculties & Academic Programs",
      description: "Explore NSTU's 7 faculties, 31 departments, institutes, and offered degrees",
      prompt: "What faculties, institutes, and departments are there at NSTU?",
      icon: Building2,
      color: "text-blue-600 bg-blue-50"
    },
    {
      title: "NSTU Research Cell",
      description: "Research project grant guidelines, circulars, instructions, and FAQs",
      prompt: "What is the NSTU Research Cell and how do faculty apply for research project grants?",
      icon: FlaskConical,
      color: "text-emerald-600 bg-emerald-50"
    },
    {
      title: "University Policies & Notices",
      description: "Leave policy, anti-plagiarism, academic freedom, and recent official notices",
      prompt: "What official university policies and recent admission notices are published by NSTU?",
      icon: ScrollText,
      color: "text-amber-600 bg-amber-50"
    }
  ];

  return (
    <div className="min-h-full max-w-2xl mx-auto px-4 py-6 sm:py-10 flex flex-col text-center">
      <div className="my-auto flex flex-col items-center w-full">
      {/* Icon Logo */}
      <div className="relative mb-6">
        <div className="w-16 h-16 rounded-2xl bg-indigo-600 flex items-center justify-center text-white shadow-lg shadow-indigo-200">
          <GraduationCap className="w-9 h-9" />
        </div>
        <div className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-amber-400 border-2 border-white flex items-center justify-center text-slate-900 shadow-sm">
          <Sparkles className="w-3.5 h-3.5 text-slate-950" />
        </div>
      </div>

      {/* Product Name & Subtitle */}
      <div className="space-y-1.5 mb-8">
        <div className="flex items-center justify-center gap-2">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">CampusGPT</h2>
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
            NSTU Assistant
          </span>
        </div>
        <p className="text-sm font-medium text-slate-500">
          Noakhali Science and Technology University Knowledge Assistant
        </p>
      </div>

      {/* Main Pitch */}
      <h3 className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mb-3">
        Your university knowledge, one conversation away.
      </h3>
      <p className="text-sm sm:text-base text-slate-600 max-w-lg mb-10 leading-relaxed">
        Ask about NSTU academic programs, departments, official policies, notices, 3rd Convocation, Research Cell, and campus services — in English or বাংলা.
      </p>

      {/* Suggested Question Cards */}
      <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
        {suggestedQuestions.map((q, idx) => {
          const Icon = q.icon;
          return (
            <button
              key={idx}
              onClick={() => onSelectPrompt(q.prompt)}
              className="group p-4 bg-white hover:bg-slate-50/80 rounded-xl border border-slate-200/80 hover:border-indigo-300 shadow-sm hover:shadow transition text-left flex flex-col justify-between"
            >
              <div className="flex items-start justify-between mb-2">
                <div className={`p-2 rounded-lg ${q.color}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-600 transition transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-800 group-hover:text-indigo-700 transition">
                  {q.title}
                </h4>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                  {q.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>
      </div>
    </div>
  );
};
