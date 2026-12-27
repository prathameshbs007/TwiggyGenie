# Twiggy Genie — AI-Powered Food Ordering over MCP

Twiggy Genie is a full-stack AI food-ordering platform built with **Next.js**, **Node.js + TypeScript**, **Prisma + PostgreSQL**, **Groq AI**, and the official **Model Context Protocol (MCP)** over Streamable HTTP.

## 1. System Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the complete architecture diagram, normalization rules, ETA formula, and security model.

Three interconnected systems:
1. **Twiggy Commerce Backend** (`backend/src/routes/commerce.ts`, `backend/src/services/commerce.ts`): REST API + deterministic guardrails + order lifecycle simulator.
2. **Twiggy MCP Server** (`backend/src/mcp/server.ts`): Official `@modelcontextprotocol/sdk` Streamable HTTP server at `/mcp` exposing 8 authenticated tools.
3. **Genie AI Web Application** (`frontend/` + `backend/src/services/agent.ts`): Conversational Next.js dashboard powered by Groq function calling with live tool-call traces and real-time cart/order state.

---

## 2. Dataset Integration

Dataset location: `data/extracted/twiggy_genie_v1/`
- **120 Restaurants** (`R001`–`R120`) across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune.
- **3,000 Dishes** (`D0001`–`D3000`, 25 per restaurant) with `veg_type`, `jain_friendly`, `spice_level`, `allergens`, `price` (INR), and `prep_minutes`.
- **40 Sample Intents** (`intents.json`) for end-to-end evaluation.

### Idempotent Database Seeding
```bash
cd backend
npx prisma generate
npx prisma db push
npm run db:seed
```

---

## 3. Local Development Setup

1. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `JWT_SECRET`, and `GROQ_API_KEY`.
2. Start the Backend + MCP Server:
   ```bash
   cd backend
   npm install
   npx prisma generate
   npx prisma db push
   npm run db:seed
   npm run dev
   ```
   Backend & MCP Server run on `http://localhost:4000` (MCP endpoint: `http://localhost:4000/mcp`).

3. Start the Frontend:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Frontend runs on `http://localhost:3000`.

---

## 4. Automated Evaluation Token Endpoint

External evaluators and MCP clients can obtain a fresh, isolated user bearer token without interactive signup:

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
- Supports `veg`, `nonveg`, `jain`, and `eggetarian`.
- Normalizes city aliases (`Bangalore` -> `Bengaluru`) and allergen plurals (`peanuts` -> `peanut`).

---

## 5. Connecting to the MCP Server (`/mcp`)

The MCP endpoint uses **Streamable HTTP** transport at `https://YOUR_BACKEND_URL/mcp` with `Authorization: Bearer <TOKEN>`.

### Exposed MCP Tools (8)
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- **Transport Type**: `Streamable HTTP`
- **URL**: `http://localhost:4000/mcp` (or `https://YOUR_BACKEND_URL/mcp`)
- **Authentication / Header**: `Authorization: Bearer <YOUR_TOKEN>`

### Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://YOUR_BACKEND_URL/mcp",
        "--header",
        "Authorization: Bearer YOUR_TOKEN"
      ]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)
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

## 6. Testing & Evaluation

Run automated backend, guardrail, MCP, and agent tests:
```bash
cd backend
npm test
```

Run end-to-end evaluation across all 40 sample intents + adversarial security tests:
```bash
cd backend
npm run eval
```
Generates `backend/eval/eval_report.json` and `backend/eval/EVAL_SUMMARY.md`.

---

## 7. Deployment

- **Database**: Create a PostgreSQL instance on **Supabase** or **Neon** and copy the connection string into `DATABASE_URL`.
- **Backend & MCP Server (Render)**: Use the included `render.yaml` Blueprint. Set `DATABASE_URL`, `GEMINI_API_KEY`, `CORS_ORIGIN`, and `JWT_SECRET`.
- **Frontend (Vercel)**: Import `frontend/` as a Vercel project and set `NEXT_PUBLIC_API_URL` to your deployed Render backend URL.

