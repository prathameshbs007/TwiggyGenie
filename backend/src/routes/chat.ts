import { Router, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../db/client.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { runGenieAgent } from '../services/agent.js';

const router = Router();
router.use(requireAuth);

const chatSchema = z.object({
  conversationId: z.string().optional(),
  message: z.string().min(1).max(2000),
  stream: z.boolean().optional().default(false),
});

router.get('/conversations', async (req: AuthenticatedRequest, res: Response) => {
  const conversations = await prisma.conversation.findMany({
    where: { userId: req.user!.id },
    orderBy: { updatedAt: 'desc' },
    take: 25,
    select: {
      id: true,
      title: true,
      updatedAt: true,
      createdAt: true,
    },
  });
  res.json({ conversations });
});

router.get('/conversations/:id', async (req: AuthenticatedRequest, res: Response) => {
  const conversation = await prisma.conversation.findFirst({
    where: { id: String(req.params.id), userId: req.user!.id },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  });
  if (!conversation) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  res.json({ conversation });
});

router.post('/message', async (req: AuthenticatedRequest, res: Response) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat message', details: parsed.error.flatten() });
    return;
  }

  if (parsed.data.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    try {
      const result = await runGenieAgent(req.user!, {
        conversationId: parsed.data.conversationId,
        message: parsed.data.message,
        onToolTrace: (entry) => {
          res.write(`event: tool\ndata: ${JSON.stringify(entry)}\n\n`);
        },
      });
      res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Agent error';
      res.write(`event: error\ndata: ${JSON.stringify({ error: msg })}\n\n`);
      res.end();
    }
    return;
  }

  try {
    const result = await runGenieAgent(req.user!, {
      conversationId: parsed.data.conversationId,
      message: parsed.data.message,
    });
    res.json(result);
  } catch (err) {
    console.error('[ChatRouteError]', err);
    res.status(500).json({ error: 'Failed to process message' });
  }
});

export default router;

