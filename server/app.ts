import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import { guestRoutes } from './routes/guest.js';
import { ownerRoutes } from './routes/owner.js';
import { whatsappRoutes } from './routes/whatsapp.js';
import { HttpError, type Ctx } from './services/context.js';

export async function buildApp(ctx: Ctx, opts: { serveWeb?: boolean; logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1024 * 1024, trustProxy: true });

  // Keep the raw body so WhatsApp webhook signatures can be verified.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as any).rawBody = body;
    if (!body) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new HttpError(400, 'Invalid JSON'), undefined);
    }
  });

  await app.register(cookie);

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: 'Invalid request', details: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    ctx.log.error({ err: String(err?.stack ?? err) }, 'unhandled');
    return reply.code(500).send({ error: 'Something went wrong. Please try again.' });
  });

  app.get('/api/health', async () => ({ ok: true }));
  guestRoutes(app, ctx);
  ownerRoutes(app, ctx);
  whatsappRoutes(app, ctx);

  const webDir = join(process.cwd(), 'dist/web');
  if (opts.serveWeb && existsSync(webDir)) {
    await app.register(fastifyStatic, { root: webDir, wildcard: false });
    // Client-side routes (/t, /s/:token, /c/:token, /owner, /pair) all serve the app shell.
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/media/')) return reply.code(404).send({ error: 'Not found' });
      return reply.type('text/html').header('cache-control', 'no-cache').sendFile('index.html');
    });
  }
  return app;
}
