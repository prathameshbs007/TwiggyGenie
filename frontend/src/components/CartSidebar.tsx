'use client';

import { Minus, Plus, ShoppingBag, Trash2, Clock, AlertTriangle } from 'lucide-react';
import { CartState } from '@/lib/api';

export default function CartSidebar({
  cart,
  onUpdateQty,
  onClear,
  onConfirmOrder,
  loading,
}: {
  cart: CartState | null;
  onUpdateQty: (dishId: string, qty: number) => void;
  onClear: () => void;
  onConfirmOrder: () => void;
  loading: boolean;
}) {
  if (!cart || cart.items.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-6 text-stone-400">
        <div className="w-14 h-14 rounded-2xl bg-stone-100 flex items-center justify-center mb-3">
          <ShoppingBag className="w-6 h-6 text-stone-400" />
        </div>
        <div className="font-semibold text-stone-700 text-sm">Your cart is empty</div>
        <p className="text-xs mt-1 max-w-[200px]">
          Ask Genie to find dishes and add them to your cart.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-stone-200 flex items-center justify-between">
        <div>
          <div className="text-xs uppercase tracking-wider font-semibold text-orange-600">
            Live Cart
          </div>
          <div className="font-bold text-stone-900 text-sm truncate max-w-[190px]">
            {cart.restaurantName || 'Selected Restaurant'}
          </div>
        </div>
        <button
          onClick={onClear}
          disabled={loading}
          title="Clear cart"
          className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 transition"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {cart.items.map((item) => (
          <div
            key={item.dishId}
            className="p-3 rounded-xl bg-stone-50 border border-stone-200/80 flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold text-stone-900 truncate">{item.name}</div>
              <div className="text-xs text-stone-500">₹{item.price} each</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => onUpdateQty(item.dishId, item.quantity - 1)}
                disabled={loading}
                className="w-7 h-7 rounded-lg bg-white border border-stone-200 flex items-center justify-center hover:bg-stone-100"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="w-5 text-center text-xs font-bold">{item.quantity}</span>
              <button
                onClick={() => onUpdateQty(item.dishId, item.quantity + 1)}
                disabled={loading}
                className="w-7 h-7 rounded-lg bg-white border border-stone-200 flex items-center justify-center hover:bg-stone-100"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="p-4 border-t border-stone-200 bg-white space-y-2.5 text-sm">
        {(cart.budgetExceeded || cart.requiresHighValueConfirmation) && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {cart.requiresHighValueConfirmation
                ? 'Order exceeds ₹2,000. Additional confirmation required.'
                : `Exceeds your ₹${cart.userBudget} budget by ₹${cart.budgetDifference}.`}
            </span>
          </div>
        )}

        <div className="flex justify-between text-stone-600 text-xs">
          <span>Subtotal</span>
          <span>₹{cart.subtotal}</span>
        </div>
        <div className="flex justify-between text-stone-600 text-xs">
          <span>Delivery Fee</span>
          <span>{cart.deliveryFee === 0 ? 'FREE' : `₹${cart.deliveryFee}`}</span>
        </div>
        <div className="flex justify-between font-bold text-stone-900 text-base pt-1 border-t border-stone-100">
          <span>Total</span>
          <span>₹{cart.total}</span>
        </div>

        {cart.etaMinutes !== null && (
          <div className="flex items-center gap-1.5 text-xs text-stone-500">
            <Clock className="w-3.5 h-3.5 text-orange-500" />
            <span>Estimated delivery in {cart.etaMinutes} mins</span>
          </div>
        )}

        <button
          onClick={onConfirmOrder}
          disabled={loading}
          className="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-semibold text-sm transition disabled:opacity-50"
        >
          Preview &amp; Confirm Order
        </button>
      </div>
    </div>
  );
}

