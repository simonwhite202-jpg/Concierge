import { afterEach, describe, expect, it } from 'vitest';
import { NO_ANSWER } from '../shared/types.js';
import { OWNER, setup } from './helpers.js';

let h: Awaited<ReturnType<typeof setup>>;
afterEach(() => h?.close());

describe('core loop: tablet → host → guide → next guest', () => {
  it('works end to end with the host answering on WhatsApp', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const { deviceToken } = await h.pairTablet(owner);
    const tablet = await h.tabletGuest(deviceToken);

    // 1. Unanswered question → fallback offering the host
    const a1 = await tablet.ask('Where should we put wet boots?');
    expect(a1.kind).toBe('unknown');
    expect(a1.text).toBe(NO_ANSWER);
    expect(a1.offerHost).toBe(true);

    // 2. Ask my host → saved, then WhatsApp template to the owner
    const sent = await tablet.askHost('Where should we put wet boots?');
    expect(sent.status).toBe(200);
    expect(sent.json.status).toBe('sent');
    expect(sent.json.claimUrl).toMatch(/^https:\/\/concierge\.test\/c\//);
    const note = h.wa.sent.at(-1)!;
    expect(note.kind).toBe('template'); // owner has not messaged in 24h → template
    expect(note.to).toBe(OWNER.wa);
    expect(note.text).toContain('wet boots');

    // Owner's web inbox shows it too
    const inbox = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/inbox`)).json.questions;
    expect(inbox[0]).toMatchObject({ status: 'pending', from: 'House tablet' });

    // 3. Owner swipe-replies on WhatsApp → gets the two choices
    await h.webhook([{ id: 'wamid.in1', from: OWNER.wa, type: 'text', text: { body: 'Hi Sarah! Leave wet boots on the rack in the boot room by the back door. Thanks, Simon' }, context: { id: note.wamid } }]);
    const choice = h.wa.sent.at(-1)!;
    expect(choice.kind).toBe('buttons');
    expect(choice.buttons!.map((b) => b.title)).toEqual(['Reply to guest only', 'Reply & add to guide', 'Cancel']);
    expect(choice.buttons!.every((b) => b.title.length <= 20)).toBe(true);

    // 4. "Reply & add to guide" → guest gets the reply; a de-personalised draft is offered
    const save = choice.buttons![1].id;
    await h.webhook([{ id: 'wamid.in2', from: OWNER.wa, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: save, title: 'x' } } }]);
    const preview = h.wa.sent.at(-1)!;
    expect(preview.text).toContain('Sent to the guest');
    expect(preview.text).not.toContain('Sarah');
    expect(preview.text).not.toContain('Simon');

    // The tablet guest claims the reply on their phone
    const claimToken = sent.json.claimUrl.split('/c/')[1];
    const claimed = await h.call('POST', '/api/guest/claim', { claimToken });
    const phone = h.guestClient(claimed.json.guestToken);
    const thread = await phone.thread();
    expect(thread[0].replies[0].body).toContain('boot room');
    // The claim link is single use
    expect((await h.call('POST', '/api/guest/claim', { claimToken })).status).toBe(401);

    // Before publishing, the draft is not used for answers
    const fresh0 = await h.tabletGuest(deviceToken);
    expect((await fresh0.ask('Where do muddy wellies go?')).kind).toBe('unknown');

    // 5. Publish from WhatsApp
    await h.webhook([{ id: 'wamid.in3', from: OWNER.wa, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: preview.buttons![0].id, title: 'Publish to guide' } } }]);
    expect(h.wa.sent.at(-1)!.text).toContain('Published');

    // 6. A fresh guest session asks a paraphrase and gets the host's approved answer
    const fresh = await h.tabletGuest(deviceToken);
    const a2 = await fresh.ask('Where do muddy wellies go?');
    expect(a2.kind).toBe('answered');
    expect(a2.text).toContain('boot room');
    expect(a2.text).not.toContain('Sarah');
    expect(a2.sources[0].label).toMatch(/^Host answer · /);
  });

  it('works end to end with the host answering in the owner web view', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const phone = await h.phoneGuest(await h.stayToken());
    await phone.askHost('Is there a hairdryer?');
    const [q] = (await owner('GET', `/api/owner/properties/${h.seeded.propertyId}/inbox`)).json.questions;
    const suggestion = (await owner('POST', `/api/owner/questions/${q.id}/suggest-guide`, { body: 'Hi Tom, yes: there is a hairdryer in the top drawer of each bedroom.' })).json;
    expect(suggestion.body).not.toMatch(/Tom/);
    const r = await owner('POST', `/api/owner/questions/${q.id}/reply`, {
      body: 'Hi Tom, yes: there is a hairdryer in the top drawer of each bedroom.',
      audience: 'guest_and_guide',
      idempotencyKey: 'reply-12345',
      guide: { title: 'Is there a hairdryer?', body: 'There is a hairdryer in the top drawer of each bedroom.', publish: true },
    });
    expect(r.status).toBe(200);
    expect((await phone.thread())[0].replies[0].body).toContain('Hi Tom');
    const other = await h.phoneGuest(await h.stayToken());
    const a = await other.ask('Where can I find a hair dryer?');
    expect(a.kind).not.toBe('unknown');
    expect(a.text).toContain('top drawer');
  });
});
