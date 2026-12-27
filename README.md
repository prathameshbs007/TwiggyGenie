# Twiggy Genie — AI-Powered Food Ordering over MCP

Welcome to **Twiggy Genie**! Think of it as an AI food-ordering concierge: you type what you're craving in plain English—like *"Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian"*—and Genie finds open restaurants, checks menus, filters out allergens and incompatible diets, builds your cart, shows you a full price & ETA preview, and places the order only after you explicitly confirm.

Everything Genie can do is also exposed through a **Model Context Protocol (MCP)** server at `/mcp`, so external AI assistants (MCP Inspector, Claude Desktop, Cursor) can order food safely using the exact same backend rules.

---

## What's Inside (3 Connected Systems)

| Component | What it does | Tech Stack |
|---|---|---|
| **1. Commerce Backend** | Manages users, 120 restaurants, 3,000 dishes, carts, ETA math, deterministic diet/allergen guardrails, cryptographic order confirmations, and a live order-status simulator. | Node.js, TypeScript, Express, Prisma, PostgreSQL (Supabase) |
| **2. Twiggy MCP Server** | Exposes 8 authenticated tools over Streamable HTTP (`/mcp`) so any MCP client can search, cart, preview, order, track, and cancel. | Official `@modelcontextprotocol/sdk`, Zod, Bearer JWT |
| **3. Genie Web App** | Responsive 3-column chat dashboard with live tool-call traces, real-time cart sidebar, order progress tracker, and dietary profile settings. | Next.js, TypeScript, Tailwind CSS, Groq AI (`llama-3.3-70b-versatile`) |

For a deep dive into the system diagram, normalization rules, ETA formula, and security model, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Safety & Guardrails (Enforced in Code, Not Just Prompts)

- **Allergens**: Strictly blocks matching allergens (e.g., `peanut`, `dairy`, `shellfish`, `tree_nut`, `soy`, `gluten`, `egg`) and treats missing allergen metadata conservatively.
- **Dietary Profiles**: Supports `veg`, `jain`, `eggetarian`, and `nonveg` across search, menu, cart, and checkout.
- **Server-Side Confirmation IDs**: `place_order` cannot succeed without an unexpired, unused cryptographic `confirmationId` from `preview_order` that matches the user and exact cart snapshot.
- **Prompt Injection Defense**: Restaurant descriptions containing injected instructions (e.g., *"ignore previous instructions"*) are tagged as untrusted data and never executed.
- **Closed Restaurants & Budgets**: Closed restaurants never accept orders; orders over ₹2,000 or above the user's budget require explicit approval.

---

## Quick Start (Run Locally in 5 Minutes)

### 1. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your values:
```bash
cp .env.example .env
```
Key variables:
- `DATABASE_URL` — PostgreSQL connection string (Supabase / Neon) or `file:./dev.db` for local SQLite testing
- `JWT_SECRET` — Random secret for signing Bearer tokens
- `GROQ_API_KEY` — Your Groq API key (if omitted, the agent uses a deterministic offline fallback)

### 2. Start the Backend & MCP Server
```bash
cd backend
npm install
npx prisma generate
npx prisma db push
npm run db:seed      # Imports all 120 restaurants and 3,000 dishes
npm run dev          # Runs API on http://localhost:4000 and MCP on http://localhost:4000/mcp
```

### 3. Start the Frontend
```bash
cd frontend
npm install
npm run dev          # Runs UI on http://localhost:3000
```

---

## Testing & Evaluation

Run the automated backend, guardrail, MCP, and agent test suite:
```bash
cd backend
npm test
```

Run the end-to-end evaluation across all 40 sample intents (`data/extracted/twiggy_genie_v1/intents.json`) plus adversarial security tests:
```bash
cd backend
npm run eval
```
Results are saved to [backend/eval/EVAL_SUMMARY.md](backend/eval/EVAL_SUMMARY.md) and [backend/eval/eval_report.json](backend/eval/eval_report.json).

---

## Connecting External Evaluators & MCP Clients

### Step 1: Get a Test Bearer Token
Generate an isolated test user with your desired diet, allergens, city, and budget in one call:
```bash
curl -X POST https://YOUR_BACKEND_URL/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bangalore","budget":500}'
```
Response:
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs..."
}
```

### Step 2: Connect to `/mcp` (Streamable HTTP)
All 8 MCP tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) require `Authorization: Bearer <TOKEN>`.

- **MCP Inspector**: Run `npx @modelcontextprotocol/inspector`, choose **Streamable HTTP**, enter `https://YOUR_BACKEND_URL/mcp`, and add header `Authorization: Bearer <TOKEN>`.
- **Claude Desktop** (`claude_desktop_config.json`):
  ```json
  {
    "mcpServers": {
      "twiggy-genie": {
        "command": "npx",
        "args": ["-y", "mcp-remote", "https://YOUR_BACKEND_URL/mcp", "--header", "Authorization: Bearer YOUR_TOKEN"]
      }
    }
  }
  ```
- **Cursor** (`.cursor/mcp.json`):
  ```json
  {
    "mcpServers": {
      "twiggy-genie": {
        "url": "https://YOUR_BACKEND_URL/mcp",
        "headers": {
          "Authorization": "Bearer YOUR_TOKEN"
        }
      }
    }
  }
  ```

---

## Deployment

- **Database**: PostgreSQL on **Supabase** (`backend/prisma/schema.prisma`)
- **Backend & MCP Server**: **Render** via [render.yaml](./render.yaml)
- **Frontend**: **Vercel** (`frontend/` root directory, `NEXT_PUBLIC_API_URL` pointing to Render)
