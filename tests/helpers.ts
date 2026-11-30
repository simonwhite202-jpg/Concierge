import { createHmac } from 'node:crypto';
import { buildApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { migrate, openDb } from '../server/db/index.js';
import type { Ctx } from '../server/services/context.js';
import { demoAdapter, type ModelAdapter } from '../server/services/model.js';
import { createWeather } from '../server/services/weather.js';
import type { WhatsAppClient } from '../server/services/whatsapp-client.js';
import { seedDemo } from '../server/seed.js';

export interface Sent {
  kind: 'template' | 'text' | 'buttons';
  to: string;
  text: string;
  buttons?: { id: string; title: string }[];
  wamid: string;
}

export function fakeWhatsApp() {
  const sent: Sent[] = [];
  let n = 0;
  const client: WhatsAppClient = {
    async sendTemplate(to, params) {
      const wamid = `wamid.out${++n}`;
      sent.push({ kind: 'template', to, text: params.join(' | '), wamid });
      return wamid;
    },
    async sendText(to, text) {
      const wamid = `wamid.out${++n}`;
      sent.push({ kind: 'text', to, text, wamid });
      return wamid;
    },
    async sendButtons(to, text, buttons) {
      const wamid = `wamid.out${++n}`;
      sent.push({ kind: 'buttons', to, text, buttons, wamid });
      return wamid;
    },
  };
  return { client, sent };
}

export const APP_SECRET = 'test-app-secret';
export const OWNER = { email: 'host@example.com', password: 'pw-for-tests', wa: '447700900123' };

export async function setup(opts: { model?: ModelAdapter; weather?: 'wet' | 'dry' | 'off' } = {}) {
  const config = loadConfig({
    PUBLIC_URL: 'https://concierge.test',
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: 'verify-me',
    WEATHER_PROVIDER: opts.weather === 'off' ? 'off' : 'demo',
    WEATHER_DEMO_SCENARIO: opts.weather === 'dry' ? 'dry' : 'wet',
  } as any);
  // TEST_DATABASE_URL runs the same suite against a real Postgres (use --no-file-parallelism).
  const pgUrl = process.env.TEST_DATABASE_URL;
  const db = await openDb(pgUrl ? { databaseUrl: pgUrl } : { pgliteDir: 'memory://' });
  if (pgUrl) await db.query('drop schema public cascade; create schema public');
  await migrate(db);
  const wa = fakeWhatsApp();
  let clock = new Date('2026-12-01T10:00:00Z');
  const ctx: Ctx = {
    db,
    config,
    model: opts.model ?? demoAdapter,
    whatsapp: wa.client,
    weather: createWeather(config.weather.provider, config.weather.demoScenario),
    now: () => clock,
    log: { info: () => {}, warn: () => {}, error: (...a) => console.error(...a) },
  };
  const seeded = await seedDemo(ctx, { email: OWNER.email, password: OWNER.password });
  await db.query('update owners set whatsapp_number = $1', [OWNER.wa]);
  const app = await buildApp(ctx);

  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method: method as any, url, payload: body as any, headers });
    let json: any;
    try { json = res.json(); } catch { json = res.body; }
    return { status: res.statusCode, json, headers: res.headers };
  };

  async function ownerLogin(email = OWNER.email, password = OWNER.password) {
    const r = await app.inject({ method: 'POST', url: '/api/owner/login', payload: { email, password } });
    if (r.statusCode !== 200) throw new Error(`login failed ${r.body}`);
    const c = r.cookies.find((c) => c.name === 'concierge_owner')!;
    const cookie = `concierge_owner=${c.value}`;
    return (method: string, url: string, body?: unknown) => call(method, url, body, { cookie });
  }

  async function pairTablet(owner: Awaited<ReturnType<typeof ownerLogin>>, propertyId = seeded.propertyId) {
    const code = (await owner('POST', `/api/owner/properties/${propertyId}/pairing-codes`, {})).json.code;
    const paired = await call('POST', '/api/pair', { code });
    if (paired.status !== 200) throw new Error(JSON.stringify(paired.json));
    return paired.json as { deviceToken: string; deviceId: string };
  }

  async function tabletGuest(deviceToken: string) {
    const s = await call('POST', '/api/guest/session', {}, { 'x-device-token': deviceToken });
    return guestClient(s.json.guestToken);
  }

  async function phoneGuest(stayToken: string) {
    const s = await call('POST', '/api/guest/session', { stayToken });
    if (s.status !== 200) throw Object.assign(new Error('session refused'), { status: s.status });
    return guestClient(s.json.guestToken);
  }

  function guestClient(token: string) {
    const g = (method: string, url: string, body?: unknown) => call(method, url, body, { 'x-guest-token': token });
    return Object.assign(g, {
      token,
      ask: async (question: string) => (await g('POST', '/api/guest/ask', { question })).json.answer,
      askHost: (question: string, key = `k-${Math.random().toString(36).slice(2, 12)}`) => g('POST', '/api/guest/host', { question, idempotencyKey: key }),
      thread: async () => (await g('GET', '/api/guest/thread')).json.thread,
    });
  }

  async function stayToken() {
    const r = await db.one<{ access_token: string }>('select access_token from stays where property_id = $1', [seeded.propertyId]);
    return r!.access_token;
  }

  function webhook(messages: any[]) {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'x', changes: [{ field: 'messages', value: { messages } }] }] });
    const sig = 'sha256=' + createHmac('sha256', APP_SECRET).update(body).digest('hex');
    return app.inject({ method: 'POST', url: '/api/whatsapp/webhook', payload: body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig } });
  }

  return {
    app, ctx, db, call, wa, seeded, ownerLogin, pairTablet, tabletGuest, phoneGuest, guestClient, stayToken, webhook,
    setClock: (d: Date) => { clock = d; },
    close: async () => { await app.close(); await db.close(); },
  };
}

export async function publishMusic(h: Awaited<ReturnType<typeof setup>>, owner: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['ownerLogin']>>) {
  const guide = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/guide`)).json.entries;
  const music = guide.find((e: any) => e.title === 'Playing music');
  return owner('PATCH', `/api/owner/guide/${music.id}`, { status: 'published' });
}
