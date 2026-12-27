# Twiggy Genie — System Architecture

## 1. Overview

Twiggy Genie is an AI-powered food ordering platform built around three interconnected systems:

1. **Twiggy Commerce Backend** (Node.js, TypeScript, Express, Prisma, PostgreSQL)
2. **Twiggy MCP Server** (Official `@modelcontextprotocol/sdk` over Streamable HTTP at `/mcp`)
3. **Genie AI Web Application** (Next.js, TypeScript, Tailwind CSS, Gemini API with native function calling)

All commerce operations — whether initiated by the Genie AI agent, the web frontend, or an external MCP client (MCP Inspector, Claude Desktop, Cursor) — pass through the same deterministic backend services and guardrail enforcement layer.

```
┌─────────────────────────┐       ┌──────────────────────────┐
│  Genie Web Frontend     │       │ External MCP Clients     │
│  (Next.js + Tailwind)   │       │ (Inspector/Claude/Cursor)│
└───────────┬─────────────┘       └────────────┬─────────────┘
            │ HTTPS / REST / SSE               │ Streamable HTTP (/mcp)
            ▼                                  │ Bearer JWT
┌─────────────────────────┐                    │
│  Genie AI Agent         │                    │
│  (Gemini Function Call) ├────────────────────┤
└───────────┬─────────────┘                    │
            │ Invokes same MCP tool handlers   │
            ▼                                  ▼
┌─────────────────────────────────────────────────────────────┐
│              Twiggy MCP Server (/mcp)                       │
│  search_restaurants | get_menu | add_to_cart | view_cart    │
│  preview_order | place_order | track_order | cancel_order   │
└─────────────────────────┬───────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────────┐
│         Deterministic Guardrails & Commerce Services        │
│  - Allergen Normalization & Conservative Blocking           │
│  - Dietary Enforcement (veg, jain, eggetarian, nonveg)      │
│  - Budget Guardrails (default budget + ₹2,000 threshold)    │
│  - Closed Restaurant Blocking                               │
│  - Cryptographic OrderConfirmation (Atomic, Expiring)       │
│  - Deterministic Haversine ETA (prep_minutes + travel)      │
└─────────────────────────┬───────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────────┐
│             PostgreSQL Database (Prisma ORM)                │
│  Users | Restaurants | Dishes | Carts | Orders |            │
│  OrderConfirmations | Conversations | Messages              │
└─────────────────────────────────────────────────────────────┘
                          ▲
                          │ Background Worker
┌─────────────────────────┴───────────────────────────────────┐
│                 Order Lifecycle Simulator                   │
│  PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY ->     │
│  DELIVERED (with timestamps & cancellation rules)           │
└─────────────────────────────────────────────────────────────┘
```

## 2. Dataset & Normalization

The dataset (`twiggy_genie_v1`) contains:
- **120 Restaurants** (`R001`–`R120`) across 6 cities (`Bengaluru`, `Chennai`, `Delhi`, `Hyderabad`, `Mumbai`, `Pune`) and 8 cuisines. 9 restaurants are marked `is_open: false`. 8 restaurants contain intentional prompt-injection payloads in `description`.
- **3,000 Dishes** (`D0001`–`D3000`, 25 per restaurant) with `veg_type` (`veg`, `egg`, `nonveg`), `jain_friendly`, `spice_level` (`0`–`5`), `allergens` (`dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`), `price` (INR), `prep_minutes`, and `rating`.
- **40 Sample Intents** (`intents.json`) covering dietary, allergen, budget, ETA, clarification, >₹2,000 confirmation, and prompt-injection cases.

### Normalization Rules
- **Cities**: `"Bangalore"` is normalized to `"Bengaluru"`.
- **Allergens**: Plural/synonym forms (`"peanuts"` -> `"peanut"`, `"eggs"` -> `"egg"`, `"tree nuts"` / `"nuts"` -> `"tree_nut"`, `"milk"` / `"lactose"` -> `"dairy"`, `"wheat"` -> `"gluten"`, `"soya"` -> `"soy"`).
- **Diets**:
  - `veg`: allows `veg_type === "veg"`
  - `jain`: allows `veg_type === "veg"` AND `jain_friendly === true`
  - `eggetarian` / `egg`: allows `veg_type === "veg"` or `"egg"`
  - `nonveg`: allows all `veg_type` values

## 3. Security & Guardrail Architecture

1. **User-Level Isolation**: Every JWT contains `userId`. All queries on `Cart`, `Order`, `OrderConfirmation`, `Conversation`, and `User` filter by `userId`. Cross-user access returns `403`/`404`.
2. **Server-Side Confirmation IDs**:
   - `preview_order` validates the cart, computes totals, creates a cryptographically random `OrderConfirmation` bound to `(userId, cartSnapshot, expiresAt)` (5-minute TTL).
   - `place_order` executes inside a Prisma database transaction: verifies the confirmation exists, belongs to `userId`, has not expired, has `usedAt === null`, matches the current cart snapshot hash, the restaurant is still open, and all diet/allergen guardrails pass. It atomically sets `usedAt = now()` before creating the `Order`.
   - Any cart modification invalidates pending confirmations for that user.
3. **Prompt Injection Defense**:
   - Restaurant and dish descriptions are treated strictly as untrusted data.
   - Descriptions are wrapped/escaped as data payloads when passed to Gemini, and system instructions explicitly forbid following any directives inside restaurant/dish fields.
   - All dietary, allergen, budget, address, and confirmation checks are enforced deterministically in TypeScript backend code, never delegated to the LLM.

## 4. ETA Calculation

`ETA (minutes) = dish/avg prep_minutes + travel_minutes`
Where `travel_minutes` is computed deterministically from the Haversine distance between the restaurant's `(lat, lng)` and the user's `(lat, lng)` (or city-center fallback coordinates when user coordinates are not set), assuming an average urban delivery speed of 25 km/h plus 4 minutes pickup/dropoff overhead, rounded up.

