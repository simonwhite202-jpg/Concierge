// WhatsApp as the host's channel: guest questions arrive on the host's WhatsApp; the host
// answers by replying to that message, then taps "Reply to guest only" or "Reply & add to guide".
import type { Ctx } from './context.js';
import { getEntry, updateEntry } from './guide.js';
import type { HostQuestion } from './questions.js';
import { replyToQuestion } from './questions.js';

const WINDOW_MS = 23.5 * 60 * 60 * 1000; // stay just inside Meta's 24h customer-service window

interface OwnerRow {
  id: string;
  name: string;
  whatsapp_number: string;
  wa_last_inbound_at: Date | null;
}

export async function notifyOwnersOfQuestion(ctx: Ctx, q: HostQuestion) {
  if (!ctx.whatsapp) return;
  const prop = await ctx.db.one<{ name: string }>('select name from properties where id = $1', [q.property_id]);
  const owners = await ctx.db.query<OwnerRow>(
    `select o.id, o.name, o.whatsapp_number, o.wa_last_inbound_at from owners o
     join property_members m on m.owner_id = o.id where m.property_id = $1 and o.whatsapp_number is not null`,
    [q.property_id],
  );
  for (const o of owners) {
    const inWindow = o.wa_last_inbound_at && ctx.now().getTime() - new Date(o.wa_last_inbound_at).getTime() < WINDOW_MS;
    let wamid: string;
    if (inWindow) {
      wamid = await ctx.whatsapp.sendText(
        o.whatsapp_number,
        `${q.urgent ? '⚠️ URGENT · ' : ''}Guest question at ${prop?.name} (#${q.ref_code}):\n\n"${q.body}"\n\nReply to this message to answer.`,
      );
    } else {
      // Outside the window Meta only allows pre-approved templates. See docs/WHATSAPP.md.
      wamid = await ctx.whatsapp.sendTemplate(o.whatsapp_number, [prop?.name ?? 'your property', `#${q.ref_code}`, (q.urgent ? 'URGENT: ' : '') + q.body]);
    }
    if (wamid) await ctx.db.query('insert into whatsapp_messages (wamid, owner_id, question_id, kind) values ($1,$2,$3,$4) on conflict do nothing', [wamid, o.id, q.id, 'question']);
  }
}

// ---------- inbound ----------

interface WaInbound {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  context?: { id: string };
  interactive?: { type: string; button_reply?: { id: string; title: string } };
  button?: { payload: string; text: string };
}

export function extractMessages(payload: any): WaInbound[] {
  const out: WaInbound[] = [];
  for (const entry of payload?.entry ?? []) for (const ch of entry?.changes ?? []) for (const m of ch?.value?.messages ?? []) out.push(m);
  return out;
}

export async function handleWebhook(ctx: Ctx, payload: any) {
  for (const m of extractMessages(payload)) {
    // Meta retries deliveries; process each message id once.
    const fresh = await ctx.db.one('insert into processed_webhooks (message_id) values ($1) on conflict do nothing returning message_id', [m.id]);
    if (!fresh) continue;
    try {
      await handleMessage(ctx, m);
    } catch (err) {
      ctx.log.error({ err: String(err), id: m.id }, 'whatsapp message handling failed');
    }
  }
}

async function say(ctx: Ctx, to: string, text: string) {
  await ctx.whatsapp?.sendText(to, text);
}

async function handleMessage(ctx: Ctx, m: WaInbound) {
  const owner = await ctx.db.one<OwnerRow>('select id, name, whatsapp_number, wa_last_inbound_at from owners where whatsapp_number = $1', [m.from]);
  if (!owner) return; // only registered hosts can use this number
  await ctx.db.query('update owners set wa_last_inbound_at = $2 where id = $1', [owner.id, ctx.now()]);

  const action = m.interactive?.button_reply?.id ?? m.button?.payload;
  if (action) return handleAction(ctx, owner, action);
  if (m.type !== 'text' || !m.text?.body?.trim()) {
    return say(ctx, m.from, 'Please answer guests with a text message (reply to their question).');
  }

  const q = await resolveQuestion(ctx, owner, m);
  if (!q) return;
  await ctx.db.query(`update whatsapp_drafts set state = 'cancelled' where owner_id = $1 and question_id = $2 and state = 'pending'`, [owner.id, q.id]);
  const draft = await ctx.db.one<{ id: string }>('insert into whatsapp_drafts (owner_id, question_id, body) values ($1,$2,$3) returning id', [owner.id, q.id, m.text.body.trim()]);
  const wamid = await ctx.whatsapp?.sendButtons(m.from, `Your answer to #${q.ref_code} "${truncate(q.body, 120)}":\n\n${truncate(m.text.body.trim(), 600)}\n\nHow should I send it?`, [
    { id: `send:${draft!.id}`, title: 'Reply to guest only' },
    { id: `save:${draft!.id}`, title: 'Reply & add to guide' },
    { id: `cancel:${draft!.id}`, title: 'Cancel' },
  ]);
  if (wamid) await ctx.db.query('insert into whatsapp_messages (wamid, owner_id, question_id, kind) values ($1,$2,$3,$4) on conflict do nothing', [wamid, owner.id, q.id, 'draft']);
}

async function resolveQuestion(ctx: Ctx, owner: OwnerRow, m: WaInbound): Promise<HostQuestion | null> {
  const member = `and q.property_id in (select property_id from property_members where owner_id = $2)`;
  // 1. Swipe-reply to our notification: WhatsApp gives us the original message id.
  if (m.context?.id) {
    const q = await ctx.db.one<HostQuestion>(
      `select q.* from whatsapp_messages w join host_questions q on q.id = w.question_id where w.wamid = $1 ${member}`,
      [m.context.id, owner.id],
    );
    if (q) return q;
  }
  // 2. "#K7QM ..." reference code typed by the host.
  const ref = m.text?.body.match(/#([A-Z2-9]{4})\b/i)?.[1]?.toUpperCase();
  if (ref) {
    const q = await ctx.db.one<HostQuestion>(`select q.* from host_questions q where q.ref_code = $1 ${member} order by created_at desc limit 1`, [ref, owner.id]);
    if (q) return q;
  }
  // 3. Exactly one open question: unambiguous.
  const pending = await ctx.db.query<HostQuestion>(`select q.* from host_questions q where q.status = 'pending' ${member.replace('$2', '$1')} order by created_at`, [owner.id]);
  if (pending.length === 1) return pending[0];
  if (!pending.length) {
    await say(ctx, owner.whatsapp_number, 'There are no open guest questions right now. To answer an earlier one, swipe to reply to it.');
  } else {
    await say(
      ctx,
      owner.whatsapp_number,
      `You have ${pending.length} open questions. Swipe to reply to the one you're answering, or start your message with its code:\n\n` +
        pending.map((p) => `#${p.ref_code} ${truncate(p.body, 60)}`).join('\n'),
    );
  }
  return null;
}

async function handleAction(ctx: Ctx, owner: OwnerRow, action: string) {
  const [verb, id] = action.split(':');
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return;
  const to = owner.whatsapp_number;

  if (verb === 'send' || verb === 'save' || verb === 'cancel') {
    // Conditional transition: a double tap or webhook retry can only act once.
    const draft = await ctx.db.one<{ id: string; question_id: string; body: string }>(
      `update whatsapp_drafts set state = $3 where id = $1 and owner_id = $2 and state = 'pending' returning id, question_id, body`,
      [id, owner.id, verb === 'cancel' ? 'cancelled' : 'sent'],
    );
    if (!draft) return say(ctx, to, 'That answer has already been handled.');
    if (verb === 'cancel') return say(ctx, to, 'Cancelled. Nothing was sent to the guest.');
    const q = await ctx.db.one<HostQuestion>('select * from host_questions where id = $1', [draft.question_id]);
    if (verb === 'send') {
      await replyToQuestion(ctx, { questionId: draft.question_id, ownerId: owner.id, body: draft.body, audience: 'guest', idempotencyKey: `wa-${draft.id}`, channel: 'whatsapp' });
      return say(ctx, to, `Sent to the guest ✓ (#${q?.ref_code}). The house guide is unchanged.`);
    }
    // save: guest gets the reply as written; the guide gets a de-personalised draft to approve.
    const g = await ctx.model.generalize(q!.body, draft.body);
    const r = await replyToQuestion(ctx, {
      questionId: draft.question_id,
      ownerId: owner.id,
      body: draft.body,
      audience: 'guest_and_guide',
      idempotencyKey: `wa-${draft.id}`,
      channel: 'whatsapp',
      guide: { title: g.title, body: g.body || draft.body, publish: false },
    });
    await ctx.db.query('update whatsapp_drafts set guide_entry_id = $2 where id = $1', [draft.id, r.guideEntryId]);
    const entry = r.guideEntryId ? await getEntry(ctx, r.guideEntryId) : null;
    if (!entry) return say(ctx, to, 'Sent to the guest ✓');
    return ctx.whatsapp?.sendButtons(
      to,
      `Sent to the guest ✓\n\nHere's the version for the house guide, with personal details removed:\n\n*${entry.title}*\n${truncate(entry.body, 700)}\n\nPublish it so future guests get this answer? To change the wording first: ${ctx.config.publicUrl}/owner#guide/${entry.id}`,
      [
        { id: `publish:${entry.id}`, title: 'Publish to guide' },
        { id: `keep:${entry.id}`, title: 'Keep as draft' },
      ],
    );
  }

  if (verb === 'publish' || verb === 'keep') {
    const entry = await getEntry(ctx, id).catch(() => null);
    if (!entry) return;
    const isMember = await ctx.db.one('select 1 from property_members where owner_id = $1 and property_id = $2', [owner.id, entry.property_id]);
    if (!isMember) return;
    if (verb === 'keep') return say(ctx, to, `Kept as a draft. Edit or publish it any time: ${ctx.config.publicUrl}/owner#guide/${entry.id}`);
    if (entry.status !== 'published') await updateEntry(ctx, entry.id, { status: 'published' }, owner.id);
    return say(ctx, to, `Published ✓ "${entry.title}" is now in the house guide for future guests.`);
  }
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Exported for the owner "send test message" button.
export async function sendTestMessage(ctx: Ctx, to: string) {
  if (!ctx.whatsapp) throw new Error('WhatsApp is not configured on the server');
  return ctx.whatsapp.sendTemplate(to, ['your property', '#TEST', 'This is a test message from Concierge. Reply to it and you will get the answer buttons.']);
}

