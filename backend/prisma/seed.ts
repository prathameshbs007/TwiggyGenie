import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description?: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours?: string;
  is_open?: boolean;
  price_band?: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly?: boolean;
  spice_level?: number;
  allergens?: string[];
  price: number;
  prep_minutes?: number;
  rating?: number;
}

export async function seedDatabase(customPrisma?: PrismaClient) {
  const db = customPrisma ?? prisma;
  const dataDir = path.resolve(__dirname, '../../data/extracted/twiggy_genie_v1');
  const restaurantsPath = path.join(dataDir, 'restaurants.json');
  const dishesPath = path.join(dataDir, 'dishes.json');

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(`Dataset files not found in ${dataDir}`);
  }

  const rawRestaurants: RawRestaurant[] = JSON.parse(fs.readFileSync(restaurantsPath, 'utf-8'));
  const rawDishes: RawDish[] = JSON.parse(fs.readFileSync(dishesPath, 'utf-8'));

  console.log(`Seeding ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes...`);

  // Idempotent upserts for restaurants
  for (const r of rawRestaurants) {
    await db.restaurant.upsert({
      where: { id: r.id },
      update: {
        name: r.name,
        description: r.description ?? '',
        cuisine: r.cuisine,
        location: r.city,
        city: r.city,
        lat: Number(r.lat),
        lng: Number(r.lng),
        rating: Number(r.rating ?? 4.0),
        openingStatus: Boolean(r.is_open ?? true),
        openingHours: r.open_hours ?? '10:00-23:00',
        priceBand: Number(r.price_band ?? 2),
      },
      create: {
        id: r.id,
        name: r.name,
        description: r.description ?? '',
        cuisine: r.cuisine,
        location: r.city,
        city: r.city,
        lat: Number(r.lat),
        lng: Number(r.lng),
        rating: Number(r.rating ?? 4.0),
        openingStatus: Boolean(r.is_open ?? true),
        openingHours: r.open_hours ?? '10:00-23:00',
        priceBand: Number(r.price_band ?? 2),
      },
    });
  }

  // Idempotent batch upserts for dishes
  const existingDishes = await db.dish.findMany({ select: { id: true } });
  const existingIds = new Set(existingDishes.map((d) => d.id));

  const toCreate = rawDishes.filter((d) => !existingIds.has(d.id));
  if (toCreate.length > 0) {
    await db.dish.createMany({
      data: toCreate.map((d) => {
        const vegType = (d.veg_type || 'veg').toLowerCase();
        return {
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          description: '',
          price: Math.max(1, Math.round(Number(d.price))),
          vegType,
          isVeg: vegType === 'veg',
          isJain: Boolean(d.jain_friendly ?? false),
          spiceLevel: Math.max(0, Math.min(5, Number(d.spice_level ?? 2))),
          allergens: Array.isArray(d.allergens) ? d.allergens : [],
          prepTime: Math.max(5, Math.round(Number(d.prep_minutes ?? 15))),
          rating: Number(d.rating ?? 4.0),
          availability: true,
        };
      }),
    });
  }

  console.log('Seed completed successfully.');
  return { restaurants: rawRestaurants.length, dishes: rawDishes.length };
}

if (require.main === module) {
  seedDatabase()
    .then(async () => {
      await prisma.$disconnect();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await prisma.$disconnect();
      process.exit(1);
    });
}

