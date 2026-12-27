import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../db/client.js';
import { signToken } from '../middleware/auth.js';
import {
  CITY_COORDINATES,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from '../services/guardrails.js';

const router = Router();

const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'nonveg', 'jain', 'eggetarian']).optional().default('veg'),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().optional().default('Bengaluru'),
  budget: z.number().int().min(50).max(50000).optional().default(500),
});

/**
 * Automated Evaluation Token Endpoint
 * POST /api/eval/token
 * Creates a fresh isolated user per request and returns a valid Bearer JWT.
 */
router.post('/token', async (req: Request, res: Response) => {
  const parsed = evalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid eval token payload', details: parsed.error.flatten() });
    return;
  }

  const { diet, allergens, city, budget } = parsed.data;
  const normalizedCity = normalizeCity(city);
  const coords = CITY_COORDINATES[normalizedCity] || CITY_COORDINATES.Bengaluru;
  const suffix = crypto.randomBytes(8).toString('hex');
  const email = `eval_${suffix}@twiggy-eval.local`;
  const passwordHash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 6);

  const user = await prisma.user.create({
    data: {
      name: `Eval User ${suffix.slice(0, 6)}`,
      email,
      passwordHash,
      address: `${normalizedCity} Eval Address`,
      city: normalizedCity,
      lat: coords.lat,
      lng: coords.lng,
      diet: normalizeDiet(diet),
      allergens: normalizeAllergens(allergens) as unknown as object,
      defaultBudget: budget,
      isEvalUser: true,
    },
  });

  const token = signToken({ userId: user.id, email: user.email });
  res.json({ token });
});

export default router;

