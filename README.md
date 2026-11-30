# Concierge

A private guest concierge for holiday houses, starting with **Coillemore House**. Guests ask how something works and get the host's own answer in seconds, find something they'd enjoy doing today, and when the guide has a gap the host answers once on WhatsApp and every later guest benefits.

One web app, three ways in:

| Mode | Entry | What it is |
| --- | --- | --- |
| **House tablet** | `/pair` once with a 6-character code, then `/t` | Full-screen guest home, two columns in landscape, returns to a photo frame when idle and clears the last guest's conversation. |
| **Guest phone** | Scan the stay QR on the tablet (or a link you send) → `/s/<token>` | Same guide in the browser. No app, no account. Private thread for host replies, saved ideas. |
| **Owner** | WhatsApp for questions; `/owner` for everything else | Answer from WhatsApp with *Reply to guest only* / *Reply & add to guide*. The web view has the Inbox, House guide, Local ideas, stays, tablets and branding. |

Each property has its own branding, guide, ideas, stays, tablets and hosts. Add a second property from *House & stays → Add another property*.

## Why this shape

- **One installable web app (PWA) instead of Expo/React Native.** The tablet, the guest phone and the owner view are all browsers anyway (guests must not need an app). A single React + TypeScript codebase covers all three, has nothing to submit to a store, and updates instantly. Kiosk mode comes from the device: *Guided Access* on iPad, or *screen pinning* / a kiosk browser such as Fully Kiosk on Android. If a store app is wanted later, the same build can be wrapped with Capacitor.
- **Plain Postgres (Supabase-compatible) behind a small Node server.** Supabase works as the database (`DATABASE_URL`). Access rules live in the server (`server/services/access.ts`) rather than in row-level policies, because guests never have accounts and tablets/QR links are capability tokens. Photos are stored in the database, so there is no separate storage service to configure. With no `DATABASE_URL` the app uses embedded PGlite so it runs with zero setup.
- **WhatsApp for the host**, using the Cloud API. Practical: see [docs/WHATSAPP.md](docs/WHATSAPP.md) for how routing, the 24-hour rule, templates and "reply and save to guide" work, and the one-off Meta setup.

## How answers stay dependable

1. Only **published, guest-visible** entries for **this property** are searched. Drafts, archived entries, owner-only notes, guest messages and imported text never answer anyone until the owner publishes them.
2. Matching is by meaning: synonyms tuned for houses ("Spotify through the speakers" → *Playing music*) and, when a Gemini key is set, embeddings.
3. Only the best 1–3 excerpts go to the model, with instructions to use nothing else. The server rejects any answer that doesn't cite one of those excerpts and shows *"I haven't got a confirmed answer for that yet. Would you like me to ask your host?"* with **Ask my host** instead.
4. Every answer shows its source, e.g. *House guide · Playing music*. Procedures come back as numbered steps.
5. Urgent wording (gas, leak, locked out, no heating…) shows the property's urgent contact and 999 immediately.
6. A host's private reply (e.g. a late checkout for one party) goes only to that guest. Only *Reply & add to guide* creates a guide entry, as a de-personalised draft the owner publishes.
7. Every edit makes a new version; the next question uses it immediately.
8. With no model key the app runs in **demo mode**: it shows the best-matching approved entry word for word (labelled in the owner view).

## Run it

Needs Node 20+.

```bash
npm install
npm run seed          # Coillemore House demo: owner host@example.com / coillemore-demo
npm run build         # builds the web app into dist/web
npm start             # http://localhost:8787
```

For development with live reload run `npm run dev` (API on :8787) and `npm run dev:web` (Vite on :5173, proxies the API).

Configuration is in [.env.example](.env.example). Copy it to `.env`. Nothing is required for a local trial.

### Test the owner loop on two devices

Phones and the tablet need to reach the server, so either deploy it or run it on your laptop and set `PUBLIC_URL` to an address the devices can open (for example a tunnel such as `cloudflared tunnel --url http://localhost:8787`). QR codes use `PUBLIC_URL`.

1. **Owner phone:** open `PUBLIC_URL/owner`, sign in. In *House guide*, open **Playing music** (imported as a draft) and tap **Publish**.
2. **Pair the tablet:** owner phone → *House & stays* → **Pair a tablet**. On the tablet open `PUBLIC_URL/pair` and type the code. Add it to the home screen and lock it with Guided Access / screen pinning.
3. **Tablet:** ask *"Can I play Spotify through the speakers?"*. You get the BLUE pairing steps and *House guide · Playing music*.
4. **Tablet:** tap **Wet boots** → *"I haven't got a confirmed answer…"* → **Ask my host** → *Sent* and a one-time QR to follow the reply on a phone.
5. **Owner:** the question arrives on WhatsApp (if configured) and in the Inbox. Reply, then choose **Reply & add to guide** (WhatsApp) or **Reply and save to house guide** (web), check the de-personalised wording and publish.
6. **Fresh guest:** scan the stay QR on the tablet with another phone and ask *"Where do muddy wellies go?"*. The host's approved answer comes back with *Host answer · …* as its source.

### Tests

```bash
npm test                      # 31 tests on embedded Postgres (PGlite)
TEST_DATABASE_URL=postgres://… npx vitest run --no-file-parallelism   # same suite on a real Postgres (wipes that database's public schema)
npm run typecheck
```

Covered: the full loop via WhatsApp and via the web inbox; answer visibility (draft/owner-only/archived never used, source labels, device-name question offers the host); late checkout stays private; edits used immediately from a fresh device; stay expiry and early checkout; tablet revoke and reassign; owner isolation; one-time pairing codes; duplicate guest requests, double-tapped owner replies and WhatsApp redeliveries; webhook signatures; urgent routing; idea ranking (on foot + easy + rain, empty states, forecast failure); model-output checks; personal-detail removal; handbook import.

## Where things are

```
migrations/001_init.sql      schema
server/services/answer.ts    retrieval + grounded answers
server/services/whatsapp.ts  host notifications, reply routing, reply buttons
server/services/questions.ts guest → host requests, replies, "save to guide"
server/services/guide.ts     versioned guide entries
server/services/ideas.ts     ranking local ideas by choices + forecast
server/services/access.ts    every access check
server/routes/*.ts           HTTP API
shared/text.ts               matching used by the server and for offline search on the device
web/guest/GuestApp.tsx       tablet + phone experience
web/owner/OwnerApp.tsx       owner workspace
```

## Deploying (when you're ready)

Any Node host with HTTPS works (Render, Railway, Fly.io…): `npm ci && npm run build`, start with `npm start`, set `DATABASE_URL`, `PUBLIC_URL` and the keys you want. Create your real owner account with `npm run create-owner -- you@example.com "Your Name" 'a-long-password' coillemore-house` and change or remove the demo login. Nothing has been deployed.
