// Owner workspace API. Cookie session; every property-scoped call checks membership.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { whatsappEnabled } from '../config.js';
import { ownerFromSession, propertyOf, requireMember } from '../services/access.js';
import { answerQuestion } from '../services/answer.js';
import { HttpError, type Ctx } from '../services/context.js';
import { createEntry, listGuide, toOwner, updateEntry } from '../services/guide.js';
import { rankIdeas, toIdea, type RecRow } from '../services/ideas.js';
import { importPdf, importText, type ImportResult } from '../services/importer.js';
import { fetchPage } from '../services/web-import.js';
import { ownerInbox, replyToQuestion } from '../services/questions.js';
import { hashToken, newToken, shortCode, verifyPassword } from '../services/security.js';
import { sendTestMessage } from '../services/whatsapp.js';

export const COOKIE = 'concierge_owner';

const uuid = z.string().uuid();
const branding = z
  .object({
    monogram: z.string().max(6), wordmark: z.string().max(60), welcome: z.string().max(120), tagline: z.string().max(200),
    primary: z.string().max(20), accent: z.string().max(20), heroPhoto: z.string().max(500), symbol: z.enum(['house', 'mountain', 'trees', 'waves', 'castle', 'sailboat']), idlePhotos: z.array(z.string().max(500)).max(20),
  })
  .partial();
const settings = z
  .object({
    idleSeconds: z.number().int().min(30).max(3600),
    starterPrompts: z.array(z.object({ label: z.string().max(30), question: z.string().max(200), action: z.enum(['ideas_wet', 'ideas_today', 'ideas_food']).optional() })).max(6),
  })
  .partial();
const contacts = z.object({ urgentText: z.string().max(300), phone: z.string().max(40), emergency: z.string().max(300) }).partial();
const ideaBody = z.object({
  title: z.string().min(1).max(120),
  place: z.string().max(120).default(''),
  description: z.string().max(2000).default(''),
  photoUrl: z.string().max(500).nullable().optional(),
  moods: z.array(z.enum(['food', 'outdoors', 'stories'])).default([]),
  pace: z.array(z.enum(['easy', 'full_day'])).min(1).default(['easy']),
  weather: z.enum(['any', 'dry', 'sheltered']).default('any'),
  transport: z.array(z.enum(['car', 'on_foot'])).min(1).default(['car']),
  accessNote: z.string().max(500).default(''),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  coordsVerified: z.boolean().default(false),
  officialUrl: z.string().url().max(500).nullable().optional().or(z.literal('')),
  sortOrder: z.number().int().default(0),
  active: z.boolean().default(true),
});

export function ownerRoutes(app: FastifyInstance, ctx: Ctx) {
  const owner = (req: FastifyRequest) => ownerFromSession(ctx, req.cookies[COOKIE]);

  app.post('/api/owner/login', async (req, reply) => {
    const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const o = await ctx.db.one<{ id: string; password_hash: string }>('select id, password_hash from owners where lower(email) = lower($1)', [email]);
    if (!o || !(await verifyPassword(password, o.password_hash))) throw new HttpError(401, 'Email or password is wrong');
    const token = newToken(32);
    const expires = new Date(ctx.now().getTime() + 30 * 86400_000);
    await ctx.db.query('insert into owner_sessions (token_hash, owner_id, expires_at) values ($1,$2,$3)', [hashToken(token), o.id, expires]);
    reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: ctx.config.secureCookies, expires });
    return { ok: true };
  });

  app.post('/api/owner/logout', async (req, reply) => {
    const t = req.cookies[COOKIE];
    if (t) await ctx.db.query('delete from owner_sessions where token_hash = $1', [hashToken(t)]);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/owner/me', async (req) => {
    const o = await owner(req);
    const properties = await ctx.db.query(
      `select p.id, p.name, p.area, p.slug,
         (select count(*)::int from host_questions q where q.property_id = p.id and q.status = 'pending') as pending
       from properties p join property_members m on m.property_id = p.id where m.owner_id = $1 order by p.created_at`,
      [o.id],
    );
    return { owner: o, properties, whatsapp: { serverConfigured: whatsappEnabled(ctx.config) }, modelMode: ctx.model.name };
  });

  app.patch('/api/owner/me', async (req) => {
    const o = await owner(req);
    const b = z.object({ name: z.string().min(1).max(80).optional(), whatsappNumber: z.string().max(20).nullable().optional() }).parse(req.body);
    const wa = b.whatsappNumber === undefined ? undefined : b.whatsappNumber ? b.whatsappNumber.replace(/\D/g, '') : null;
    if (wa && (wa.length < 8 || wa.startsWith('0'))) throw new HttpError(400, 'Use the full international number, e.g. 447700900123');
    await ctx.db.query('update owners set name = coalesce($2, name), whatsapp_number = case when $3::boolean then $4 else whatsapp_number end where id = $1', [
      o.id, b.name ?? null, wa !== undefined, wa ?? null,
    ]);
    return { ok: true };
  });

  app.post('/api/owner/whatsapp/test', async (req) => {
    const o = await owner(req);
    if (!o.whatsapp_number) throw new HttpError(400, 'Add your WhatsApp number first');
    try {
      await sendTestMessage(ctx, o.whatsapp_number);
    } catch (e) {
      throw new HttpError(502, String((e as Error).message));
    }
    return { ok: true };
  });

  // ---- Properties
  app.post('/api/owner/properties', async (req) => {
    const o = await owner(req);
    const b = z.object({ name: z.string().min(1).max(80), area: z.string().max(80).default(''), timezone: z.string().default('Europe/London') }).parse(req.body);
    const slug = `${b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${shortCode(4).toLowerCase()}`;
    const words = b.name.split(/\s+/).filter(Boolean);
    const p = await ctx.db.one<{ id: string }>(
      `insert into properties (slug, name, area, timezone, branding, settings, contacts) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb) returning id`,
      [
        slug, b.name, b.area, b.timezone,
        JSON.stringify({ monogram: words.slice(0, 2).map((w) => w[0].toUpperCase()).join('/'), wordmark: b.name, welcome: 'Make yourself at home.', tagline: 'House questions, local ideas and a little help choosing what to do today.' }),
        JSON.stringify({ idleSeconds: 180, starterPrompts: [{ label: 'Where should we eat tonight?', question: 'Where should we eat tonight?', action: 'ideas_food' }, { label: 'What can we do today?', question: 'What can we do today?', action: 'ideas_today' }, { label: 'What is the Wi-Fi password?', question: 'What is the Wi-Fi password?' }] }),
        JSON.stringify({ emergency: 'For fire, medical or police emergencies dial 999.' }),
      ],
    );
    await ctx.db.query('insert into property_members (property_id, owner_id) values ($1,$2)', [p!.id, o.id]);
    return { id: p!.id };
  });

  app.get('/api/owner/properties/:pid', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    return ctx.db.one('select * from properties where id = $1', [pid]);
  });

  app.patch('/api/owner/properties/:pid', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const b = z
      .object({
        name: z.string().min(1).max(80), area: z.string().max(80), timezone: z.string().max(60),
        latitude: z.number().nullable(), longitude: z.number().nullable(), branding, settings, contacts,
      })
      .partial()
      .parse(req.body);
    if (b.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); } catch { throw new HttpError(400, 'Unknown timezone'); }
    }
    await ctx.db.query(
      `update properties set name = coalesce($2, name), area = coalesce($3, area), timezone = coalesce($4, timezone),
         latitude = case when $5::boolean then $6 else latitude end, longitude = case when $5::boolean then $7 else longitude end,
         branding = branding || $8::jsonb, settings = settings || $9::jsonb, contacts = contacts || $10::jsonb where id = $1`,
      [pid, b.name ?? null, b.area ?? null, b.timezone ?? null, 'latitude' in b, b.latitude ?? null, b.longitude ?? null,
        JSON.stringify(b.branding ?? {}), JSON.stringify(b.settings ?? {}), JSON.stringify(b.contacts ?? {})],
    );
    return { ok: true };
  });

  app.post('/api/owner/properties/:pid/media', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const b = z.object({ contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']), dataBase64: z.string().max(7_500_000) }).parse(req.body);
    const m = await ctx.db.one<{ id: string }>('insert into media (property_id, content_type, data_base64) values ($1,$2,$3) returning id', [pid, b.contentType, b.dataBase64]);
    return { url: `/media/${m!.id}` };
  });

  // ---- Inbox
  app.get('/api/owner/properties/:pid/inbox', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    return { questions: await ownerInbox(ctx, pid) };
  });

  app.post('/api/owner/questions/:qid/suggest-guide', async (req) => {
    const o = await owner(req);
    const { qid } = z.object({ qid: uuid }).parse(req.params);
    await propertyOf(ctx, 'host_questions', qid, o.id);
    const { body } = z.object({ body: z.string().min(1).max(4000) }).parse(req.body);
    const q = await ctx.db.one<{ body: string }>('select body from host_questions where id = $1', [qid]);
    return ctx.model.generalize(q!.body, body);
  });

  app.post('/api/owner/questions/:qid/reply', async (req) => {
    const o = await owner(req);
    const { qid } = z.object({ qid: uuid }).parse(req.params);
    await propertyOf(ctx, 'host_questions', qid, o.id);
    const b = z
      .object({
        body: z.string().min(1).max(4000),
        audience: z.enum(['guest', 'guest_and_guide']),
        idempotencyKey: z.string().min(8).max(80),
        guide: z.object({ title: z.string().min(1).max(200), body: z.string().min(1).max(6000), publish: z.boolean() }).optional(),
      })
      .parse(req.body);
    return replyToQuestion(ctx, { questionId: qid, ownerId: o.id, body: b.body, audience: b.audience, idempotencyKey: `web-${b.idempotencyKey}`, channel: 'web', guide: b.guide });
  });

  app.post('/api/owner/questions/:qid/close', async (req) => {
    const o = await owner(req);
    const { qid } = z.object({ qid: uuid }).parse(req.params);
    await propertyOf(ctx, 'host_questions', qid, o.id);
    await ctx.db.query(`update host_questions set status = 'closed' where id = $1`, [qid]);
    return { ok: true };
  });

  // ---- House guide
  app.get('/api/owner/properties/:pid/guide', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const imports = await ctx.db.query('select filename, page_count, unreadable_pages, draft_count, created_at from guide_imports where property_id = $1 order by created_at desc limit 5', [pid]);
    return { entries: (await listGuide(ctx, pid)).map(toOwner), imports };
  });

  app.post('/api/owner/properties/:pid/guide', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const b = z
      .object({ title: z.string().min(1).max(200), body: z.string().min(1).max(8000), status: z.enum(['draft', 'published']).default('draft'), visibility: z.enum(['guest', 'owner_only']).default('guest') })
      .parse(req.body);
    return toOwner(await createEntry(ctx, { propertyId: pid, ...b, ownerId: o.id }));
  });

  app.patch('/api/owner/guide/:eid', async (req) => {
    const o = await owner(req);
    const { eid } = z.object({ eid: uuid }).parse(req.params);
    await propertyOf(ctx, 'guide_entries', eid, o.id);
    const b = z
      .object({
        title: z.string().min(1).max(200), body: z.string().min(1).max(8000), status: z.enum(['draft', 'published', 'archived']),
        visibility: z.enum(['guest', 'owner_only']), aliases: z.array(z.string().max(300)).max(30),
      })
      .partial()
      .parse(req.body);
    return toOwner(await updateEntry(ctx, eid, b, o.id));
  });

  app.get('/api/owner/guide/:eid/versions', async (req) => {
    const o = await owner(req);
    const { eid } = z.object({ eid: uuid }).parse(req.params);
    await propertyOf(ctx, 'guide_entries', eid, o.id);
    return { versions: await ctx.db.query('select version, title, body, status, created_at from guide_entry_versions where entry_id = $1 order by version desc', [eid]) };
  });

  app.post('/api/owner/properties/:pid/guide/import', { bodyLimit: 20 * 1024 * 1024 }, async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const b = z.object({ filename: z.string().min(1).max(200), text: z.string().max(500_000).optional(), pdfBase64: z.string().max(20_000_000).optional() }).parse(req.body);
    const source = b.filename.replace(/\.(pdf|txt|md)$/i, '');
    let result;
    try {
      result = b.pdfBase64 ? await importPdf(new Uint8Array(Buffer.from(b.pdfBase64, 'base64')), source) : importText(b.text ?? '', source);
    } catch {
      throw new HttpError(400, 'Could not read that file. Paste the text instead.');
    }
    return saveImport(pid, o.id, b.filename, result);
  });

  // Import from a public web page (or a linked PDF): fetched on the server, split into drafts.
  app.post('/api/owner/properties/:pid/guide/import-url', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const { url } = z.object({ url: z.string().min(4).max(2000) }).parse(req.body);
    const page = await fetchPage(url);
    const source = page.kind === 'pdf' ? new URL(url).pathname.split('/').pop()?.replace(/\.pdf$/i, '') || new URL(url).hostname : page.title.slice(0, 120);
    let result;
    try {
      result = page.kind === 'pdf' ? await importPdf(page.data, source) : importText(page.text, source);
    } catch {
      throw new HttpError(400, 'Could not read that page. Paste the text instead.');
    }
    if (!result.sections.length) throw new HttpError(400, 'No readable text was found on that page. It may be built with scripts or need a login; paste the text instead.');
    result.sections = result.sections.map((x) => ({ ...x, sourceRef: `${x.sourceRef} (${url.trim()})` }));
    return saveImport(pid, o.id, url.trim(), result);
  });

  async function saveImport(pid: string, ownerId: string, filename: string, result: ImportResult) {
    // Imported text is material to review: always drafts, never published automatically.
    // A section titled as a question (an FAQ) keeps that question as an alias for matching.
    for (const s of result.sections) {
      await createEntry(ctx, {
        propertyId: pid, title: s.title, body: s.body, status: 'draft', origin: 'import', sourceRef: s.sourceRef, ownerId,
        aliases: s.title.trim().endsWith('?') ? [s.title.trim()] : [],
      });
    }
    await ctx.db.query('insert into guide_imports (property_id, filename, page_count, unreadable_pages, draft_count, created_by) values ($1,$2,$3,$4::jsonb,$5,$6)', [
      pid, filename.slice(0, 500), result.pageCount, JSON.stringify(result.unreadablePages), result.sections.length, ownerId,
    ]);
    return { drafts: result.sections.length, pageCount: result.pageCount, unreadablePages: result.unreadablePages, titles: result.sections.slice(0, 20).map((x) => x.title) };
  }

  // Ask exactly as a guest would, to check the guide.
  app.post('/api/owner/properties/:pid/ask-preview', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const { question } = z.object({ question: z.string().min(1).max(500) }).parse(req.body);
    const p = await ctx.db.one('select id, name from properties where id = $1', [pid]);
    return { answer: await answerQuestion(ctx, p, question) };
  });

  // ---- Local ideas
  app.get('/api/owner/properties/:pid/ideas', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const rows = await ctx.db.query<RecRow>('select * from recommendations where property_id = $1 order by active desc, sort_order, created_at', [pid]);
    return { ideas: rows.map((r) => ({ ...toIdea(r), active: r.active, sortOrder: r.sort_order, latitude: r.latitude, longitude: r.longitude, coordsVerified: r.coords_verified })) };
  });

  app.get('/api/owner/properties/:pid/ideas/preview', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const q = z
      .object({
        scenario: z.enum(['wet', 'dry', 'live']).default('live'),
        mood: z.enum(['everything', 'food', 'outdoors', 'stories']).default('everything'),
        transport: z.enum(['car', 'on_foot']).default('car'),
        pace: z.enum(['easy', 'full_day']).default('easy'),
      })
      .parse(req.query);
    const p = await ctx.db.one('select latitude, longitude, timezone from properties where id = $1', [pid]);
    const weather = await ctx.weather.forecast(p, q.scenario === 'live' ? undefined : q.scenario);
    const rows = await ctx.db.query<RecRow>('select * from recommendations where property_id = $1 and active order by sort_order', [pid]);
    return rankIdeas(rows, q, weather);
  });

  const saveIdea = (pid: string, b: z.infer<typeof ideaBody>, id?: string) =>
    ctx.db.one<{ id: string }>(
      id
        ? `update recommendations set title=$2, place=$3, description=$4, photo_url=$5, moods=$6::jsonb, pace=$7::jsonb, weather=$8, transport=$9::jsonb,
             access_note=$10, latitude=$11, longitude=$12, coords_verified=$13, official_url=$14, sort_order=$15, active=$16, is_demo=false, updated_at=now()
           where id = $1 returning id`
        : `insert into recommendations (property_id, title, place, description, photo_url, moods, pace, weather, transport, access_note, latitude, longitude,
             coords_verified, official_url, sort_order, active) values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16) returning id`,
      [id ?? pid, b.title, b.place, b.description, b.photoUrl ?? null, JSON.stringify(b.moods), JSON.stringify(b.pace), b.weather, JSON.stringify(b.transport),
        b.accessNote, b.latitude ?? null, b.longitude ?? null, b.coordsVerified && b.latitude != null && b.longitude != null, b.officialUrl || null, b.sortOrder, b.active],
    );

  app.post('/api/owner/properties/:pid/ideas', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    return saveIdea(pid, ideaBody.parse(req.body));
  });

  app.put('/api/owner/ideas/:id', async (req) => {
    const o = await owner(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    const pid = await propertyOf(ctx, 'recommendations', id, o.id);
    return saveIdea(pid, ideaBody.parse(req.body), id);
  });

  app.delete('/api/owner/ideas/:id', async (req) => {
    const o = await owner(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    await propertyOf(ctx, 'recommendations', id, o.id);
    await ctx.db.query('delete from recommendations where id = $1', [id]);
    return { ok: true };
  });

  // ---- Stays
  app.get('/api/owner/properties/:pid/stays', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const stays = await ctx.db.query('select * from stays where property_id = $1 order by starts_at desc limit 50', [pid]);
    const now = ctx.now();
    return {
      stays: stays.map((s: any) => ({
        id: s.id, label: s.label, startsAt: s.starts_at, endsAt: s.ends_at, accessExpiresAt: s.access_expires_at,
        state: s.revoked_at ? 'ended' : new Date(s.access_expires_at) <= now ? 'expired' : new Date(s.starts_at) > now ? 'upcoming' : 'current',
        link: `${ctx.config.publicUrl}/s/${s.access_token}`,
        code: s.short_code,
      })),
    };
  });

  app.post('/api/owner/properties/:pid/stays', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const b = z
      .object({ label: z.string().max(80).default(''), startsAt: z.coerce.date(), endsAt: z.coerce.date(), graceHours: z.number().min(0).max(72).default(6) })
      .parse(req.body);
    if (b.endsAt <= b.startsAt) throw new HttpError(400, 'Checkout must be after check-in');
    const token = newToken(18);
    const s = await ctx.db.one<{ id: string }>(
      'insert into stays (property_id, label, starts_at, ends_at, access_expires_at, access_token, short_code) values ($1,$2,$3,$4,$5,$6,$7) returning id',
      [pid, b.label, b.startsAt, b.endsAt, new Date(b.endsAt.getTime() + b.graceHours * 3600_000), token, shortCode(6)],
    );
    return { id: s!.id, link: `${ctx.config.publicUrl}/s/${token}` };
  });

  // Ending a stay revokes its link and every session that came from it (phones and tablet).
  app.post('/api/owner/stays/:sid/end', async (req) => {
    const o = await owner(req);
    const { sid } = z.object({ sid: uuid }).parse(req.params);
    await propertyOf(ctx, 'stays', sid, o.id);
    await ctx.db.query('update stays set revoked_at = $2 where id = $1 and revoked_at is null', [sid, ctx.now()]);
    await ctx.db.query('update guest_sessions set ended_at = $2 where stay_id = $1 and ended_at is null', [sid, ctx.now()]);
    return { ok: true };
  });

  // ---- Devices
  app.get('/api/owner/properties/:pid/devices', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    return { devices: await ctx.db.query('select id, label, paired_at, last_seen_at, revoked_at from devices where property_id = $1 order by paired_at desc', [pid]) };
  });

  app.post('/api/owner/properties/:pid/pairing-codes', async (req) => {
    const o = await owner(req);
    const { pid } = z.object({ pid: uuid }).parse(req.params);
    await requireMember(ctx, o.id, pid);
    const { label } = z.object({ label: z.string().max(60).default('House tablet') }).parse(req.body ?? {});
    const code = shortCode(6);
    const expiresAt = new Date(ctx.now().getTime() + 10 * 60_000);
    await ctx.db.query('insert into pairing_codes (code, property_id, label, created_by, expires_at) values ($1,$2,$3,$4,$5)', [code, pid, label, o.id, expiresAt]);
    return { code, expiresAt, pairUrl: `${ctx.config.publicUrl}/pair` };
  });

  app.post('/api/owner/devices/:did/revoke', async (req) => {
    const o = await owner(req);
    const { did } = z.object({ did: uuid }).parse(req.params);
    await propertyOf(ctx, 'devices', did, o.id);
    await ctx.db.query('update devices set revoked_at = $2 where id = $1', [did, ctx.now()]);
    await ctx.db.query('update guest_sessions set ended_at = $2 where device_id = $1 and ended_at is null', [did, ctx.now()]);
    return { ok: true };
  });

  // Moving a tablet to another house ends everything it showed at the old one.
  app.post('/api/owner/devices/:did/reassign', async (req) => {
    const o = await owner(req);
    const { did } = z.object({ did: uuid }).parse(req.params);
    await propertyOf(ctx, 'devices', did, o.id);
    const { propertyId } = z.object({ propertyId: uuid }).parse(req.body);
    await requireMember(ctx, o.id, propertyId);
    await ctx.db.query('update guest_sessions set ended_at = $2 where device_id = $1 and ended_at is null', [did, ctx.now()]);
    await ctx.db.query('update devices set property_id = $2 where id = $1', [did, propertyId]);
    return { ok: true };
  });

}
