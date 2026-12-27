import { Router, Response } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  getMenu,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from '../services/commerce.js';
import { prisma } from '../db/client.js';

const router = Router();

function handleError(res: Response, err: unknown) {
  if (err instanceof CommerceError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  console.error('[CommerceRouteError]', err);
  res.status(500).json({ error: 'Internal server error' });
}

router.use(requireAuth);

router.get('/restaurants', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const q = req.query;
    const results = await searchRestaurants(req.user!, {
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      query: typeof q.query === 'string' ? q.query : undefined,
      vegOnly: q.vegOnly === 'true',
      jainOnly: q.jainOnly === 'true',
      maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
      minRating: q.minRating ? Number(q.minRating) : undefined,
      maxEta: q.maxEta ? Number(q.maxEta) : undefined,
      spiceLevelMin: q.spiceLevelMin ? Number(q.spiceLevelMin) : undefined,
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json({ restaurants: results });
  } catch (err) {
    handleError(res, err);
  }
});

router.get('/restaurants/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const restaurant = await prisma.restaurant.findUnique({ where: { id: String(req.params.id) } });
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found' });
      return;
    }
    res.json({ restaurant });
  } catch (err) {
    handleError(res, err);
  }
});

router.get('/restaurants/:id/menu', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const q = req.query;
    const menu = await getMenu(req.user!, String(req.params.id), {
      onlySafe: q.onlySafe === 'true',
      maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
      spiceLevelMin: q.spiceLevelMin ? Number(q.spiceLevelMin) : undefined,
      query: typeof q.query === 'string' ? q.query : undefined,
    });
    res.json(menu);
  } catch (err) {
    handleError(res, err);
  }
});

router.get('/dishes/search', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const restaurants = await searchRestaurants(req.user!, {
      query: query || undefined,
      city: typeof req.query.city === 'string' ? req.query.city : undefined,
      maxPrice: req.query.maxPrice ? Number(req.query.maxPrice) : undefined,
      limit: 10,
    });
    res.json({ restaurants });
  } catch (err) {
    handleError(res, err);
  }
});

router.get('/cart', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const cart = await viewCart(req.user!);
    res.json(cart);
  } catch (err) {
    handleError(res, err);
  }
});

router.post('/cart/items', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const schema = z.object({
      dishId: z.string().min(1),
      quantity: z.number().int().min(1).max(50).optional().default(1),
      replaceCart: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid cart item payload', details: parsed.error.flatten() });
      return;
    }
    const cart = await addToCart(
      req.user!,
      parsed.data.dishId,
      parsed.data.quantity,
      parsed.data.replaceCart
    );
    res.json(cart);
  } catch (err) {
    handleError(res, err);
  }
});

router.patch('/cart/items/:dishId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const schema = z.object({ quantity: z.number().int().min(0).max(50) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid quantity' });
      return;
    }
    const cart = await updateCartItemQuantity(req.user!, String(req.params.dishId), parsed.data.quantity);
    res.json(cart);
  } catch (err) {
    handleError(res, err);
  }
});

router.delete('/cart/items/:dishId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const cart = await removeFromCart(req.user!, String(req.params.dishId));
    res.json(cart);
  } catch (err) {
    handleError(res, err);
  }
});

router.delete('/cart', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const cart = await clearCart(req.user!);
    res.json(cart);
  } catch (err) {
    handleError(res, err);
  }
});

router.post('/orders/preview', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const preview = await previewOrder(req.user!);
    res.json(preview);
  } catch (err) {
    handleError(res, err);
  }
});

router.post('/orders', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const schema = z.object({
      confirmationId: z.string().min(1),
      deliveryAddress: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'confirmationId is required to place an order' });
      return;
    }
    const order = await placeOrder(req.user!, parsed.data.confirmationId, parsed.data.deliveryAddress);
    res.status(201).json(order);
  } catch (err) {
    handleError(res, err);
  }
});

router.get('/orders', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const orders = await listOrders(req.user!);
    res.json({ orders });
  } catch (err) {
    handleError(res, err);
  }
});

router.get('/orders/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const order = await trackOrder(req.user!, String(req.params.id));
    res.json(order);
  } catch (err) {
    handleError(res, err);
  }
});

router.post('/orders/:id/cancel', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await cancelOrder(req.user!, String(req.params.id));
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

export default router;

