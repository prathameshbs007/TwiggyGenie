'use client';

import { useEffect, useRef, useState } from 'react';
import {
  LogOut,
  MessageSquarePlus,
  Package,
  Send,
  ShoppingBag,
  Sparkles,
  User as UserIcon,
  UtensilsCrossed,
} from 'lucide-react';
import { api, CartState, ToolTraceEntry, UserProfile } from '@/lib/api';
import AuthScreen from '@/components/AuthScreen';
import ToolTrace from '@/components/ToolTrace';
import CartSidebar from '@/components/CartSidebar';
import OrderTracker from '@/components/OrderTracker';
import ProfilePanel from '@/components/ProfilePanel';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTrace?: ToolTraceEntry[];
}

const SUGGESTIONS = [
  'Order something spicy under ₹300 that arrives in 30 minutes',
  'Find Jain food near me',
  'A dessert under ₹150',
  'Show me top rated North Indian restaurants',
];

export default function HomePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [activeTab, setActiveTab] = useState<'chat' | 'orders' | 'profile'>('chat');
  const [conversations, setConversations] = useState<Array<{ id: string; title: string }>>([]);
  const [activeConvId, setActiveConvId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [liveTrace, setLiveTrace] = useState<ToolTraceEntry[]>([]);
  const [cart, setCart] = useState<CartState | null>(null);
  const [cartLoading, setCartLoading] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const bootstrap = async () => {
    const token = localStorage.getItem('twiggy_token');
    if (!token) {
      setInitializing(false);
      return;
    }
    try {
      const [profRes, cartRes, convRes] = await Promise.all([
        api.getProfile(),
        api.getCart(),
        api.listConversations(),
      ]);
      setUser(profRes.user);
      setCart(cartRes);
      setConversations(convRes.conversations);
    } catch {
      localStorage.removeItem('twiggy_token');
    } finally {
      setInitializing(false);
    }
  };

  useEffect(() => {
    bootstrap();
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveTrace]);

  const handleAuthSuccess = async (_token: string, loggedInUser: UserProfile) => {
    setUser(loggedInUser);
    const [cartRes, convRes] = await Promise.all([api.getCart(), api.listConversations()]);
    setCart(cartRes);
    setConversations(convRes.conversations);
  };

  const handleLogout = () => {
    localStorage.removeItem('twiggy_token');
    setUser(null);
    setMessages([]);
    setCart(null);
    setConversations([]);
  };

  const loadConversation = async (id: string) => {
    setActiveTab('chat');
    setActiveConvId(id);
    const res = await api.getConversation(id);
    setMessages(
      res.conversation.messages.map((m) => ({
        id: m.id,
        role: m.role as 'user' | 'assistant',
        content: m.content,
        toolTrace: m.toolCalls || [],
      }))
    );
  };

  const startNewChat = () => {
    setActiveTab('chat');
    setActiveConvId(undefined);
    setMessages([]);
    setLiveTrace([]);
  };

  const sendPrompt = async (text: string) => {
    if (!text.trim() || sending) return;
    const userMsg: ChatMessage = {
      id: `local-${Date.now()}`,
      role: 'user',
      content: text.trim(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);
    setLiveTrace([]);

    try {
      const result = await api.sendMessageStream(
        { conversationId: activeConvId, message: text.trim() },
        (entry) => setLiveTrace((prev) => [...prev, entry])
      );
      setActiveConvId(result.conversationId);
      setCart(result.cart);
      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: result.reply,
          toolTrace: result.toolTrace,
        },
      ]);
      const convRes = await api.listConversations();
      setConversations(convRes.conversations);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `Sorry, something went wrong: ${err instanceof Error ? err.message : 'Unknown error'}`,
        },
      ]);
    } finally {
      setLiveTrace([]);
      setSending(false);
    }
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    setCartLoading(true);
    try {
      const updated = await api.updateCartItem(dishId, qty);
      setCart(updated);
    } finally {
      setCartLoading(false);
    }
  };

  const handleClearCart = async () => {
    setCartLoading(true);
    try {
      const updated = await api.clearCart();
      setCart(updated);
    } finally {
      setCartLoading(false);
    }
  };

  const handlePreviewAndConfirm = async () => {
    setActiveTab('chat');
    setMobileCartOpen(false);
    await sendPrompt('Please preview my order so I can confirm');
  };

  if (initializing) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF9F6] text-stone-500 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthSuccess={handleAuthSuccess} />;
  }

  return (
    <div className="h-screen flex flex-col md:flex-row bg-[#FAF9F6] overflow-hidden">
      {/* Left Sidebar */}
      <aside className="w-full md:w-64 bg-white border-b md:border-b-0 md:border-r border-stone-200 flex flex-col shrink-0">
        <div className="p-4 flex items-center justify-between border-b border-stone-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-500 text-white flex items-center justify-center">
              <UtensilsCrossed className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-stone-900 text-sm leading-none">Twiggy Genie</div>
              <div className="text-[11px] text-stone-400 mt-0.5">{user.city} • {user.diet}</div>
            </div>
          </div>
          <button
            onClick={() => setMobileCartOpen(!mobileCartOpen)}
            className="md:hidden relative p-2 rounded-xl bg-orange-50 text-orange-600"
          >
            <ShoppingBag className="w-5 h-5" />
            {cart && cart.items.length > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-orange-600 text-white text-[10px] flex items-center justify-center">
                {cart.items.length}
              </span>
            )}
          </button>
        </div>

        <div className="p-3 space-y-1">
          <button
            onClick={startNewChat}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold transition"
          >
            <MessageSquarePlus className="w-4 h-4" />
            New Conversation
          </button>
          <div className="grid grid-cols-2 md:grid-cols-1 gap-1 pt-2">
            <button
              onClick={() => setActiveTab('orders')}
              className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                activeTab === 'orders'
                  ? 'bg-orange-50 text-orange-700'
                  : 'text-stone-600 hover:bg-stone-100'
              }`}
            >
              <Package className="w-4 h-4" />
              Order Tracking
            </button>
            <button
              onClick={() => setActiveTab('profile')}
              className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                activeTab === 'profile'
                  ? 'bg-orange-50 text-orange-700'
                  : 'text-stone-600 hover:bg-stone-100'
              }`}
            >
              <UserIcon className="w-4 h-4" />
              Profile &amp; Diet
            </button>
          </div>
        </div>

        <div className="hidden md:flex flex-1 flex-col overflow-y-auto px-3 py-2 border-t border-stone-100">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-400 mb-2 px-1">
            Recent Chats
          </div>
          <div className="space-y-1">
            {conversations.map((c) => (
              <button
                key={c.id}
                onClick={() => loadConversation(c.id)}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs truncate transition ${
                  activeTab === 'chat' && activeConvId === c.id
                    ? 'bg-stone-100 font-semibold text-stone-900'
                    : 'text-stone-600 hover:bg-stone-50'
                }`}
              >
                {c.title}
              </button>
            ))}
          </div>
        </div>

        <div className="hidden md:flex p-3 border-t border-stone-100 items-center justify-between">
          <div className="text-xs truncate">
            <div className="font-semibold text-stone-800 truncate">{user.name}</div>
            <div className="text-[11px] text-stone-400">Budget ₹{user.defaultBudget}</div>
          </div>
          <button
            onClick={handleLogout}
            title="Sign out"
            className="p-2 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Center Panel */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {activeTab === 'orders' ? (
          <div className="flex-1 overflow-y-auto">
            <OrderTracker />
          </div>
        ) : activeTab === 'profile' ? (
          <div className="flex-1 overflow-y-auto">
            <ProfilePanel user={user} onUpdated={setUser} />
          </div>
        ) : (
          <>
            {/* Chat Messages */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {messages.length === 0 && (
                <div className="max-w-xl mx-auto mt-10 text-center space-y-5">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center">
                    <Sparkles className="w-7 h-7" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-bold text-stone-900">
                      Hi {user.name.split(' ')[0]}, what are you craving?
                    </h2>
                    <p className="text-sm text-stone-500 mt-1">
                      Active guardrails: <strong>{user.diet}</strong> diet •{' '}
                      {user.allergens.length > 0
                        ? `No ${user.allergens.join(', ')}`
                        : 'No allergens'}{' '}
                      • {user.city}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                    {SUGGESTIONS.map((s) => (
                      <button
                        key={s}
                        onClick={() => sendPrompt(s)}
                        className="p-3.5 rounded-2xl bg-white border border-stone-200 hover:border-orange-300 hover:bg-orange-50/40 text-xs font-medium text-stone-700 transition"
                      >
                        &ldquo;{s}&rdquo;
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`max-w-3xl mx-auto flex ${
                    m.role === 'user' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-orange-500 text-white rounded-br-sm'
                        : 'bg-white border border-stone-200 text-stone-800 rounded-bl-sm shadow-xs'
                    }`}
                  >
                    {m.role === 'assistant' && m.toolTrace && m.toolTrace.length > 0 && (
                      <ToolTrace traces={m.toolTrace} />
                    )}
                    <div className="whitespace-pre-wrap">{m.content}</div>
                  </div>
                </div>
              ))}

              {sending && (
                <div className="max-w-3xl mx-auto flex justify-start">
                  <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-white border border-stone-200 text-sm text-stone-600">
                    {liveTrace.length > 0 && <ToolTrace traces={liveTrace} />}
                    <div className="animate-pulse text-xs text-orange-600 font-medium">
                      Genie is thinking and checking live menus...
                    </div>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Chat Input */}
            <div className="p-4 bg-white border-t border-stone-200">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendPrompt(input);
                }}
                className="max-w-3xl mx-auto flex gap-2"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask Genie: 'Order spicy veg food under ₹300 in 30 mins'..."
                  className="flex-1 px-4 py-3 rounded-xl border border-stone-200 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="px-4 py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-semibold text-sm flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              </form>
            </div>
          </>
        )}
      </main>

      {/* Right Sidebar: Live Cart */}
      <aside
        className={`${
          mobileCartOpen ? 'fixed inset-0 z-50 bg-white' : 'hidden'
        } lg:block lg:static lg:w-80 bg-white border-l border-stone-200 shrink-0`}
      >
        {mobileCartOpen && (
          <div className="p-3 border-b border-stone-200 flex justify-end lg:hidden">
            <button
              onClick={() => setMobileCartOpen(false)}
              className="text-xs font-semibold text-stone-600 px-3 py-1 rounded-lg bg-stone-100"
            >
              Close Cart
            </button>
          </div>
        )}
        <CartSidebar
          cart={cart}
          onUpdateQty={handleUpdateQty}
          onClear={handleClearCart}
          onConfirmOrder={handlePreviewAndConfirm}
          loading={cartLoading}
        />
      </aside>
    </div>
  );
}

