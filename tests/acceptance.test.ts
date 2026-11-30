import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../server/services/security.js';
import { OWNER, publishMusic, setup } from './helpers.js';

let h: Awaited<ReturnType<typeof setup>>;
afterEach(() => h?.close());

describe('answer visibility', () => {
  it('uses only published, guest-visible entries and names the source', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const phone = await h.phoneGuest(await h.stayToken());

    // Music fixture is seeded as a draft → not used yet
    expect((await phone.ask('Can I play Spotify through the speakers?')).kind).toBe('unknown');
    // Owner-only notes are never retrieved
    expect((await phone.ask('Awaiting confirmation from the owner')).kind).toBe('unknown');

    await publishMusic(h, owner);
    const a = await phone.ask('Can I play Spotify through the speakers?');
    expect(a.kind).toBe('answered');
    expect(a.steps.join(' ')).toContain('BLUE');
    expect(a.steps).toHaveLength(5);
    expect(a.sources[0].label).toBe('House guide · Playing music');

    // An exact device name is not in the source → the guest is offered the host
    const name = await phone.ask('What is the exact Bluetooth device name of the amplifier?');
    expect(name.offerHost).toBe(true);
    expect(name.kind === 'unknown' || name.kind === 'partial').toBe(true);

    // Unpublish → immediately gone
    const music = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/guide`)).json.entries.find((e: any) => e.title === 'Playing music');
    await owner('PATCH', `/api/owner/guide/${music.id}`, { status: 'archived' });
    expect((await phone.ask('How do I play music from my phone?')).kind).toBe('unknown');
  });

  it('a private late-checkout reply never changes the general checkout answer', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const a = await h.phoneGuest(await h.stayToken());
    const b = await h.phoneGuest(await h.stayToken());
    await a.askHost('Could we have a late checkout on Sunday?');
    const [q] = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/inbox`)).json.questions;
    await owner('POST', `/api/owner/questions/${q.id}/reply`, { body: 'Yes, you can stay until 1pm on Sunday.', audience: 'guest', idempotencyKey: 'late-123456' });

    expect((await a.thread())[0].replies[0].body).toContain('1pm');
    expect(await b.thread()).toEqual([]); // other phone, other private thread
    const std = await b.ask('What time is checkout?');
    expect(std.kind).toBe('unknown');
    expect(JSON.stringify(std)).not.toContain('1pm');
    const guide = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/guide`)).json.entries;
    expect(guide.some((e: any) => e.body.includes('1pm'))).toBe(false);
  });

  it('edits to a published entry are used for the next question, from a fresh device', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const e = (await owner('POST', `/api/owner/properties/${h.seeded.propertyId}/guide`, { title: 'Wet boots', body: 'Put wet boots on the rack in the porch.', status: 'published' })).json;
    const { deviceToken } = await h.pairTablet(owner);
    expect((await (await h.tabletGuest(deviceToken)).ask('Where do wet boots go?')).text).toContain('porch');

    await owner('PATCH', `/api/owner/guide/${e.id}`, { body: 'Put wet boots on the heated rack in the boot room.' });
    const { deviceToken: t2 } = await h.pairTablet(owner);
    const a = await (await h.tabletGuest(t2)).ask('Where should wet boots go?');
    expect(a.text).toContain('boot room');
    expect(a.text).not.toContain('porch');
    const versions = (await owner('GET', `/api/owner/guide/${e.id}/versions`)).json.versions;
    expect(versions.map((v: any) => v.version)).toEqual([2, 1]);
  });
});

describe('access', () => {
  it('stay expiry and early checkout end guest access', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const token = await h.stayToken();
    const phone = await h.phoneGuest(token);
    expect((await phone('GET', '/api/guest/home')).status).toBe(200);

    h.setClock(new Date('2026-12-30T10:00:00Z')); // after access_expires_at
    expect((await phone('GET', '/api/guest/home')).status).toBe(401);
    await expect(h.phoneGuest(token)).rejects.toMatchObject({ status: 401 });

    h.setClock(new Date('2026-12-01T10:00:00Z'));
    expect((await phone('GET', '/api/guest/home')).status).toBe(200);
    const stays = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/stays`)).json.stays;
    await owner('POST', `/api/owner/stays/${stays[0].id}/end`);
    expect((await phone('GET', '/api/guest/home')).status).toBe(401);
  });

  it('a reassigned tablet loses its old sessions and only sees the new property', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const { deviceToken, deviceId } = await h.pairTablet(owner);
    const tablet = await h.tabletGuest(deviceToken);
    await tablet.askHost('Private question at Coillemore');

    const second = (await owner('POST', '/api/owner/properties', { name: 'Shore Cottage', area: 'Applecross' })).json.id;
    await owner('POST', `/api/owner/properties/${second}/guide`, { title: 'Wifi', body: 'The Wi-Fi password is on the router.', status: 'published' });
    await owner('POST', `/api/owner/devices/${deviceId}/reassign`, { propertyId: second });

    expect((await tablet('GET', '/api/guest/thread')).status).toBe(401);
    const next = await h.tabletGuest(deviceToken);
    const home = (await next('GET', '/api/guest/home')).json;
    expect(home.property.name).toBe('Shore Cottage');
    expect(await next.thread()).toEqual([]);
    expect(home.guide.map((g: any) => g.title)).toEqual(['Wifi']);

    await owner('POST', `/api/owner/devices/${deviceId}/revoke`);
    expect((await next('GET', '/api/guest/home')).status).toBe(401);
    expect((await h.call('POST', '/api/guest/session', {}, { 'x-device-token': deviceToken })).status).toBe(401);
  });

  it('owners only see their own properties', async () => {
    h = await setup();
    await h.db.query('insert into owners (email, name, password_hash) values ($1,$2,$3)', ['other@example.com', 'Other', await hashPassword('pw-other-123')]);
    const other = await h.ownerLogin('other@example.com', 'pw-other-123');
    expect((await other('GET', '/api/owner/me')).json.properties).toEqual([]);
    expect((await other('GET', `/api/owner/properties/${h.seeded.propertyId}/inbox`)).status).toBe(404);
    expect((await h.call('GET', `/api/owner/properties/${h.seeded.propertyId}/inbox`)).status).toBe(401);
  });

  it('pairing codes work once', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const { code } = (await owner('POST', `/api/owner/properties/${h.seeded.propertyId}/pairing-codes`, {})).json;
    expect((await h.call('POST', '/api/pair', { code })).status).toBe(200);
    expect((await h.call('POST', '/api/pair', { code })).status).toBe(400);
  });
});

describe('duplicate submissions', () => {
  it('a retried guest request with the same key creates one question and one notification', async () => {
    h = await setup();
    const phone = await h.phoneGuest(await h.stayToken());
    const before = h.wa.sent.length;
    const r1 = await phone.askHost('Is there a cot?', 'retry-key-0001');
    const r2 = await phone.askHost('Is there a cot?', 'retry-key-0001');
    expect(r1.json.id).toBe(r2.json.id);
    expect(r2.json.duplicate).toBe(true);
    expect((await phone.thread()).length).toBe(1);
    expect(h.wa.sent.length - before).toBe(1);
  });

  it('a double-tapped owner reply is saved once', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const phone = await h.phoneGuest(await h.stayToken());
    await phone.askHost('Is there a cot?');
    const [q] = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/inbox`)).json.questions;
    const body = { body: 'Yes, in the hall cupboard.', audience: 'guest_and_guide', idempotencyKey: 'tap-tap-0001', guide: { title: 'Is there a cot?', body: 'A travel cot is in the hall cupboard.', publish: true } };
    const [x, y] = await Promise.all([owner('POST', `/api/owner/questions/${q.id}/reply`, body), owner('POST', `/api/owner/questions/${q.id}/reply`, body)]);
    expect(x.json.replyId).toBe(y.json.replyId);
    expect((await phone.thread())[0].replies).toHaveLength(1);
    const cots = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/guide`)).json.entries.filter((e: any) => e.title === 'Is there a cot?');
    expect(cots).toHaveLength(1);
  });

  it('WhatsApp webhook retries and double taps act once', async () => {
    h = await setup();
    const phone = await h.phoneGuest(await h.stayToken());
    await phone.askHost('Is there a cot?');
    const note = h.wa.sent.at(-1)!;
    const msg = { id: 'wamid.dup1', from: OWNER.wa, type: 'text', text: { body: 'Yes, in the hall cupboard.' }, context: { id: note.wamid } };
    await h.webhook([msg]);
    await h.webhook([msg]); // Meta redelivery
    const buttons = h.wa.sent.filter((s) => s.kind === 'buttons');
    expect(buttons).toHaveLength(1);
    const send = buttons[0].buttons![0].id;
    await h.webhook([{ id: 'wamid.tap1', from: OWNER.wa, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: send } } }]);
    await h.webhook([{ id: 'wamid.tap2', from: OWNER.wa, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: send } } }]);
    expect((await phone.thread())[0].replies).toHaveLength(1);
    expect(h.wa.sent.at(-1)!.text).toContain('already been handled');
  });

  it('rejects unsigned webhooks and ignores unknown senders', async () => {
    h = await setup();
    const bad = await h.app.inject({ method: 'POST', url: '/api/whatsapp/webhook', payload: { entry: [] }, headers: { 'x-hub-signature-256': 'sha256=00' } });
    expect(bad.statusCode).toBe(401);
    const before = h.wa.sent.length;
    await h.webhook([{ id: 'wamid.stranger', from: '15550001111', type: 'text', text: { body: 'hello' } }]);
    expect(h.wa.sent.length).toBe(before);
    const verify = await h.call('GET', '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42');
    expect(verify.json).toBe(42);
  });

  it('with several open questions the host is asked which one, and a #code picks it', async () => {
    h = await setup();
    const phone = await h.phoneGuest(await h.stayToken());
    await phone.askHost('Is there a cot?');
    await phone.askHost('Can we bring a dog?');
    await h.webhook([{ id: 'wamid.amb', from: OWNER.wa, type: 'text', text: { body: 'Yes' } }]);
    expect(h.wa.sent.at(-1)!.text).toContain('2 open questions');
    const ref = h.wa.sent.at(-1)!.text.match(/#(\w{4}) Can we bring a dog/)![1];
    await h.webhook([{ id: 'wamid.ref', from: OWNER.wa, type: 'text', text: { body: `#${ref} Yes, dogs are welcome downstairs.` } }]);
    expect(h.wa.sent.at(-1)!.text).toContain('dog');
    expect(h.wa.sent.at(-1)!.kind).toBe('buttons');
  });
});

describe('urgent questions', () => {
  it('show the configured contact route immediately', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    await owner('PATCH', `/api/owner/properties/${h.seeded.propertyId}`, { contacts: { urgentText: 'Call your host', phone: '07700 900123' } });
    const phone = await h.phoneGuest(await h.stayToken());
    const r = await phone('POST', '/api/guest/ask', { question: 'I can smell gas in the kitchen' });
    expect(r.json.answer.urgent).toBe(true);
    expect(r.json.contacts.phone).toBe('07700 900123');
    expect(r.json.contacts.emergency).toContain('999');
  });
});
