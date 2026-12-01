import React, { useState, useEffect, useRef } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { WelcomeScreen } from './components/chat/WelcomeScreen';
import { MessageBubble } from './components/chat/MessageBubble';
import { ChatInput } from './components/chat/ChatInput';
import { Conversation, Message } from './types';
import { chatService } from './services/api';
import { AlertCircle, Loader2 } from 'lucide-react';

export const App: React.FC = () => {
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Conversations State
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

  const fetchConversations = async () => {
    try {
      const list = await chatService.getConversations();
      setConversations(list);
    } catch (e: any) {
      console.warn('Could not fetch conversations:', e.message);
    }
  };

  useEffect(() => {
    fetchConversations();
  }, []);

  const handleSelectConversation = async (id: string) => {
    try {
      setIsLoadingMessages(true);
      setActiveConversationId(id);
      const conv = await chatService.getConversation(id);
      setActiveTitle(conv.title);
      setMessages(conv.messages || []);
    } catch (e: any) {
      setErrorMessage(`Failed to load conversation: ${e.message}`);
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

  const handleDeleteConversation = async (id: string) => {
    try {
      await chatService.deleteConversation(id);
      setConversations(prev => prev.filter(c => c.id !== id));
      if (activeConversationId === id) {
        handleNewChat();
      }
    } catch (e: any) {
      setErrorMessage(`Failed to delete conversation: ${e.message}`);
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
        content: `⚠️ **Unable to complete request:** ${errText}\n\nPlease verify that the backend and Python RAG service are running.`,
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

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#fafafa]">
      {/* Sidebar */}
      <Sidebar
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onDeleteConversation={handleDeleteConversation}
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
        />

        {/* Chat Body */}
        <main className="flex-1 overflow-y-auto">
          {errorMessage && (
            <div className="m-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between">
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

          <div className="flex flex-col h-full">
            {isLoadingMessages ? (
              <div className="flex-1 flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
              </div>
            ) : messages.length === 0 ? (
              <WelcomeScreen onSelectPrompt={handleSendMessage} />
            ) : (
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-4xl mx-auto w-full">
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

            {/* Chat Input Bar */}
            <div className="shrink-0 bg-gradient-to-t from-[#fafafa] via-[#fafafa] to-transparent pt-2">
              <ChatInput
                onSendMessage={handleSendMessage}
                isLoading={isSending}
              />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
};

export default App;
