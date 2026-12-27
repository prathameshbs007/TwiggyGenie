const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  address: string;
  city: string;
  diet: string;
  allergens: string[];
  defaultBudget: number;
}

export interface CartItem {
  dishId: string;
  name: string;
  price: number;
  quantity: number;
  vegType: string;
  isJain: boolean;
  allergens: string[];
  prepTime: number;
  spiceLevel: number;
}

export interface CartState {
  cartId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  items: CartItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number | null;
  userBudget: number;
  budgetExceeded: boolean;
  budgetDifference: number;
  requiresHighValueConfirmation: boolean;
}

export interface ToolTraceEntry {
  step: number;
  tool: string;
  summary: string;
  status: 'success' | 'error' | 'blocked';
  durationMs: number;
  error?: string;
}

export interface OrderRecord {
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  items: CartItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  deliveryAddress: string;
  etaMinutes: number;
  estimatedDelivery: string;
  statusHistory: Array<{ status: string; timestamp: string }>;
  createdAt: string;
}

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('twiggy_token');
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  signup: (payload: Record<string, unknown>) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getProfile: () => apiFetch<{ user: UserProfile }>('/api/auth/profile'),
  updateProfile: (payload: Partial<UserProfile>) =>
    apiFetch<{ user: UserProfile }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getCart: () => apiFetch<CartState>('/api/commerce/cart'),
  updateCartItem: (dishId: string, quantity: number) =>
    apiFetch<CartState>(`/api/commerce/cart/items/${dishId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => apiFetch<CartState>('/api/commerce/cart', { method: 'DELETE' }),
  previewOrder: () =>
    apiFetch<{ confirmationId: string; total: number }>('/api/commerce/orders/preview', {
      method: 'POST',
    }),
  placeOrder: (confirmationId: string) =>
    apiFetch<OrderRecord>('/api/commerce/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmationId }),
    }),
  listOrders: () => apiFetch<{ orders: OrderRecord[] }>('/api/commerce/orders'),
  trackOrder: (orderId: string) => apiFetch<OrderRecord>(`/api/commerce/orders/${orderId}`),
  cancelOrder: (orderId: string) =>
    apiFetch<{ orderId: string; status: string }>(`/api/commerce/orders/${orderId}/cancel`, {
      method: 'POST',
    }),
  listConversations: () =>
    apiFetch<{ conversations: Array<{ id: string; title: string; updatedAt: string }> }>(
      '/api/chat/conversations'
    ),
  getConversation: (id: string) =>
    apiFetch<{
      conversation: {
        id: string;
        title: string;
        messages: Array<{ id: string; role: string; content: string; toolCalls?: ToolTraceEntry[] }>;
      };
    }>(`/api/chat/conversations/${id}`),
  sendMessageStream: async (
    payload: { conversationId?: string; message: string },
    onToolTrace: (entry: ToolTraceEntry) => void
  ): Promise<{
    conversationId: string;
    reply: string;
    toolTrace: ToolTraceEntry[];
    cart: CartState;
    pendingConfirmationId: string | null;
  }> => {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/chat/message`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ ...payload, stream: true }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Chat request failed (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: unknown = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';
      for (const chunk of chunks) {
        const lines = chunk.split('\n');
        const eventLine = lines.find((l) => l.startsWith('event:'));
        const dataLine = lines.find((l) => l.startsWith('data:'));
        if (!eventLine || !dataLine) continue;
        const eventType = eventLine.replace('event:', '').trim();
        const data = JSON.parse(dataLine.replace('data:', '').trim());
        if (eventType === 'tool') {
          onToolTrace(data as ToolTraceEntry);
        } else if (eventType === 'done') {
          finalResult = data;
        } else if (eventType === 'error') {
          throw new Error(data.error || 'Agent error');
        }
      }
    }

    if (!finalResult) {
      throw new Error('Stream ended without completion event');
    }
    return finalResult as {
      conversationId: string;
      reply: string;
      toolTrace: ToolTraceEntry[];
      cart: CartState;
      pendingConfirmationId: string | null;
    };
  },
};

