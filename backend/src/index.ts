import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db/client.js';
import { startOrderSimulator } from './services/simulator.js';

const app = createApp();

async function main() {
  await prisma.$connect();
  startOrderSimulator();

  app.listen(env.port, () => {
    console.log(`Twiggy Genie Backend + MCP Server listening on http://localhost:${env.port}`);
    console.log(`MCP endpoint: http://localhost:${env.port}/mcp`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

