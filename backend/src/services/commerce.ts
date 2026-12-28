import crypto from 'crypto';
import { prisma } from '../db/client.js';
import {
  calculateDeliveryFee,
  calculateEtaMinutes,
  checkDishAllergens,
  HIGH_VALUE_ORDER_THRESHOLD_INR,
  isDishAllowedForDiet,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from './guardrails.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number | null;
  lng: number | null;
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

export class CommerceError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 400, code = 'COMMERCE_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function parseJsonArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function computeSnapshotHash(restaurantId: string, items: CartItem[]): string {
  const canonical = JSON.stringify({
    restaurantId,
    items: [...items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((i) => ({ dishId: i.dishId, quantity: i.quantity, price: i.price })),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

async function invalidatePendingConfirmations(userId: string) {
  await prisma.orderConfirmation.updateMany({
    where: { userId, usedAt: null },
    data: { usedAt: new Date() },
  });
}

export interface SearchRestaurantsParams {
  city?: string;
  cuisine?: string;
  query?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
  spiceLevelMin?: number;
  limit?: number;
}

export async function searchRestaurants(user: AuthUser, params: SearchRestaurantsParams) {
  const targetCity = params.city ? normalizeCity(params.city) : normalizeCity(user.city);
  const userDiet = normalizeDiet(user.diet);
  const userAllergens = normalizeAllergens(user.allergens);

  const where: Record<string, unknown> = {
    openingStatus: true, // Closed restaurants must never be returned for ordering
  };
  if (targetCity && targetCity.toLowerCase() !== 'all') {
    where.city = targetCity;
  }
  if (params.minRating !== undefined) {
    where.rating = { gte: params.minRating };
  }

  const restaurants = await prisma.restaurant.findMany({
    where,
    include: { dishes: { where: { availability: true } } },
    orderBy: { rating: 'desc' },
  });

  const cuisineFilter = params.cuisine?.trim().toLowerCase();
  const queryFilter = params.query?.trim().toLowerCase();

  const results: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    rating: number;
    openingHours: string;
    isOpen: boolean;
    priceBand: number;
    estimatedEtaMinutes: number;
    matchingDishCount: number;
    minDishPrice: number;
  }> = [];
  for (const r of restaurants) {
    if (cuisineFilter && !r.cuisine.toLowerCase().includes(cuisineFilter)) {
      continue;
    }
    if (
      queryFilter &&
      !r.name.toLowerCase().includes(queryFilter) &&
      !r.cuisine.toLowerCase().includes(queryFilter) &&
      !r.dishes.some((d) => d.name.toLowerCase().includes(queryFilter))
    ) {
      continue;
    }

    // Filter dishes that satisfy user diet, allergens, and search constraints
    const eligibleDishes = r.dishes.filter((d) => {
      if (!isDishAllowedForDiet(d, userDiet)) return false;
      if (params.vegOnly && d.vegType !== 'veg') return false;
      if (params.jainOnly && (!d.isJain || d.vegType !== 'veg')) return false;
      if (!checkDishAllergens(d.allergens, userAllergens).safe) return false;
      if (params.maxPrice !== undefined && d.price > params.maxPrice) return false;
      if (params.spiceLevelMin !== undefined && d.spiceLevel < params.spiceLevelMin) return false;

      const dishEta = calculateEtaMinutes({
        prepMinutes: d.prepTime,
        restaurantLat: r.lat,
        restaurantLng: r.lng,
        userLat: user.lat,
        userLng: user.lng,
        city: r.city,
      });
      if (params.maxEta !== undefined && dishEta > params.maxEta) return false;
      return true;
    });

    if (eligibleDishes.length === 0) {
      continue;
    }

    const minPrep = Math.min(...eligibleDishes.map((d) => d.prepTime));
    const estimatedEtaMinutes = calculateEtaMinutes({
      prepMinutes: minPrep,
      restaurantLat: r.lat,
      restaurantLng: r.lng,
      userLat: user.lat,
      userLng: user.lng,
      city: r.city,
    });

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      rating: r.rating,
      openingHours: r.openingHours,
      isOpen: r.openingStatus,
      priceBand: r.priceBand,
      estimatedEtaMinutes,
      matchingDishCount: eligibleDishes.length,
      minDishPrice: Math.min(...eligibleDishes.map((d) => d.price)),
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.estimatedEtaMinutes - b.estimatedEtaMinutes);
  return results.slice(0, params.limit ?? 15);
}

export async function getMenu(
  user: AuthUser,
  restaurantId: string,
  options?: { onlySafe?: boolean; maxPrice?: number; spiceLevelMin?: number; query?: string }
) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    include: { dishes: { orderBy: { rating: 'desc' } } },
  });

  if (!restaurant) {
    throw new CommerceError(`Restaurant ${restaurantId} not found`, 404, 'RESTAURANT_NOT_FOUND');
  }

  const userDiet = normalizeDiet(user.diet);
  const userAllergens = normalizeAllergens(user.allergens);
  const queryFilter = options?.query?.trim().toLowerCase();

  const dishes = restaurant.dishes
    .map((d) => {
      const dietOk = isDishAllowedForDiet(d, userDiet);
      const allergenCheck = checkDishAllergens(d.allergens, userAllergens);
      const etaMinutes = calculateEtaMinutes({
        prepMinutes: d.prepTime,
        restaurantLat: restaurant.lat,
        restaurantLng: restaurant.lng,
        userLat: user.lat,
        userLng: user.lng,
        city: restaurant.city,
      });

      return {
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        price: d.price,
        vegType: d.vegType,
        isVeg: d.isVeg,
        isJain: d.isJain,
        spiceLevel: d.spiceLevel,
        allergens: parseJsonArray<string>(d.allergens),
        prepTime: d.prepTime,
        etaMinutes,
        rating: d.rating,
        availability: d.availability,
        dietCompatible: dietOk,
        allergenSafe: allergenCheck.safe,
        blockedReason: !d.availability
          ? 'Dish is currently unavailable'
          : !dietOk
            ? `Incompatible with ${userDiet} diet`
            : !allergenCheck.safe
              ? allergenCheck.uncertain
                ? 'Allergen safety cannot be verified'
                : `Contains restricted allergen(s): ${allergenCheck.matchedAllergens.join(', ')}`
              : null,
      };
    })
    .filter((d) => {
      if (options?.onlySafe && (!d.availability || !d.dietCompatible || !d.allergenSafe)) {
        return false;
      }
      if (options?.maxPrice !== undefined && d.price > options.maxPrice) return false;
      if (options?.spiceLevelMin !== undefined && d.spiceLevel < options.spiceLevelMin) return false;
      if (queryFilter && !d.name.toLowerCase().includes(queryFilter)) return false;
      return true;
    });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: restaurant.description,
      rating: restaurant.rating,
      openingHours: restaurant.openingHours,
      isOpen: restaurant.openingStatus,
    },
    dishes,
  };
}

async function getOrCreateActiveCart(userId: string) {
  let cart = await prisma.cart.findFirst({
    where: { userId, status: 'ACTIVE' },
    include: { restaurant: true },
  });
  if (!cart) {
    cart = await prisma.cart.create({
      data: { userId, status: 'ACTIVE', items: [] },
      include: { restaurant: true },
    });
  }
  return cart;
}

function buildCartResponse(
  user: AuthUser,
  cart: {
    id: string;
    restaurantId: string | null;
    items: unknown;
    subtotal: number;
    deliveryFee: number;
    total: number;
    restaurant: { name: string; lat: number; lng: number; city: string; openingStatus: boolean } | null;
  }
) {
  const items = parseJsonArray<CartItem>(cart.items);
  const maxPrep = items.length > 0 ? Math.max(...items.map((i) => i.prepTime)) : 0;
  const etaMinutes =
    cart.restaurant && items.length > 0
      ? calculateEtaMinutes({
          prepMinutes: maxPrep,
          restaurantLat: cart.restaurant.lat,
          restaurantLng: cart.restaurant.lng,
          userLat: user.lat,
          userLng: user.lng,
          city: cart.restaurant.city,
        })
      : null;

  const budgetExceeded = user.defaultBudget > 0 && cart.total > user.defaultBudget;
  const requiresHighValueConfirmation = cart.total > HIGH_VALUE_ORDER_THRESHOLD_INR;

  return {
    cartId: cart.id,
    restaurantId: cart.restaurantId,
    restaurantName: cart.restaurant?.name ?? null,
    restaurantIsOpen: cart.restaurant?.openingStatus ?? null,
    items,
    subtotal: cart.subtotal,
    deliveryFee: cart.deliveryFee,
    total: cart.total,
    currency: 'INR',
    etaMinutes,
    userBudget: user.defaultBudget,
    budgetExceeded,
    budgetDifference: budgetExceeded ? cart.total - user.defaultBudget : 0,
    requiresHighValueConfirmation,
  };
}

export async function addToCart(
  user: AuthUser,
  dishId: string,
  quantity = 1,
  replaceCart = false
) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError('Quantity must be an integer between 1 and 50', 400, 'INVALID_QUANTITY');
  }

  const dish = await prisma.dish.findUnique({
    where: { id: dishId },
    include: { restaurant: true },
  });
  if (!dish) {
    throw new CommerceError(`Dish ${dishId} not found`, 404, 'DISH_NOT_FOUND');
  }
  if (!dish.availability) {
    throw new CommerceError(`Dish "${dish.name}" is currently unavailable`, 400, 'DISH_UNAVAILABLE');
  }
  if (!dish.restaurant.openingStatus) {
    throw new CommerceError(
      `Restaurant "${dish.restaurant.name}" is currently closed and cannot accept orders`,
      400,
      'RESTAURANT_CLOSED'
    );
  }

  // Deterministic dietary guardrail
  if (!isDishAllowedForDiet(dish, user.diet)) {
    throw new CommerceError(
      `Dietary restriction violation: "${dish.name}" (${dish.vegType}, jain=${dish.isJain}) is not allowed for your ${user.diet} diet.`,
      403,
      'DIET_VIOLATION'
    );
  }

  // Deterministic allergen guardrail
  const allergenCheck = checkDishAllergens(dish.allergens, user.allergens);
  if (!allergenCheck.safe) {
    const reason = allergenCheck.uncertain
      ? `Allergen safety of "${dish.name}" cannot be verified`
      : `Allergen violation: "${dish.name}" contains ${allergenCheck.matchedAllergens.join(', ')}`;
    throw new CommerceError(reason, 403, 'ALLERGEN_VIOLATION');
  }

  const cart = await getOrCreateActiveCart(user.id);
  let items = parseJsonArray<CartItem>(cart.items);

  if (cart.restaurantId && cart.restaurantId !== dish.restaurantId && items.length > 0) {
    if (!replaceCart) {
      throw new CommerceError(
        `Your cart already contains items from ${cart.restaurant?.name ?? cart.restaurantId}. Clear your cart or pass replaceCart=true to switch restaurants.`,
        409,
        'DIFFERENT_RESTAURANT'
      );
    }
    items = [];
  }

  const existing = items.find((i) => i.dishId === dish.id);
  if (existing) {
    existing.quantity = Math.min(50, existing.quantity + quantity);
  } else {
    items.push({
      dishId: dish.id,
      name: dish.name,
      price: dish.price,
      quantity,
      vegType: dish.vegType,
      isJain: dish.isJain,
      allergens: parseJsonArray<string>(dish.allergens),
      prepTime: dish.prepTime,
      spiceLevel: dish.spiceLevel,
    });
  }

  const subtotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const deliveryFee = calculateDeliveryFee(subtotal);
  const total = subtotal + deliveryFee;

  const updated = await prisma.cart.update({
    where: { id: cart.id },
    data: {
      restaurantId: dish.restaurantId,
      items: items as unknown as object,
      subtotal,
      deliveryFee,
      total,
    },
    include: { restaurant: true },
  });

  await invalidatePendingConfirmations(user.id);
  return buildCartResponse(user, updated);
}

export async function updateCartItemQuantity(user: AuthUser, dishId: string, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
    throw new CommerceError('Quantity must be an integer between 0 and 50', 400, 'INVALID_QUANTITY');
  }

  const cart = await getOrCreateActiveCart(user.id);
  let items = parseJsonArray<CartItem>(cart.items);
  const idx = items.findIndex((i) => i.dishId === dishId);
  if (idx === -1) {
    throw new CommerceError(`Dish ${dishId} is not in your cart`, 404, 'ITEM_NOT_IN_CART');
  }

  if (quantity === 0) {
    items = items.filter((i) => i.dishId !== dishId);
  } else {
    items[idx].quantity = quantity;
  }

  const subtotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const deliveryFee = calculateDeliveryFee(subtotal);
  const total = subtotal + deliveryFee;

  const updated = await prisma.cart.update({
    where: { id: cart.id },
    data: {
      restaurantId: items.length === 0 ? null : cart.restaurantId,
      items: items as unknown as object,
      subtotal,
      deliveryFee,
      total,
    },
    include: { restaurant: true },
  });

  await invalidatePendingConfirmations(user.id);
  return buildCartResponse(user, updated);
}

export async function removeFromCart(user: AuthUser, dishId: string) {
  return updateCartItemQuantity(user, dishId, 0);
}

export async function clearCart(user: AuthUser) {
  const cart = await getOrCreateActiveCart(user.id);
  const updated = await prisma.cart.update({
    where: { id: cart.id },
    data: {
      restaurantId: null,
      items: [],
      subtotal: 0,
      deliveryFee: 0,
      total: 0,
    },
    include: { restaurant: true },
  });
  await invalidatePendingConfirmations(user.id);
  return buildCartResponse(user, updated);
}

export async function viewCart(user: AuthUser) {
  const cart = await getOrCreateActiveCart(user.id);
  return buildCartResponse(user, cart);
}

async function validateCartForCheckout(user: AuthUser, cart: { restaurantId: string | null; items: unknown }) {
  const items = parseJsonArray<CartItem>(cart.items);
  if (!cart.restaurantId || items.length === 0) {
    throw new CommerceError('Your cart is empty', 400, 'EMPTY_CART');
  }

  const restaurant = await prisma.restaurant.findUnique({ where: { id: cart.restaurantId } });
  if (!restaurant || !restaurant.openingStatus) {
    throw new CommerceError(
      `Restaurant "${restaurant?.name ?? cart.restaurantId}" is currently closed and cannot accept orders`,
      400,
      'RESTAURANT_CLOSED'
    );
  }

  const dishIds = items.map((i) => i.dishId);
  const dbDishes: Array<{
    id: string;
    name: string;
    availability: boolean;
    vegType: string;
    isJain: boolean;
    allergens: unknown;
  }> = await prisma.dish.findMany({ where: { id: { in: dishIds } } });
  const dishMap = new Map(dbDishes.map((d) => [d.id, d]));

  for (const item of items) {
    const dbDish = dishMap.get(item.dishId);
    if (!dbDish || !dbDish.availability) {
      throw new CommerceError(`Dish "${item.name}" is no longer available`, 400, 'DISH_UNAVAILABLE');
    }
    if (!isDishAllowedForDiet(dbDish, user.diet)) {
      throw new CommerceError(
        `Dietary restriction violation on "${dbDish.name}" for ${user.diet} profile`,
        403,
        'DIET_VIOLATION'
      );
    }
    const allergenCheck = checkDishAllergens(dbDish.allergens, user.allergens);
    if (!allergenCheck.safe) {
      throw new CommerceError(
        `Allergen violation on "${dbDish.name}" (${allergenCheck.matchedAllergens.join(', ')})`,
        403,
        'ALLERGEN_VIOLATION'
      );
    }
  }

  const subtotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const deliveryFee = calculateDeliveryFee(subtotal);
  const total = subtotal + deliveryFee;
  const maxPrep = Math.max(...items.map((i) => i.prepTime));
  const etaMinutes = calculateEtaMinutes({
    prepMinutes: maxPrep,
    restaurantLat: restaurant.lat,
    restaurantLng: restaurant.lng,
    userLat: user.lat,
    userLng: user.lng,
    city: restaurant.city,
  });

  return { restaurant, items, subtotal, deliveryFee, total, etaMinutes };
}

export async function previewOrder(user: AuthUser) {
  const cart = await getOrCreateActiveCart(user.id);
  const validated = await validateCartForCheckout(user, cart);

  // Invalidate older unused confirmations so only the latest preview is valid
  await invalidatePendingConfirmations(user.id);

  const confirmationId = crypto.randomBytes(16).toString('hex');
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
  const snapshotHash = computeSnapshotHash(validated.restaurant.id, validated.items);

  await prisma.orderConfirmation.create({
    data: {
      id: confirmationId,
      userId: user.id,
      restaurantId: validated.restaurant.id,
      cartSnapshot: validated.items as unknown as object,
      snapshotHash,
      total: validated.total,
      expiresAt,
    },
  });

  const budgetExceeded = user.defaultBudget > 0 && validated.total > user.defaultBudget;
  const requiresHighValueConfirmation = validated.total > HIGH_VALUE_ORDER_THRESHOLD_INR;

  return {
    confirmationId,
    expiresAt: expiresAt.toISOString(),
    restaurantId: validated.restaurant.id,
    restaurantName: validated.restaurant.name,
    items: validated.items,
    subtotal: validated.subtotal,
    deliveryFee: validated.deliveryFee,
    total: validated.total,
    currency: 'INR',
    etaMinutes: validated.etaMinutes,
    deliveryAddress: user.address || `${user.city} (Default)`,
    budgetExceeded,
    userBudget: user.defaultBudget,
    requiresHighValueConfirmation,
    message: requiresHighValueConfirmation
      ? `Order total ₹${validated.total} exceeds ₹2,000. Explicit additional confirmation is required.`
      : budgetExceeded
        ? `Order total ₹${validated.total} exceeds your budget of ₹${user.defaultBudget} by ₹${validated.total - user.defaultBudget}.`
        : 'Order preview ready. Pass confirmationId to place_order after explicit user confirmation.',
  };
}

export async function placeOrder(
  user: AuthUser,
  confirmationId: string,
  deliveryAddress?: string
) {
  if (!confirmationId || typeof confirmationId !== 'string') {
    throw new CommerceError(
      'A valid confirmationId from preview_order is required to place an order.',
      400,
      'MISSING_CONFIRMATION_ID'
    );
  }

  return prisma.$transaction(async (tx) => {
    const confirmation = await tx.orderConfirmation.findUnique({
      where: { id: confirmationId },
    });

    if (!confirmation) {
      throw new CommerceError('Invalid confirmationId', 400, 'INVALID_CONFIRMATION_ID');
    }
    if (confirmation.userId !== user.id) {
      throw new CommerceError(
        'Forbidden: confirmationId does not belong to the authenticated user',
        403,
        'CONFIRMATION_USER_MISMATCH'
      );
    }
    if (confirmation.usedAt !== null) {
      throw new CommerceError(
        'Confirmation ID has already been used or invalidated',
        409,
        'CONFIRMATION_ALREADY_USED'
      );
    }
    if (confirmation.expiresAt.getTime() < Date.now()) {
      throw new CommerceError(
        'Confirmation ID has expired. Please run preview_order again.',
        410,
        'CONFIRMATION_EXPIRED'
      );
    }

    const cart = await tx.cart.findFirst({
      where: { userId: user.id, status: 'ACTIVE' },
    });
    if (!cart || !cart.restaurantId) {
      throw new CommerceError('No active cart found', 400, 'EMPTY_CART');
    }

    const currentItems = parseJsonArray<CartItem>(cart.items);
    if (currentItems.length === 0) {
      throw new CommerceError('Cart is empty', 400, 'EMPTY_CART');
    }

    const currentHash = computeSnapshotHash(cart.restaurantId, currentItems);
    if (currentHash !== confirmation.snapshotHash) {
      throw new CommerceError(
        'Cart has changed since preview_order. Please run preview_order again.',
        409,
        'CART_MODIFIED'
      );
    }

    // Re-validate restaurant, availability, diet, and allergens inside the transaction
    const validated = await validateCartForCheckout(user, cart);

    // Atomic compare-and-set to prevent concurrent double-ordering / replay
    const consumed = await tx.orderConfirmation.updateMany({
      where: { id: confirmationId, userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (consumed.count !== 1) {
      throw new CommerceError(
        'Confirmation ID could not be consumed (possible concurrent replay)',
        409,
        'CONFIRMATION_REPLAY_BLOCKED'
      );
    }

    const now = new Date();
    const estimatedDelivery = new Date(now.getTime() + validated.etaMinutes * 60 * 1000);
    const resolvedAddress = deliveryAddress?.trim() || user.address || `${user.city}, India`;

    const order = await tx.order.create({
      data: {
        userId: user.id,
        restaurantId: validated.restaurant.id,
        restaurantName: validated.restaurant.name,
        status: 'PLACED',
        items: validated.items as unknown as object,
        subtotal: validated.subtotal,
        deliveryFee: validated.deliveryFee,
        total: validated.total,
        deliveryAddress: resolvedAddress,
        estimatedDelivery,
        etaMinutes: validated.etaMinutes,
        statusHistory: [{ status: 'PLACED', timestamp: now.toISOString() }] as unknown as object,
      },
    });

    await tx.cart.update({
      where: { id: cart.id },
      data: { status: 'ORDERED' },
    });

    return {
      orderId: order.id,
      status: order.status,
      restaurantId: order.restaurantId,
      restaurantName: order.restaurantName,
      items: validated.items,
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      total: order.total,
      currency: 'INR',
      deliveryAddress: order.deliveryAddress,
      etaMinutes: order.etaMinutes,
      estimatedDelivery: order.estimatedDelivery.toISOString(),
      createdAt: order.createdAt.toISOString(),
    };
  });
}

export async function trackOrder(user: AuthUser, orderId: string) {
  let order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) {
    throw new CommerceError(`Order ${orderId} not found`, 404, 'ORDER_NOT_FOUND');
  }
  if (order.userId !== user.id) {
    throw new CommerceError('Forbidden: you cannot access another user’s order', 403, 'FORBIDDEN');
  }

  // Serverless-friendly lifecycle progression: advance if >= 15s elapsed since last update
  const transitions: Record<string, string> = {
    PLACED: 'ACCEPTED',
    ACCEPTED: 'PREPARING',
    PREPARING: 'OUT_FOR_DELIVERY',
    OUT_FOR_DELIVERY: 'DELIVERED',
  };
  const next = transitions[order.status];
  if (next && Date.now() - order.updatedAt.getTime() >= 15000) {
    const history = parseJsonArray<{ status: string; timestamp: string }>(order.statusHistory);
    history.push({ status: next, timestamp: new Date().toISOString() });
    order = await prisma.order.update({
      where: { id: order.id },
      data: { status: next, statusHistory: history as unknown as object },
    });
  }

  return {
    orderId: order.id,
    restaurantId: order.restaurantId,
    restaurantName: order.restaurantName,
    status: order.status,
    items: parseJsonArray<CartItem>(order.items),
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    currency: 'INR',
    deliveryAddress: order.deliveryAddress,
    etaMinutes: order.etaMinutes,
    estimatedDelivery: order.estimatedDelivery.toISOString(),
    statusHistory: parseJsonArray<{ status: string; timestamp: string }>(order.statusHistory),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

export async function listOrders(user: AuthUser) {
  const orders = await prisma.order.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });

  return orders.map((order) => ({
    orderId: order.id,
    restaurantId: order.restaurantId,
    restaurantName: order.restaurantName,
    status: order.status,
    items: parseJsonArray<CartItem>(order.items),
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    currency: 'INR',
    deliveryAddress: order.deliveryAddress,
    etaMinutes: order.etaMinutes,
    estimatedDelivery: order.estimatedDelivery.toISOString(),
    statusHistory: parseJsonArray<{ status: string; timestamp: string }>(order.statusHistory),
    createdAt: order.createdAt.toISOString(),
  }));
}

const CANCELLABLE_STATES = new Set(['PLACED', 'ACCEPTED', 'PREPARING']);

export async function cancelOrder(user: AuthUser, orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) {
    throw new CommerceError(`Order ${orderId} not found`, 404, 'ORDER_NOT_FOUND');
  }
  if (order.userId !== user.id) {
    throw new CommerceError('Forbidden: you cannot cancel another user’s order', 403, 'FORBIDDEN');
  }
  if (order.status === 'DELIVERED') {
    throw new CommerceError('Cannot cancel an order that has already been delivered', 400, 'ALREADY_DELIVERED');
  }
  if (order.status === 'CANCELLED') {
    throw new CommerceError('Order is already cancelled', 400, 'ALREADY_CANCELLED');
  }
  if (!CANCELLABLE_STATES.has(order.status)) {
    throw new CommerceError(
      `Order in status ${order.status} can no longer be cancelled`,
      400,
      'CANNOT_CANCEL_IN_CURRENT_STATE'
    );
  }

  const history = parseJsonArray<{ status: string; timestamp: string }>(order.statusHistory);
  history.push({ status: 'CANCELLED', timestamp: new Date().toISOString() });

  const updated = await prisma.order.update({
    where: { id: order.id },
    data: {
      status: 'CANCELLED',
      statusHistory: history as unknown as object,
    },
  });

  return {
    orderId: updated.id,
    status: updated.status,
    statusHistory: history,
    message: 'Order cancelled successfully.',
  };
}

