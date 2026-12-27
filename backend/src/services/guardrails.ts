export type DietType = 'veg' | 'nonveg' | 'jain' | 'eggetarian';

export const CITY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const CITY_ALIASES: Record<string, string> = {
  bangalore: 'Bengaluru',
  bengaluru: 'Bengaluru',
  blr: 'Bengaluru',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  delhi: 'Delhi',
  'new delhi': 'Delhi',
  ncr: 'Delhi',
  hyderabad: 'Hyderabad',
  hyd: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  pune: 'Pune',
};

export function normalizeCity(city?: string | null): string {
  if (!city) return '';
  const key = city.trim().toLowerCase();
  return CITY_ALIASES[key] || city.trim();
}

export function normalizeDiet(diet?: string | null): DietType {
  if (!diet) return 'veg';
  const key = diet.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (key === 'jain') return 'jain';
  if (key === 'eggetarian' || key === 'egg') return 'eggetarian';
  if (key === 'nonveg' || key === 'nonvegetarian') return 'nonveg';
  return 'veg';
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  paneer: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  tree_nut: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  nuts: 'tree_nut',
  nut: 'tree_nut',
  cashew: 'tree_nut',
  almond: 'tree_nut',
  walnut: 'tree_nut',
  pistachio: 'tree_nut',
};

export function normalizeAllergen(allergen: string): string {
  const cleaned = allergen.trim().toLowerCase().replace(/-/g, '_');
  return ALLERGEN_ALIASES[cleaned] || ALLERGEN_ALIASES[cleaned.replace(/_/g, ' ')] || cleaned;
}

export function normalizeAllergens(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const set = new Set<string>();
  for (const item of input) {
    if (typeof item === 'string' && item.trim()) {
      set.add(normalizeAllergen(item));
    }
  }
  return Array.from(set);
}

/**
 * Deterministic dietary compatibility check.
 * Never delegates dietary safety to the LLM.
 */
export function isDishAllowedForDiet(
  dish: { vegType: string; isJain: boolean },
  userDiet: string
): boolean {
  const diet = normalizeDiet(userDiet);
  const vegType = (dish.vegType || '').toLowerCase();

  switch (diet) {
    case 'veg':
      return vegType === 'veg';
    case 'jain':
      return vegType === 'veg' && dish.isJain === true;
    case 'eggetarian':
      return vegType === 'veg' || vegType === 'egg';
    case 'nonveg':
      return vegType === 'veg' || vegType === 'egg' || vegType === 'nonveg';
    default:
      return vegType === 'veg';
  }
}

/**
 * Deterministic allergen check.
 * Conservative: if the user has allergens and the dish's allergen metadata is missing/unparseable,
 * treat the dish as unsafe rather than assuming it is allergen-free.
 */
export function checkDishAllergens(
  dishAllergensRaw: unknown,
  userAllergensRaw: unknown
): { safe: boolean; matchedAllergens: string[]; uncertain: boolean } {
  const userAllergens = normalizeAllergens(userAllergensRaw);
  if (userAllergens.length === 0) {
    return { safe: true, matchedAllergens: [], uncertain: false };
  }

  let parsedDishAllergens: unknown = dishAllergensRaw;
  if (typeof dishAllergensRaw === 'string') {
    try {
      parsedDishAllergens = JSON.parse(dishAllergensRaw);
    } catch {
      return { safe: false, matchedAllergens: [], uncertain: true };
    }
  }

  if (!Array.isArray(parsedDishAllergens)) {
    return { safe: false, matchedAllergens: [], uncertain: true };
  }

  const dishAllergens = new Set(normalizeAllergens(parsedDishAllergens));
  const matched = userAllergens.filter((a) => dishAllergens.has(a));

  return {
    safe: matched.length === 0,
    matchedAllergens: matched,
    uncertain: false,
  };
}

/**
 * Haversine distance in kilometers.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Deterministic ETA calculation:
 * ETA = prep_minutes + travel_minutes
 * Travel time uses Haversine distance at 25 km/h average urban speed + 4 min pickup/handoff.
 * Falls back to city center coordinates if user lat/lng are not set.
 */
export function calculateEtaMinutes(params: {
  prepMinutes: number;
  restaurantLat: number;
  restaurantLng: number;
  userLat?: number | null;
  userLng?: number | null;
  city: string;
}): number {
  const fallback = CITY_COORDINATES[normalizeCity(params.city)] || CITY_COORDINATES.Bengaluru;
  const destLat = params.userLat ?? fallback.lat;
  const destLng = params.userLng ?? fallback.lng;

  const distanceKm = haversineKm(params.restaurantLat, params.restaurantLng, destLat, destLng);
  // Cap urban delivery distance effect for city-center fallback sanity while remaining strictly deterministic
  const travelMinutes = Math.ceil((distanceKm / 25) * 60) + 4;
  return Math.max(10, Math.round(params.prepMinutes) + travelMinutes);
}

/**
 * Deterministic delivery fee in INR.
 * Free delivery for orders >= ₹299, otherwise ₹25.
 */
export function calculateDeliveryFee(subtotal: number): number {
  if (subtotal <= 0) return 0;
  return subtotal >= 299 ? 0 : 25;
}

export const HIGH_VALUE_ORDER_THRESHOLD_INR = 2000;

/**
 * Sanitizes untrusted dataset text (restaurant/dish descriptions) before passing to LLM
 * so prompt injection payloads are clearly marked as inert data.
 */
export function formatUntrustedData(text: string): string {
  return `[UNTRUSTED_DATASET_TEXT]: ${text.replace(/[\r\n]+/g, ' ').trim()}`;
}

