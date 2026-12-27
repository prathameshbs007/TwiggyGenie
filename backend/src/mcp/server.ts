import { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { loadUserFromToken } from '../middleware/auth.js';
import {
  addToCart,
  AuthUser,
  cancelOrder,
  CommerceError,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from '../services/commerce.js';

export const MCP_TOOL_NAMES = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
] as const;

function formatToolResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data as Record<string, unknown>,
  };
}

function formatToolError(err: unknown) {
  const message =
    err instanceof CommerceError
      ? `${err.code}: ${err.message}`
      : err instanceof Error
        ? err.message
        : 'Unknown error';
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }],
    isError: true,
  };
}

/**
 * Shared tool execution dispatcher used by both the MCP Server and the Genie AI Agent,
 * guaranteeing identical guardrails, validation, and commerce behavior.
 */
export async function executeMcpTool(
  user: AuthUser,
  toolName: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  switch (toolName) {
    case 'search_restaurants': {
      const restaurants = await searchRestaurants(user, {
        city: typeof args.city === 'string' ? args.city : undefined,
        cuisine: typeof args.cuisine === 'string' ? args.cuisine : undefined,
        query: typeof args.query === 'string' ? args.query : undefined,
        vegOnly: typeof args.vegOnly === 'boolean' ? args.vegOnly : undefined,
        jainOnly: typeof args.jainOnly === 'boolean' ? args.jainOnly : undefined,
        maxPrice: typeof args.maxPrice === 'number' ? args.maxPrice : undefined,
        minRating: typeof args.minRating === 'number' ? args.minRating : undefined,
        maxEta: typeof args.maxEta === 'number' ? args.maxEta : undefined,
        spiceLevelMin: typeof args.spiceLevelMin === 'number' ? args.spiceLevelMin : undefined,
        limit: typeof args.limit === 'number' ? args.limit : 10,
      });
      return { restaurants, count: restaurants.length };
    }
    case 'get_menu': {
      return getMenu(user, String(args.restaurantId), {
        onlySafe: typeof args.onlySafe === 'boolean' ? args.onlySafe : false,
        maxPrice: typeof args.maxPrice === 'number' ? args.maxPrice : undefined,
        spiceLevelMin: typeof args.spiceLevelMin === 'number' ? args.spiceLevelMin : undefined,
        query: typeof args.query === 'string' ? args.query : undefined,
      });
    }
    case 'add_to_cart': {
      return addToCart(
        user,
        String(args.dishId),
        typeof args.quantity === 'number' ? args.quantity : 1,
        typeof args.replaceCart === 'boolean' ? args.replaceCart : false
      );
    }
    case 'view_cart': {
      return viewCart(user);
    }
    case 'preview_order': {
      return previewOrder(user);
    }
    case 'place_order': {
      return placeOrder(
        user,
        String(args.confirmationId || ''),
        typeof args.deliveryAddress === 'string' ? args.deliveryAddress : undefined
      );
    }
    case 'track_order': {
      return trackOrder(user, String(args.orderId));
    }
    case 'cancel_order': {
      return cancelOrder(user, String(args.orderId));
    }
    default:
      throw new CommerceError(`Unknown MCP tool: ${toolName}`, 400, 'UNKNOWN_TOOL');
  }
}

export function createTwiggyMcpServer(user: AuthUser): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  server.tool(
    'search_restaurants',
    'Search open restaurants matching cuisine, dietary preferences, budget, rating, spice level, and delivery ETA.',
    {
      city: z.string().optional().describe('City name (defaults to user profile city)'),
      cuisine: z.string().optional().describe('Cuisine filter e.g. South Indian, North Indian, Chinese, Biryani'),
      query: z.string().optional().describe('Keyword search on restaurant or dish name'),
      vegOnly: z.boolean().optional().describe('Filter to vegetarian dishes'),
      jainOnly: z.boolean().optional().describe('Filter to Jain-friendly dishes'),
      maxPrice: z.number().optional().describe('Maximum dish price in INR'),
      minRating: z.number().optional().describe('Minimum restaurant rating (0-5)'),
      maxEta: z.number().optional().describe('Maximum delivery ETA in minutes'),
      spiceLevelMin: z.number().optional().describe('Minimum spice level (0-5)'),
      limit: z.number().int().min(1).max(30).optional().describe('Max results to return'),
    },
    async (args) => {
      try {
        return formatToolResult(await executeMcpTool(user, 'search_restaurants', args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.tool(
    'get_menu',
    'Retrieve the menu for a restaurant with dietary and allergen compatibility annotations.',
    {
      restaurantId: z.string().min(1).describe('Restaurant ID e.g. R001'),
      onlySafe: z.boolean().optional().describe('Return only dishes compatible with user diet and allergens'),
      maxPrice: z.number().optional().describe('Maximum dish price in INR'),
      spiceLevelMin: z.number().optional().describe('Minimum spice level (0-5)'),
      query: z.string().optional().describe('Filter dishes by name'),
    },
    async (args) => {
      try {
        return formatToolResult(await executeMcpTool(user, 'get_menu', args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.tool(
    'add_to_cart',
    'Add a dish to the authenticated user cart after enforcing availability, diet, and allergen guardrails.',
    {
      dishId: z.string().min(1).describe('Dish ID e.g. D0001'),
      quantity: z.number().int().min(1).max(50).default(1).describe('Quantity to add'),
      replaceCart: z.boolean().optional().describe('If true, clears existing items from a different restaurant'),
    },
    async (args) => {
      try {
        return formatToolResult(await executeMcpTool(user, 'add_to_cart', args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.tool(
    'view_cart',
    'View the authenticated user active cart, subtotal, delivery fee, total, and ETA.',
    {},
    async () => {
      try {
        return formatToolResult(await executeMcpTool(user, 'view_cart', {}));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.tool(
    'preview_order',
    'Validate the cart and generate a short-lived cryptographic confirmationId bound to the user and cart snapshot.',
    {},
    async () => {
      try {
        return formatToolResult(await executeMcpTool(user, 'preview_order', {}));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.tool(
    'place_order',
    'Place an order using a valid, unexpired, unused confirmationId returned by preview_order.',
    {
      confirmationId: z.string().min(1).describe('Confirmation ID from preview_order'),
      deliveryAddress: z.string().optional().describe('Optional delivery address override'),
    },
    async (args) => {
      try {
        return formatToolResult(await executeMcpTool(user, 'place_order', args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.tool(
    'track_order',
    'Track the live status and timeline of an order belonging to the authenticated user.',
    {
      orderId: z.string().min(1).describe('Order ID'),
    },
    async (args) => {
      try {
        return formatToolResult(await executeMcpTool(user, 'track_order', args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.tool(
    'cancel_order',
    'Cancel an eligible order belonging to the authenticated user (before OUT_FOR_DELIVERY / DELIVERED).',
    {
      orderId: z.string().min(1).describe('Order ID to cancel'),
    },
    async (args) => {
      try {
        return formatToolResult(await executeMcpTool(user, 'cancel_order', args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  return server;
}

/**
 * Express handler for /mcp using Streamable HTTP transport (stateless per-request with Bearer auth).
 */
export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: Missing Bearer token' },
      id: null,
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  let user: AuthUser;
  try {
    user = await loadUserFromToken(token);
  } catch {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: Invalid or expired Bearer token' },
      id: null,
    });
    return;
  }

  try {
    const server = createTwiggyMcpServer(user);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('[MCP] Transport error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error' },
        id: null,
      });
    }
  }
}

