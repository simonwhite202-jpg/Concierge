// Guest-facing API: house tablet and guest phone. No accounts; capability tokens only.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { GuestProperty } from '../../shared/types.js';
import { activeStay, deviceFromToken, guestFromToken } from '../services/access.js';
import { answerQuestion } from '../services/answer.js';
import { HttpError, type Ctx } from '../services/context.js';
import { guestVisibleGuide, toPublic } from '../services/guide.js';
import { rankIdeas, toIdea, type RecRow } from '../services/ideas.js';
import { createHostRequest, guestThread } from '../services/questions.js';
import { hashToken, newToken } from '../services/security.js';

const h = (req: { headers: Record<string, unknown> }, name: string) => {
  const v = req.headers[name];
  return typeof v === 'string' ? v : undefined;
};

export async function loadGuestProperty(ctx: Ctx, id: string): Promise<GuestProperty & { latitude: number | null; longitude: number | null }> {
  const p = await ctx.db.one('select id, name, area, timezone, branding, settings, contacts, latitude, longitude from properties where id = $1', [id]);
  if (!p) throw new HttpError(404, 'Property not found');
  return p;
}

async function newGuestSession(ctx: Ctx, s: { propertyId: string; stayId: string | null; deviceId: string | null; kind: 'tablet' | 'phone' }) {
  const token = newToken();
  await ctx.db.query('insert into guest_sessions (property_id, stay_id, device_id, kind, token_hash, created_at) values ($1,$2,$3,$4,$5,$6)', [
    s.propertyId, s.stayId, s.deviceId, s.kind, hashToken(token), ctx.now(),
  ]);
  return token;
}

export function guestRoutes(app: FastifyInstance, ctx: Ctx) {
  // ---- Tablet pairing: owner shows a 6-character code that lasts 10 minutes and works once.
  app.post('/api/pair', async (req) => {
    const { code, label } = z.object({ code: z.string().min(4).max(12), label: z.string().max(60).optional() }).parse(req.body);
    const token = newToken();
    const device = await ctx.db.tx(async (t) => {
      const pc = await t.one<{ property_id: string; label: string }>(
        `update pairing_codes set used_at = $2 where code = $1 and used_at is null and expires_at > $2 returning property_id, label`,
        [code.trim().toUpperCase(), ctx.now()],
      );
      if (!pc) throw new HttpError(400, 'That code has expired or was already used. Ask the owner for a new one.');
      const d = await t.one<{ id: string }>('insert into devices (property_id, label, token_hash, paired_at) values ($1,$2,$3,$4) returning id', [
        pc.property_id, label || pc.label, hashToken(token), ctx.now(),
      ]);
      await t.query('update pairing_codes set device_id = $2 where code = $1', [code.trim().toUpperCase(), d!.id]);
      return { id: d!.id, propertyId: pc.property_id };
    });
    return { deviceToken: token, deviceId: device.id, propertyId: device.propertyId };
  });

  // ---- Tablet status: which house it belongs to and the current stay's phone link.
  app.get('/api/device', async (req) => {
    const d = await deviceFromToken(ctx, h(req, 'x-device-token'));
    const stay = await activeStay(ctx, d.property_id);
    return { deviceId: d.id, label: d.label, propertyId: d.property_id, stayLink: stay ? `${ctx.config.publicUrl}/s/${stay.access_token}` : null, stayCode: stay?.short_code ?? null };
  });

  // ---- Start a guest session: from a paired tablet, or from a stay QR link on a phone.
  app.post('/api/guest/session', async (req) => {
    const body = z.object({ stayToken: z.string().max(100).optional(), code: z.string().max(12).optional() }).parse(req.body ?? {});
    if (body.stayToken || body.code) {
      // The QR carries the long token; the short code is the typed fallback shown beside it.
      const stay = await ctx.db.one<{ id: string; property_id: string; access_token: string }>(
        `select id, property_id, access_token from stays where ${body.stayToken ? 'access_token' : 'short_code'} = $1 and revoked_at is null and access_expires_at > $2`,
        [body.stayToken ?? body.code!.trim().toUpperCase(), ctx.now()],
      );
      if (!stay) throw new HttpError(401, 'This guest link has expired');
      return { guestToken: await newGuestSession(ctx, { propertyId: stay.property_id, stayId: stay.id, deviceId: null, kind: 'phone' }), kind: 'phone', stayToken: stay.access_token };
    }
    const d = await deviceFromToken(ctx, h(req, 'x-device-token'));
    const stay = await activeStay(ctx, d.property_id);
    return { guestToken: await newGuestSession(ctx, { propertyId: d.property_id, stayId: stay?.id ?? null, deviceId: d.id, kind: 'tablet' }), kind: 'tablet' };
  });

  // ---- Tablet → phone hand-off for a pending host question (one-time link).
  app.post('/api/guest/claim', async (req) => {
    const { claimToken } = z.object({ claimToken: z.string().max(100) }).parse(req.body);
    return ctx.db.tx(async (t) => {
      const link = await t.one<{ guest_session_id: string }>(
        'update claim_links set used_at = $2 where token_hash = $1 and used_at is null and expires_at > $2 returning guest_session_id',
        [hashToken(claimToken), ctx.now()],
      );
      if (!link) throw new HttpError(401, 'This reply link has already been used or has expired');
      const src = await t.one<{ property_id: string; stay_id: string | null }>('select property_id, stay_id from guest_sessions where id = $1', [link.guest_session_id]);
      if (!src) throw new HttpError(401, 'This reply link has expired');
      const token = newToken();
      const g = await t.one<{ id: string }>(
        `insert into guest_sessions (property_id, stay_id, device_id, kind, token_hash, created_at) values ($1,$2,null,'phone',$3,$4) returning id`,
        [src.property_id, src.stay_id, hashToken(token), ctx.now()],
      );
      // Move the questions off the shared tablet onto this private phone thread.
      await t.query('update host_questions set guest_session_id = $2 where guest_session_id = $1', [link.guest_session_id, g!.id]);
      return { guestToken: token, kind: 'phone' };
    });
  });

  app.get('/api/guest/home', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    const p = await loadGuestProperty(ctx, g.property_id);
    const { latitude, longitude, ...property } = p;
    const guide = (await guestVisibleGuide(ctx, g.property_id)).map(toPublic);
    const stay = g.stay_id
      ? await ctx.db.one<{ ends_at: Date; access_expires_at: Date; short_code: string | null; access_token: string }>('select ends_at, access_expires_at, short_code, access_token from stays where id = $1', [g.stay_id])
      : null;
    return {
      kind: g.kind, property, guide, modelMode: ctx.model.name,
      // The stay's own link and short code, so guests can carry the concierge to their phone.
      stay: stay ? { endsAt: stay.ends_at, accessExpiresAt: stay.access_expires_at, code: stay.short_code, link: `${ctx.config.publicUrl}/s/${stay.access_token}` } : null,
    };
  });

  app.post('/api/guest/ask', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    const { question } = z.object({ question: z.string().trim().min(1).max(500) }).parse(req.body);
    const p = await loadGuestProperty(ctx, g.property_id);
    const answer = await answerQuestion(ctx, p, question);
    return { answer, contacts: answer.urgent ? p.contacts : undefined };
  });

  // "Sent" is only shown after this returns 200, i.e. after the request is in the database.
  app.post('/api/guest/host', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    const { question, idempotencyKey } = z.object({ question: z.string().max(1000), idempotencyKey: z.string() }).parse(req.body);
    const { question: q, duplicate } = await createHostRequest(ctx, g, question, idempotencyKey);
    let claimUrl: string | undefined;
    if (g.kind === 'tablet') {
      // Tablet guests can scan this to follow the reply on their own phone.
      const token = newToken();
      await ctx.db.query('insert into claim_links (token_hash, guest_session_id, expires_at) values ($1,$2,$3) on conflict do nothing', [
        hashToken(token), g.id, new Date(ctx.now().getTime() + 2 * 3600_000),
      ]);
      claimUrl = `${ctx.config.publicUrl}/c/${token}`;
    }
    return { id: q.id, status: 'sent', duplicate, claimUrl };
  });

  app.get('/api/guest/thread', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    return { thread: await guestThread(ctx, g.id) };
  });

  app.get('/api/guest/ideas', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    const q = z
      .object({
        mood: z.enum(['everything', 'food', 'outdoors', 'stories']).default('everything'),
        transport: z.enum(['car', 'on_foot']).default('car'),
        pace: z.enum(['easy', 'full_day']).default('easy'),
        rain: z.literal('1').optional(), // guest tapped "A rainy day"
        all: z.literal('1').optional(), // Explore lists every suitable idea, not just the top three
      })
      .parse(req.query);
    const p = await loadGuestProperty(ctx, g.property_id);
    const forecast = await ctx.weather.forecast(p);
    const weather = q.rain && !forecast.wet ? { ...forecast, wet: true, summary: `${forecast.summary} · showing rainy-day ideas as you asked` } : forecast;
    // Sample (demo) ideas are for the owner's preview only; guests see only the host's own records.
    const rows = await ctx.db.query<RecRow>('select * from recommendations where property_id = $1 and active and not is_demo order by sort_order, created_at', [g.property_id]);
    if (!rows.length) return { weather, ideas: [], emptyMessage: 'Your host hasn’t added their local recommendations yet.' };
    const saved = new Set((await ctx.db.query<{ recommendation_id: string }>('select recommendation_id from saved_ideas where guest_session_id = $1', [g.id])).map((r) => r.recommendation_id));
    return rankIdeas(rows, q, weather, saved, q.all ? 50 : 3, Boolean(q.all));
  });

  app.get('/api/guest/weather/detail', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    return ctx.weather.detail(await loadGuestProperty(ctx, g.property_id));
  });

  app.get('/api/guest/weather', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    return ctx.weather.forecast(await loadGuestProperty(ctx, g.property_id));
  });

  app.get('/api/guest/saved', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    const rows = await ctx.db.query<RecRow>(
      'select r.* from saved_ideas s join recommendations r on r.id = s.recommendation_id where s.guest_session_id = $1 and r.property_id = $2 order by s.created_at',
      [g.id, g.property_id],
    );
    return { ideas: rows.map((r) => toIdea(r, true)) };
  });

  app.post('/api/guest/saved', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token'));
    const { ideaId, saved } = z.object({ ideaId: z.string().uuid(), saved: z.boolean() }).parse(req.body);
    const ok = await ctx.db.one('select 1 from recommendations where id = $1 and property_id = $2', [ideaId, g.property_id]);
    if (!ok) throw new HttpError(404, 'Idea not found');
    if (saved) await ctx.db.query('insert into saved_ideas (guest_session_id, recommendation_id) values ($1,$2) on conflict do nothing', [g.id, ideaId]);
    else await ctx.db.query('delete from saved_ideas where guest_session_id = $1 and recommendation_id = $2', [g.id, ideaId]);
    return { ok: true };
  });

  // Tablet "start over": end the current tablet session so the next guest sees nothing of it.
  app.post('/api/guest/end', async (req) => {
    const g = await guestFromToken(ctx, h(req, 'x-guest-token')).catch(() => null);
    if (g?.kind === 'tablet') await ctx.db.query('update guest_sessions set ended_at = $2 where id = $1', [g.id, ctx.now()]);
    return { ok: true };
  });

  app.get('/media/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const m = await ctx.db.one<{ content_type: string; data_base64: string }>('select content_type, data_base64 from media where id = $1', [id]);
    if (!m) throw new HttpError(404, 'Not found');
    reply.header('cache-control', 'public, max-age=31536000, immutable').type(m.content_type);
    return Buffer.from(m.data_base64, 'base64');
  });

}
