import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Loader2,
  LogOut,
  ShieldCheck,
  Trash2,
  User as UserIcon
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { systemService } from '../../services/api';

interface ProfilePageProps {
  onChatsCleared: () => void;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({ onChatsCleared }) => {
  const { user, profile, updateProfile, deleteAccount, signOut, navigate } = useAuth();

  const [fullName, setFullName] = useState(profile?.fullName || user?.user_metadata?.full_name || '');
  const [department, setDepartment] = useState(profile?.department || '');
  const [studentId, setStudentId] = useState(profile?.studentId || '');

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [clearingChats, setClearingChats] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    if (profile) {
      setFullName(profile.fullName || '');
      setDepartment(profile.department || '');
      setStudentId(profile.studentId || '');
    }
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaveMessage(null);
    setSaving(true);
    try {
      await updateProfile({ fullName, department, studentId });
      setSaveMessage('Profile updated successfully.');
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearMyChats = async () => {
    setError(null);
    setSaveMessage(null);
    setClearingChats(true);
    try {
      await systemService.clearAllChats();
      onChatsCleared();
      setSaveMessage('All of your conversations have been cleared.');
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'Unable to clear conversations.');
    } finally {
      setClearingChats(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (deleteConfirm.trim() !== 'DELETE MY ACCOUNT') {
      setError('Type DELETE MY ACCOUNT exactly to confirm permanent account deletion.');
      return;
    }

    setDeletingAccount(true);
    try {
      await deleteAccount('DELETE MY ACCOUNT');
      onChatsCleared();
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'Failed to delete account.');
      setDeletingAccount(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#fafafa] py-6 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate('app')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-indigo-700 bg-white px-3 py-2 rounded-xl border border-slate-200 shadow-sm transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Chat</span>
          </button>

          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-red-700 bg-white px-3 py-2 rounded-xl border border-slate-200 shadow-sm transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        {/* Profile Card */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
              <UserIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-bold text-slate-900">Your Profile</h1>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="truncate">{user?.email}</span>
                {user?.email_confirmed_at && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium border border-emerald-200/70">
                    <ShieldCheck className="w-3 h-3" /> Verified
                  </span>
                )}
              </div>
            </div>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {saveMessage && (
            <div className="mb-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{saveMessage}</span>
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="profile-name">
                Full Name
              </label>
              <input
                id="profile-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                maxLength={100}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 focus:bg-white border border-slate-200 focus:border-indigo-500 rounded-xl outline-none transition"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="profile-dept">
                  Department / Institute
                </label>
                <input
                  id="profile-dept"
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g., CSTE, ICE, IIT"
                  maxLength={120}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 focus:bg-white border border-slate-200 focus:border-indigo-500 rounded-xl outline-none transition"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="profile-sid">
                  Student / Roll ID (Optional)
                </label>
                <input
                  id="profile-sid"
                  type="text"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  placeholder="e.g., ASH2101001M"
                  maxLength={40}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 focus:bg-white border border-slate-200 focus:border-indigo-500 rounded-xl outline-none transition"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={handleClearMyChats}
                disabled={clearingChats}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-red-700 bg-slate-100 hover:bg-red-50 rounded-xl transition"
              >
                {clearingChats ? 'Clearing...' : 'Clear All My Chats'}
              </button>

              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold rounded-xl shadow-sm transition flex items-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save Profile</span>
              </button>
            </div>
          </form>
        </div>

        {/* Danger Zone: Account Deletion */}
        <div className="bg-white rounded-2xl border border-red-200/90 shadow-sm p-6">
          <div className="flex items-center gap-2 text-red-700 mb-2">
            <Trash2 className="w-4 h-4" />
            <h2 className="text-sm font-bold">Delete Account</h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed mb-4">
            Permanently delete your CampusGPT account, profile, and every private conversation and message. This action cannot be undone.
          </p>

          <form onSubmit={handleDeleteAccount} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="delete-confirm">
                Type <code>DELETE MY ACCOUNT</code> to confirm
              </label>
              <input
                id="delete-confirm"
                type="text"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                placeholder="DELETE MY ACCOUNT"
                className="w-full px-3.5 py-2 text-sm bg-red-50/40 border border-red-200 focus:border-red-500 rounded-xl outline-none transition"
              />
            </div>

            <button
              type="submit"
              disabled={deletingAccount || deleteConfirm.trim() !== 'DELETE MY ACCOUNT'}
              className="px-4 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-xs font-semibold rounded-xl transition flex items-center gap-2"
            >
              {deletingAccount && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Permanently Delete Account</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
