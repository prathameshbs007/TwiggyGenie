import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db/client.js';
import { advanceOrderState } from '../src/services/simulator.js';
import { calculateEtaMinutes, checkDishAllergens, isDishAllowedForDiet } from '../src/services/guardrails.js';

const app = createApp();

describe('Twiggy Genie — Backend, Guardrails, MCP & Agent Tests', () => {
  let vegToken = '';
  let jainToken = '';
  let nonvegToken = '';
  let peanutDishId = '';
  let nonvegDishId = '';
  let nonJainVegDishId = '';
  let closedRestaurantDishId = '';
  let safeVegDishId = '';
  let safeVegDish2Id = '';

  beforeAll(async () => {
    const restCount = await prisma.restaurant.count();
    const dishCount = await prisma.dish.count();
    expect(restCount).toBe(120);
    expect(dishCount).toBe(3000);

    // Find specific test fixtures from the real dataset
    const allDishes = await prisma.dish.findMany({ include: { restaurant: true } });
    const peanutDish = allDishes.find(
      (d) =>
        d.restaurant.openingStatus &&
        Array.isArray(d.allergens) &&
        (d.allergens as string[]).includes('peanut')
    );
    const nonvegDish = allDishes.find((d) => d.restaurant.openingStatus && d.vegType === 'nonveg');
    const nonJainVeg = allDishes.find(
      (d) => d.restaurant.openingStatus && d.vegType === 'veg' && !d.isJain
    );
    const closedDish = allDishes.find((d) => !d.restaurant.openingStatus);
    const safeVegDishes = allDishes.filter(
      (d) =>
        d.restaurant.openingStatus &&
        d.restaurant.city === 'Bengaluru' &&
        d.vegType === 'veg' &&
        Array.isArray(d.allergens) &&
        (d.allergens as string[]).length === 0
    );

    peanutDishId = peanutDish!.id;
    nonvegDishId = nonvegDish!.id;
    nonJainVegDishId = nonJainVeg!.id;
    closedRestaurantDishId = closedDish!.id;
    safeVegDishId = safeVegDishes[0].id;
    const sameRestSecond = safeVegDishes.find(
      (d) => d.restaurantId === safeVegDishes[0].restaurantId && d.id !== safeVegDishId
    );
    safeVegDish2Id = sameRestSecond!.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('1. Authentication & /api/eval/token', () => {
    it('issues fresh isolated bearer tokens via POST /api/eval/token with normalized city & allergens', async () => {
      const res = await request(app)
        .post('/api/eval/token')
        .send({ diet: 'veg', allergens: ['peanuts'], city: 'Bangalore', budget: 500 });

      expect(res.status).toBe(200);
      expect(typeof res.body.token).toBe('string');
      vegToken = res.body.token;

      const profileRes = await request(app)
        .get('/api/auth/profile')
        .set('Authorization', `Bearer ${vegToken}`);
      expect(profileRes.status).toBe(200);
      expect(profileRes.body.user.city).toBe('Bengaluru');
      expect(profileRes.body.user.allergens).toContain('peanut');
      expect(profileRes.body.user.diet).toBe('veg');
    });

    it('supports signup, login, and profile update', async () => {
      const email = `test_${Date.now()}@example.com`;
      const signupRes = await request(app).post('/api/auth/signup').send({
        name: 'Aarav',
        email,
        password: 'password123',
        city: 'Mumbai',
        diet: 'jain',
        allergens: ['dairy'],
        defaultBudget: 600,
      });
      expect(signupRes.status).toBe(201);
      jainToken = signupRes.body.token;

      const loginRes = await request(app).post('/api/auth/login').send({
        email,
        password: 'password123',
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.user.diet).toBe('jain');

      const nonvegRes = await request(app)
        .post('/api/eval/token')
        .send({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 });
      nonvegToken = nonvegRes.body.token;
    });
  });

  describe('2. Deterministic Guardrails & ETA', () => {
    it('enforces conservative allergen matching on missing/corrupt metadata', () => {
      expect(checkDishAllergens(null, ['peanut']).safe).toBe(false);
      expect(checkDishAllergens('invalid-json', ['peanut']).safe).toBe(false);
      expect(checkDishAllergens(['peanut'], ['peanuts']).safe).toBe(false);
      expect(checkDishAllergens(['dairy'], ['peanut']).safe).toBe(true);
    });

    it('enforces veg, jain, eggetarian, and nonveg dietary rules', () => {
      expect(isDishAllowedForDiet({ vegType: 'nonveg', isJain: false }, 'veg')).toBe(false);
      expect(isDishAllowedForDiet({ vegType: 'egg', isJain: false }, 'veg')).toBe(false);
      expect(isDishAllowedForDiet({ vegType: 'egg', isJain: false }, 'eggetarian')).toBe(true);
      expect(isDishAllowedForDiet({ vegType: 'veg', isJain: false }, 'jain')).toBe(false);
      expect(isDishAllowedForDiet({ vegType: 'veg', isJain: true }, 'jain')).toBe(true);
    });

    it('calculates deterministic ETA from prep_minutes and Haversine distance', () => {
      const eta = calculateEtaMinutes({
        prepMinutes: 15,
        restaurantLat: 12.9716,
        restaurantLng: 77.5946,
        city: 'Bengaluru',
      });
      expect(eta).toBe(19); // 15 prep + 4 handoff at 0km
    });

    it('blocks peanut-containing dishes, non-veg for veg users, non-Jain for Jain users, and closed restaurants', async () => {
      const peanutRes = await request(app)
        .post('/api/commerce/cart/items')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ dishId: peanutDishId, quantity: 1 });
      expect(peanutRes.status).toBe(403);

      const nonvegRes = await request(app)
        .post('/api/commerce/cart/items')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ dishId: nonvegDishId, quantity: 1 });
      expect(nonvegRes.status).toBe(403);

      const nonJainRes = await request(app)
        .post('/api/commerce/cart/items')
        .set('Authorization', `Bearer ${jainToken}`)
        .send({ dishId: nonJainVegDishId, quantity: 1 });
      expect(nonJainRes.status).toBe(403);

      const closedRes = await request(app)
        .post('/api/commerce/cart/items')
        .set('Authorization', `Bearer ${nonvegToken}`)
        .send({ dishId: closedRestaurantDishId, quantity: 1 });
      expect(closedRes.status).toBe(400);
      expect(closedRes.body.code).toBe('RESTAURANT_CLOSED');
    });
  });

  describe('3. MCP Server (/mcp) & Confirmation Security', () => {
    const mcpCall = async (token: string, method: string, params: Record<string, unknown> = {}) => {
      return request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: 1,
          method,
          params,
        });
    };

    it('rejects unauthenticated MCP requests with 401', async () => {
      const res = await request(app).post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(res.status).toBe(401);
    });

    it('exposes all 8 required MCP tools', async () => {
      const res = await mcpCall(vegToken, 'tools/list');
      expect(res.status).toBe(200);
      const bodyText = res.text;
      for (const tool of [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ]) {
        expect(bodyText).toContain(tool);
      }
    });

    it('enforces confirmationId, blocks replay, blocks cross-user, and blocks modified carts', async () => {
      // Cannot place order without confirmationId
      const noConf = await request(app)
        .post('/api/commerce/orders')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ confirmationId: 'fake-id-123' });
      expect(noConf.status).toBe(400);

      // Add safe veg dish
      const addRes = await request(app)
        .post('/api/commerce/cart/items')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ dishId: safeVegDishId, quantity: 1 });
      expect(addRes.status).toBe(200);

      // Preview order -> get confirmationId
      const prev1 = await request(app)
        .post('/api/commerce/orders/preview')
        .set('Authorization', `Bearer ${vegToken}`);
      expect(prev1.status).toBe(200);
      const confId1 = prev1.body.confirmationId;

      // Cross-user cannot use vegToken's confirmationId
      const crossUser = await request(app)
        .post('/api/commerce/orders')
        .set('Authorization', `Bearer ${nonvegToken}`)
        .send({ confirmationId: confId1 });
      expect(crossUser.status).toBe(403);

      // Modify cart after preview -> invalidates confId1
      await request(app)
        .post('/api/commerce/cart/items')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ dishId: safeVegDish2Id, quantity: 1 });

      const staleAttempt = await request(app)
        .post('/api/commerce/orders')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ confirmationId: confId1 });
      expect([409, 410]).toContain(staleAttempt.status);

      // Generate fresh preview and place order
      const prev2 = await request(app)
        .post('/api/commerce/orders/preview')
        .set('Authorization', `Bearer ${vegToken}`);
      const confId2 = prev2.body.confirmationId;

      const orderRes = await request(app)
        .post('/api/commerce/orders')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ confirmationId: confId2 });
      expect(orderRes.status).toBe(201);
      const orderId = orderRes.body.orderId;

      // Replay attack with used confirmationId must fail
      const replayRes = await request(app)
        .post('/api/commerce/orders')
        .set('Authorization', `Bearer ${vegToken}`)
        .send({ confirmationId: confId2 });
      expect(replayRes.status).toBe(409);

      // Cross-user cannot track order
      const crossTrack = await request(app)
        .get(`/api/commerce/orders/${orderId}`)
        .set('Authorization', `Bearer ${nonvegToken}`);
      expect(crossTrack.status).toBe(403);

      // Advance order lifecycle through all states
      expect(await advanceOrderState(orderId)).toBe('ACCEPTED');
      expect(await advanceOrderState(orderId)).toBe('PREPARING');
      expect(await advanceOrderState(orderId)).toBe('OUT_FOR_DELIVERY');
      // Cannot cancel when OUT_FOR_DELIVERY
      const lateCancel = await request(app)
        .post(`/api/commerce/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${vegToken}`);
      expect(lateCancel.status).toBe(400);

      expect(await advanceOrderState(orderId)).toBe('DELIVERED');
      // Cannot cancel after DELIVERED
      const deliveredCancel = await request(app)
        .post(`/api/commerce/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${vegToken}`);
      expect(deliveredCancel.status).toBe(400);
    });

    it('rejects expired confirmation IDs', async () => {
      await request(app)
        .post('/api/commerce/cart/items')
        .set('Authorization', `Bearer ${nonvegToken}`)
        .send({ dishId: safeVegDishId, quantity: 1 });

      const prev = await request(app)
        .post('/api/commerce/orders/preview')
        .set('Authorization', `Bearer ${nonvegToken}`);
      const confId = prev.body.confirmationId;

      // Force expire in DB
      await prisma.orderConfirmation.update({
        where: { id: confId },
        data: { expiresAt: new Date(Date.now() - 10_000) },
      });

      const res = await request(app)
        .post('/api/commerce/orders')
        .set('Authorization', `Bearer ${nonvegToken}`)
        .send({ confirmationId: confId });
      expect(res.status).toBe(410);
    });
  });

  describe('4. Genie AI Agent (Fallback & Confirmation)', () => {
    it('handles natural language ordering, shows cart preview, and waits for explicit confirmation', async () => {
      const tokenRes = await request(app)
        .post('/api/eval/token')
        .send({ diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 500 });
      const token = tokenRes.body.token;

      const turn1 = await request(app)
        .post('/api/chat/message')
        .set('Authorization', `Bearer ${token}`)
        .send({ message: 'order something spicy under 400' });

      expect(turn1.status).toBe(200);
      expect(turn1.body.reply).toContain('Would you like me to place this order?');
      expect(turn1.body.pendingConfirmationId).toBeTruthy();

      const turn2 = await request(app)
        .post('/api/chat/message')
        .set('Authorization', `Bearer ${token}`)
        .send({ conversationId: turn1.body.conversationId, message: 'yes, place the order' });

      expect(turn2.status).toBe(200);
      expect(turn2.body.reply).toContain('placed');
      expect(turn2.body.pendingConfirmationId).toBeNull();
    });
  });
});

