import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../db/client.js';
import { AuthenticatedRequest, requireAuth, signToken } from '../middleware/auth.js';
import {
  CITY_COORDINATES,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from '../services/guardrails.js';

const router = Router();

const signupSchema = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email(),
  password: z.string().min(6).max(100),
  address: z.string().optional().default(''),
  city: z.string().optional().default('Bengaluru'),
  diet: z.string().optional().default('veg'),
  allergens: z.array(z.string()).optional().default([]),
  defaultBudget: z.number().int().min(50).max(50000).optional().default(500),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileUpdateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  address: z.string().max(300).optional(),
  city: z.string().min(1).max(100).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().int().min(50).max(50000).optional(),
});

function formatUser(user: {
  id: string;
  name: string;
  email: string;
  address: string;
  city: string;
  diet: string;
  allergens: unknown;
  defaultBudget: number;
  createdAt: Date;
}) {
  const allergens = Array.isArray(user.allergens)
    ? user.allergens
    : typeof user.allergens === 'string'
      ? JSON.parse(user.allergens)
      : [];
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    address: user.address,
    city: user.city,
    diet: user.diet,
    allergens,
    defaultBudget: user.defaultBudget,
    createdAt: user.createdAt.toISOString(),
  };
}

router.post('/signup', async (req, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid signup payload', details: parsed.error.flatten() });
    return;
  }

  const { name, email, password, address, city, diet, allergens, defaultBudget } = parsed.data;
  const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const normalizedCity = normalizeCity(city);
  const coords = CITY_COORDINATES[normalizedCity] || CITY_COORDINATES.Bengaluru;
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.user.create({
    data: {
      name: name.trim(),
      email: email.toLowerCase().trim(),
      passwordHash,
      address: address.trim() || `${normalizedCity}, India`,
      city: normalizedCity,
      lat: coords.lat,
      lng: coords.lng,
      diet: normalizeDiet(diet),
      allergens: normalizeAllergens(allergens) as unknown as object,
      defaultBudget,
    },
  });

  const token = signToken({ userId: user.id, email: user.email });
  res.status(201).json({ token, user: formatUser(user) });
});

router.post('/login', async (req, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid login payload', details: parsed.error.flatten() });
    return;
  }

  const { email, password } = parsed.data;
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  if (!user) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const token = signToken({ userId: user.id, email: user.email });
  res.json({ token, user: formatUser(user) });
});

router.post('/logout', requireAuth, (_req, res: Response) => {
  // Stateless JWT logout acknowledgement; client clears token
  res.json({ message: 'Logged out successfully' });
});

router.get('/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  res.json({ user: formatUser(user) });
});

router.put('/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update', details: parsed.error.flatten() });
    return;
  }

  const data: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) data.name = parsed.data.name.trim();
  if (parsed.data.address !== undefined) data.address = parsed.data.address.trim();
  if (parsed.data.city !== undefined) {
    const nc = normalizeCity(parsed.data.city);
    data.city = nc;
    const coords = CITY_COORDINATES[nc];
    if (coords) {
      data.lat = coords.lat;
      data.lng = coords.lng;
    }
  }
  if (parsed.data.diet !== undefined) data.diet = normalizeDiet(parsed.data.diet);
  if (parsed.data.allergens !== undefined) {
    data.allergens = normalizeAllergens(parsed.data.allergens) as unknown as object;
  }
  if (parsed.data.defaultBudget !== undefined) data.defaultBudget = parsed.data.defaultBudget;

  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data,
  });

  res.json({ user: formatUser(updated) });
});

export default router;

