import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../services/context.js';
import { handleWebhook } from '../services/whatsapp.js';
import { verifySignature } from '../services/whatsapp-client.js';

export function whatsappRoutes(app: FastifyInstance, ctx: Ctx) {
  // Meta's one-time subscription check.
  app.get('/api/whatsapp/webhook', async (req, reply) => {
    const q = req.query as Record<string, string>;
    if (q['hub.mode'] === 'subscribe' && ctx.config.whatsapp.verifyToken && q['hub.verify_token'] === ctx.config.whatsapp.verifyToken) {
      return reply.type('text/plain').send(q['hub.challenge']);
    }
    return reply.code(403).send('forbidden');
  });

  app.post('/api/whatsapp/webhook', async (req, reply) => {
    const secret = ctx.config.whatsapp.appSecret;
    const raw = (req as any).rawBody as string | undefined;
    if (!secret || !raw || !verifySignature(secret, raw, req.headers['x-hub-signature-256'] as string | undefined)) {
      return reply.code(401).send('bad signature');
    }
    await handleWebhook(ctx, req.body);
    return { ok: true };
  });
}
