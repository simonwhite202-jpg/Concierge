// Demo seed for the Coillemore pilot. Everything here is labelled demo or draft; the owner
// reviews and publishes real content from the owner workspace.
import type { Ctx } from './services/context.js';
import { createEntry } from './services/guide.js';
import { hashPassword, newToken, shortCode } from './services/security.js';

export const MUSIC_FIXTURE = {
  title: 'Playing music',
  aliases: ['How do I play music from my phone?'],
  body: `To play music from your phone through the amplifier:
1. Switch the amplifier on at the plug, then press its power button.
2. Press MODE until the display reads BLUE.
3. On your phone, open Bluetooth settings and select the amplifier.
4. Play music in your preferred app.
5. Adjust the volume with Master Volume on the amplifier.`,
  sourceRef: 'Coillemore House — Playing Music',
};

export async function seedDemo(ctx: Ctx, opts: { email: string; password: string; name?: string }) {
  const existing = await ctx.db.one<{ id: string }>('select id from properties where slug = $1', ['coillemore-house']);
  if (existing) return { propertyId: existing.id, created: false };

  let owner = await ctx.db.one<{ id: string }>('select id from owners where lower(email) = lower($1)', [opts.email]);
  if (!owner) {
    owner = await ctx.db.one<{ id: string }>('insert into owners (email, name, password_hash) values ($1,$2,$3) returning id', [
      opts.email, opts.name ?? 'Coillemore host', await hashPassword(opts.password),
    ]);
  }

  const p = await ctx.db.one<{ id: string }>(
    `insert into properties (slug, name, area, timezone, latitude, longitude, branding, settings, contacts)
     values ('coillemore-house', 'Coillemore House', 'Lochalsh, Scottish Highlands', 'Europe/London', 57.30, -5.66, $1::jsonb, $2::jsonb, $3::jsonb) returning id`,
    [
      JSON.stringify({
        monogram: 'C/H',
        wordmark: 'Coillemore House',
        welcome: 'Make yourself at home.',
        tagline: 'Your personal concierge for the house, the local area and your stay.',
        primary: '#535E3E',
        symbol: 'mountain',
      }),
      JSON.stringify({
        idleSeconds: 180,
        starterPrompts: [
          { label: 'Where should we eat tonight?', question: 'Where should we eat tonight?', action: 'ideas_food' },
          { label: 'What can we do today?', question: 'What can we do today?', action: 'ideas_today' },
          { label: 'How does the heating work?', question: 'How does the heating work?' },
        ],
      }),
      // Host contact details are awaiting confirmation from the owner.
      JSON.stringify({ emergency: 'For fire, medical or police emergencies dial 999.', urgentText: '' }),
    ],
  );
  await ctx.db.query('insert into property_members (property_id, owner_id) values ($1,$2) on conflict do nothing', [p!.id, owner!.id]);

  // First real content fixture: imported as a draft for the owner to review and publish.
  await createEntry(ctx, {
    propertyId: p!.id,
    title: MUSIC_FIXTURE.title,
    body: MUSIC_FIXTURE.body,
    aliases: MUSIC_FIXTURE.aliases,
    status: 'draft',
    origin: 'import',
    sourceRef: MUSIC_FIXTURE.sourceRef,
    ownerId: owner!.id,
  });
  await createEntry(ctx, {
    propertyId: p!.id,
    title: 'Awaiting confirmation from the owner',
    body: 'Checkout time, wet-boot instructions, host contact details and appliance settings still need to be supplied. Guests are offered "Ask my host" for these until they are published.',
    visibility: 'owner_only',
    status: 'published',
    ownerId: owner!.id,
  });

  const ideas = [
    {
      title: 'A Plockton waterfront wander',
      place: 'Plockton',
      description: 'Demo text: replace with your own words. A gentle stroll along the harbour front, with palm trees, small boats and views across Loch Carron. It is a short drive to the start; park in the village and wander.',
      moods: ['outdoors', 'stories'], pace: ['easy'], weather: 'dry', transport: ['car'],
      access: 'Drive to Plockton and park in the village; the walk starts at the harbour.',
    },
    {
      title: 'An unhurried lunch in Lochalsh or Plockton',
      place: 'Lochalsh / Plockton',
      description: 'Demo text: replace with your own words and favourite places. Take your time over a long lunch somewhere warm, ideally with a window onto the water.',
      moods: ['food'], pace: ['easy'], weather: 'sheltered', transport: ['car'],
      access: 'A short drive. Check opening hours before setting out.',
    },
    {
      title: 'Eilean Donan',
      place: 'Dornie',
      description: 'Demo text: replace with your own words. The castle on its island at the meeting of three lochs. Allow time inside as well as for the view from the bridge.',
      moods: ['stories', 'outdoors'], pace: ['easy', 'full_day'], weather: 'any', transport: ['car'],
      access: 'Drive to the visitor centre car park.', url: 'https://www.eileandonancastle.com/',
    },
  ];
  let i = 0;
  for (const d of ideas) {
    await ctx.db.query(
      `insert into recommendations (property_id, title, place, description, moods, pace, weather, transport, access_note, official_url, sort_order, is_demo)
       values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8::jsonb,$9,$10,$11,true)`,
      [p!.id, d.title, d.place, d.description, JSON.stringify(d.moods), JSON.stringify(d.pace), d.weather, JSON.stringify(d.transport), d.access, d.url ?? null, i++],
    );
  }

  // A current demo stay so the tablet can show a phone QR straight away.
  const now = ctx.now();
  const start = new Date(now.getTime() - 86400_000);
  const end = new Date(now.getTime() + 4 * 86400_000);
  await ctx.db.query('insert into stays (property_id, label, starts_at, ends_at, access_expires_at, access_token, short_code) values ($1,$2,$3,$4,$5,$6,$7)', [
    p!.id, 'Demo stay', start, end, new Date(end.getTime() + 6 * 3600_000), newToken(18), shortCode(6),
  ]);
  return { propertyId: p!.id, ownerId: owner!.id, created: true };
}
