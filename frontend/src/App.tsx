import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { WelcomeScreen } from './components/chat/WelcomeScreen';
import { MessageBubble } from './components/chat/MessageBubble';
import { ChatInput } from './components/chat/ChatInput';
import { LandingPage } from './components/auth/LandingPage';
import { LoginPage } from './components/auth/LoginPage';
import { SignUpPage } from './components/auth/SignUpPage';
import { ForgotPasswordPage } from './components/auth/ForgotPasswordPage';
import { ResetPasswordPage } from './components/auth/ResetPasswordPage';
import { ProfilePage } from './components/auth/ProfilePage';
import { Conversation, Message } from './types';
import { chatService } from './services/api';
import { useAuth } from './context/AuthContext';
import { AlertCircle, Loader2 } from 'lucide-react';

export const App: React.FC = () => {
  const { isLoading: authLoading, session, user, profile, route, navigate, signOut } = useAuth();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState('New Chat');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isSending]);

  const clearLocalChatState = useCallback(() => {
    setConversations([]);
    setActiveConversationId(null);
    setActiveTitle('New Chat');
    setMessages([]);
    setErrorMessage(null);
  }, []);

  const fetchConversations = useCallback(async () => {
    if (!session?.access_token) {
      setConversations([]);
      return;
    }
    try {
      const list = await chatService.getConversations();
      setConversations(list);
    } catch (e: any) {
      if (e?.response?.status !== 401) {
        console.warn('Could not fetch conversations:', e.message);
      }
    }
  }, [session?.access_token]);

  // Reset and reload private conversation state whenever verified user changes
  useEffect(() => {
    clearLocalChatState();
    if (session?.access_token && user?.id) {
      fetchConversations();
    }
  }, [user?.id, session?.access_token, clearLocalChatState, fetchConversations]);

  // Protect authenticated routes cleanly
  useEffect(() => {
    if (authLoading) return;
    if (!session && (route === 'app' || route === 'profile')) {
      navigate('login');
    }
  }, [authLoading, session, route, navigate]);

  if (authLoading) {
    return (
      <div className="min-h-[100dvh] bg-[#fafafa] flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-7 h-7 animate-spin text-indigo-600" />
        <p className="text-xs font-medium">Restoring your secure CampusGPT session...</p>
      </div>
    );
  }

  // Unauthenticated / Recovery Routes
  if (!session || !user) {
    if (route === 'login') return <LoginPage />;
    if (route === 'signup') return <SignUpPage />;
    if (route === 'forgot-password') return <ForgotPasswordPage />;
    if (route === 'reset-password') return <ResetPasswordPage />;
    return <LandingPage />;
  }

  // Authenticated special routes
  if (route === 'reset-password') {
    return <ResetPasswordPage />;
  }

  if (route === 'profile') {
    return <ProfilePage onChatsCleared={clearLocalChatState} />;
  }

  const handleSelectConversation = async (id: string) => {
    try {
      setErrorMessage(null);
      setIsLoadingMessages(true);
      setActiveConversationId(id);
      const conv = await chatService.getConversation(id);
      setActiveTitle(conv.title);
      setMessages(conv.messages || []);
    } catch (e: any) {
      setErrorMessage(`Failed to load conversation: ${e?.response?.data?.error || e.message}`);
    } finally {
      setIsLoadingMessages(false);
    }
  };

  const handleNewChat = () => {
    setActiveConversationId(null);
    setActiveTitle('New Chat');
    setMessages([]);
    setErrorMessage(null);
  };

  const handleRenameConversation = async (id: string, title: string) => {
    try {
      const updated = await chatService.renameConversation(id, title);
      setConversations(prev => prev.map(c => (c.id === id ? { ...c, title: updated.title } : c)));
      if (activeConversationId === id) {
        setActiveTitle(updated.title);
      }
    } catch (e: any) {
      setErrorMessage(`Failed to rename conversation: ${e?.response?.data?.error || e.message}`);
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await chatService.deleteConversation(id);
      setConversations(prev => prev.filter(c => c.id !== id));
      if (activeConversationId === id) {
        handleNewChat();
      }
    } catch (e: any) {
      setErrorMessage(`Failed to delete conversation: ${e?.response?.data?.error || e.message}`);
    }
  };

  const handleSendMessage = async (question: string) => {
    setErrorMessage(null);
    const userMsgId = `temp-${Date.now()}`;
    const userMsg: Message = {
      id: userMsgId,
      role: 'user',
      content: question,
      createdAt: new Date().toISOString()
    };

    setMessages(prev => [...prev, userMsg]);
    setIsSending(true);

    try {
      const res = await chatService.sendMessage({
        question,
        conversationId: activeConversationId,
        topK: 6,
        similarityThreshold: 0.25
      });

      const assistantMsg: Message = {
        id: res.messageId || `asst-${Date.now()}`,
        role: 'assistant',
        content: res.answer,
        sources: res.sources,
        followUps: res.followUps || [],
        retrieval: res.retrieval,
        debugInfo: res.debugInfo,
        createdAt: new Date().toISOString()
      };

      setMessages(prev => [...prev, assistantMsg]);

      if (!activeConversationId && res.conversationId) {
        setActiveConversationId(res.conversationId);
        setActiveTitle(question.length > 40 ? `${question.substring(0, 37)}...` : question);
      }
      fetchConversations();
    } catch (err: any) {
      const errText = err.response?.data?.error || err.message || 'Error communicating with server.';
      setErrorMessage(errText);
      const errorMsg: Message = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        content: `⚠️ **Unable to complete request:** ${errText}`,
        createdAt: new Date().toISOString()
      };
      setMessages(prev => [...prev, errorMsg]);
    } finally {
      setIsSending(false);
    }
  };

  const handleFeedback = async (messageId: string, feedback: number) => {
    try {
      await chatService.submitFeedback(messageId, feedback);
    } catch (e) {
      console.warn('Feedback update error:', e);
    }
  };

  const lastUserQuery = [...messages].reverse().find(m => m.role === 'user')?.content;
  const userDisplayName = profile?.fullName || user.user_metadata?.full_name || 'NSTU Member';
  const userEmail = profile?.email || user.email || '';

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[#fafafa]">
      {/* Sidebar */}
      <Sidebar
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        userDisplayName={userDisplayName}
        userEmail={userEmail}
        onOpenProfile={() => navigate('profile')}
        onSignOut={async () => {
          clearLocalChatState();
          await signOut();
        }}
        isOpen={sidebarOpen}
        onToggle={() => setSidebarOpen(!sidebarOpen)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Header */}
        <Header
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          activeTitle={activeTitle}
          onOpenProfile={() => navigate('profile')}
        />

        {/* Chat Body */}
        <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {errorMessage && (
            <div className="shrink-0 mx-4 mt-3 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{errorMessage}</span>
              </div>
              <button
                onClick={() => setErrorMessage(null)}
                className="text-red-500 hover:text-red-800 font-bold ml-2"
              >
                ×
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto min-h-0">
            {isLoadingMessages ? (
              <div className="h-full flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
              </div>
            ) : messages.length === 0 ? (
              <WelcomeScreen onSelectPrompt={handleSendMessage} />
            ) : (
              <div className="p-4 sm:p-6 max-w-4xl mx-auto w-full">
                {messages.map((msg) => (
                  <MessageBubble
                    key={msg.id}
                    message={msg}
                    onFeedback={handleFeedback}
                    onRetry={handleSendMessage}
                    onFollowUpClick={handleSendMessage}
                    lastUserQuery={lastUserQuery}
                  />
                ))}

                {isSending && (
                  <div className="flex justify-start mb-6">
                    <div className="flex gap-3 max-w-[85%] items-center">
                      <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center text-white shrink-0 shadow-sm shadow-indigo-200">
                        <Loader2 className="w-4 h-4 animate-spin" />
                      </div>
                      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm text-xs text-slate-500 flex items-center gap-2">
                        <span className="inline-block w-2 h-2 rounded-full bg-indigo-600 animate-ping" />
                        <span>Searching NSTU knowledge base & formulating grounded response...</span>
                      </div>
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Chat Input Bar */}
          <div className="shrink-0 bg-[#fafafa] border-t border-slate-200/60 pt-3">
            <ChatInput
              onSendMessage={handleSendMessage}
              isLoading={isSending}
            />
          </div>
        </main>
      </div>
    </div>
  );
};

export default App;
