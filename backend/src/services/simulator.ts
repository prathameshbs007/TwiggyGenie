import { prisma } from '../db/client.js';
import { env } from '../config/env.js';

export const ORDER_TRANSITIONS: Record<string, string | null> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
  DELIVERED: null,
  CANCELLED: null,
};

export async function advanceOrderState(orderId: string): Promise<string | null> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return null;

  const nextStatus = ORDER_TRANSITIONS[order.status];
  if (!nextStatus) return order.status;

  let history: Array<{ status: string; timestamp: string }> = [];
  if (Array.isArray(order.statusHistory)) {
    history = order.statusHistory as Array<{ status: string; timestamp: string }>;
  } else if (typeof order.statusHistory === 'string') {
    try {
      history = JSON.parse(order.statusHistory);
    } catch {
      history = [];
    }
  }

  history.push({ status: nextStatus, timestamp: new Date().toISOString() });

  await prisma.order.update({
    where: { id: order.id },
    data: {
      status: nextStatus,
      statusHistory: history as unknown as object,
    },
  });

  return nextStatus;
}

export async function tickOrderSimulator() {
  const activeOrders = await prisma.order.findMany({
    where: {
      status: { in: ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'] },
    },
  });

  const now = Date.now();
  for (const order of activeOrders) {
    // Advance one stage if at least 15s (or configured interval) has elapsed since last update
    if (now - order.updatedAt.getTime() >= env.orderSimulatorIntervalMs) {
      await advanceOrderState(order.id);
    }
  }
}

let simulatorTimer: NodeJS.Timeout | null = null;

export function startOrderSimulator() {
  if (simulatorTimer) return;
  simulatorTimer = setInterval(() => {
    tickOrderSimulator().catch((err) => {
      console.error('[OrderSimulator] Error advancing orders:', err);
    });
  }, env.orderSimulatorIntervalMs);
  simulatorTimer.unref();
}

export function stopOrderSimulator() {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}

