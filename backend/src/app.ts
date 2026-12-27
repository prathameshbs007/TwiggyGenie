import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import authRoutes from './routes/auth.js';
import evalRoutes from './routes/eval.js';
import commerceRoutes from './routes/commerce.js';
import chatRoutes from './routes/chat.js';
import { handleMcpRequest } from './mcp/server.js';

export function createApp() {
  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: env.corsOrigin === '*' ? true : env.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'twiggy-genie-backend', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/eval', evalRoutes);
  app.use('/api/commerce', commerceRoutes);
  app.use('/api/chat', chatRoutes);

  // Official MCP Streamable HTTP endpoint
  app.post('/mcp', handleMcpRequest);
  app.get('/mcp', handleMcpRequest);
  app.delete('/mcp', handleMcpRequest);

  return app;
}

