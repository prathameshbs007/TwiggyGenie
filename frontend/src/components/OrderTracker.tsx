'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, PackageCheck, RefreshCw, Truck, Utensils, XCircle } from 'lucide-react';
import { api, OrderRecord } from '@/lib/api';

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

export default function OrderTracker() {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOrders = async () => {
    try {
      const res = await api.listOrders();
      setOrders(res.orders);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load orders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
    const timer = setInterval(loadOrders, 8000);
    return () => clearInterval(timer);
  }, []);

  const handleCancel = async (orderId: string) => {
    try {
      await api.cancelOrder(orderId);
      await loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot cancel order');
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-stone-500 text-sm">Loading orders...</div>;
  }

  return (
    <div className="max-w-3xl mx-auto p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-stone-900">Your Orders</h2>
          <p className="text-xs text-stone-500">Live status automatically updates from backend simulator</p>
        </div>
        <button
          onClick={loadOrders}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-stone-200 bg-white text-xs font-semibold hover:bg-stone-50"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{error}</div>
      )}

      {orders.length === 0 ? (
        <div className="p-10 text-center bg-white rounded-2xl border border-stone-200 text-stone-500 text-sm">
          No orders yet. Start chatting with Genie to place your first order!
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const currentIdx = STAGES.indexOf(order.status as (typeof STAGES)[number]);
            const canCancel = ['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status);

            return (
              <div
                key={order.orderId}
                className="bg-white rounded-2xl border border-stone-200 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono text-stone-400">#{order.orderId}</div>
                    <div className="text-base font-bold text-stone-900">{order.restaurantName}</div>
                    <div className="text-xs text-stone-500 mt-0.5">
                      {order.items.map((i) => `${i.name} × ${i.quantity}`).join(', ')}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-bold text-stone-900">₹{order.total}</div>
                    <span
                      className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        order.status === 'DELIVERED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : order.status === 'CANCELLED'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-orange-100 text-orange-800'
                      }`}
                    >
                      {order.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>

                {order.status !== 'CANCELLED' ? (
                  <div className="grid grid-cols-5 gap-2 pt-2">
                    {STAGES.map((stage, idx) => {
                      const active = currentIdx >= idx;
                      const Icon =
                        idx === 0
                          ? Clock
                          : idx === 1
                            ? CheckCircle2
                            : idx === 2
                              ? Utensils
                              : idx === 3
                                ? Truck
                                : PackageCheck;
                      return (
                        <div key={stage} className="text-center">
                          <div
                            className={`mx-auto w-8 h-8 rounded-full flex items-center justify-center mb-1 ${
                              active ? 'bg-orange-500 text-white' : 'bg-stone-100 text-stone-400'
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <div
                            className={`text-[10px] font-medium ${
                              active ? 'text-stone-900' : 'text-stone-400'
                            }`}
                          >
                            {stage.replace(/_/g, ' ')}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-red-600">
                    <XCircle className="w-4 h-4" /> This order was cancelled.
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-xs text-stone-500">
                  <span>ETA: {order.etaMinutes} mins • {order.deliveryAddress}</span>
                  {canCancel && (
                    <button
                      onClick={() => handleCancel(order.orderId)}
                      className="px-3 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 font-semibold"
                    >
                      Cancel Order
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

