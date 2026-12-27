import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../db/client.js';

export interface JwtPayload {
  userId: string;
  email: string;
}

export interface AuthenticatedRequest extends Request {
  user?: {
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
  };
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, env.jwtSecret) as JwtPayload;
}

export async function loadUserFromToken(token: string) {
  const decoded = verifyToken(token);
  const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
  if (!user) {
    throw new Error('User not found');
  }
  const allergens = Array.isArray(user.allergens)
    ? (user.allergens as string[])
    : typeof user.allergens === 'string'
      ? JSON.parse(user.allergens)
      : [];
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens,
    defaultBudget: user.defaultBudget,
  };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid Authorization Bearer token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  try {
    req.user = await loadUserFromToken(token);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired bearer token' });
  }
}

