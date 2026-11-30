// Guest → host requests and host → guest replies.
import type { HostThreadItem } from '../../shared/types.js';
import type { GuestCaller } from './access.js';
import { HttpError, notFound, type Ctx } from './context.js';
import { createEntry } from './guide.js';
import { scrubPersonal } from './model.js';
import { shortCode } from './security.js';
import { isUrgent } from './urgent.js';
import { notifyOwnersOfQuestion } from './whatsapp.js';

export interface HostQuestion {
  id: string;
  property_id: string;
  guest_session_id: string;
  stay_id: string | null;
  body: string;
  status: 'pending' | 'answered' | 'closed';
  urgent: boolean;
  ref_code: string;
  created_at: Date;
}

/**
 * Saves the request exactly once per (guest session, idempotency key). A retry after a dropped
 * connection returns the same record and does not notify the host a second time.
 */
export async function createHostRequest(ctx: Ctx, guest: GuestCaller, body: string, idempotencyKey: string) {
  const text = body.trim();
  if (!text) throw new HttpError(400, 'Question is empty');
  if (text.length > 1000) throw new HttpError(400, 'Question is too long');
  if (!/^[\w-]{8,80}$/.test(idempotencyKey)) throw new HttpError(400, 'Bad idempotency key');
  const inserted = await ctx.db.one<HostQuestion>(
    `insert into host_questions (property_id, guest_session_id, stay_id, body, urgent, idempotency_key, ref_code, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (guest_session_id, idempotency_key) do nothing
     returning *`,
    [guest.property_id, guest.id, guest.stay_id, text, isUrgent(text), idempotencyKey, shortCode(4), ctx.now()],
  );
  if (!inserted) {
    const existing = await ctx.db.one<HostQuestion>('select * from host_questions where guest_session_id = $1 and idempotency_key = $2', [guest.id, idempotencyKey]);
    return { question: existing!, duplicate: true };
  }
  // Delivery to WhatsApp is best effort: the request is already saved and visible in the owner inbox.
  await notifyOwnersOfQuestion(ctx, inserted).catch((err) => ctx.log.error({ err: String(err) }, 'whatsapp notify failed'));
  return { question: inserted, duplicate: false };
}

export async function guestThread(ctx: Ctx, guestSessionId: string): Promise<HostThreadItem[]> {
  const qs = await ctx.db.query<HostQuestion>('select * from host_questions where guest_session_id = $1 order by created_at', [guestSessionId]);
  if (!qs.length) return [];
  const replies = await ctx.db.query<{ id: string; question_id: string; body: string; created_at: Date }>(
    'select id, question_id, body, created_at from host_replies where question_id = any($1::uuid[]) order by created_at',
    [qs.map((q) => q.id)],
  );
  return qs.map((q) => ({
    id: q.id,
    question: q.body,
    status: q.status,
    createdAt: new Date(q.created_at).toISOString(),
    replies: replies.filter((r) => r.question_id === q.id).map((r) => ({ id: r.id, body: r.body, createdAt: new Date(r.created_at).toISOString() })),
  }));
}

export interface ReplyInput {
  questionId: string;
  ownerId: string;
  body: string;
  audience: 'guest' | 'guest_and_guide';
  idempotencyKey: string;
  channel: 'web' | 'whatsapp';
  /** Reusable, de-personalised version for the guide (owner-reviewed in the web flow). */
  guide?: { title: string; body: string; publish: boolean };
}

/**
 * The guest always receives the host's reply as written. When the host also saves it to the
 * guide, a separate de-personalised entry is created; a private reply never changes the guide.
 */
export async function replyToQuestion(ctx: Ctx, input: ReplyInput) {
  const text = input.body.trim();
  if (!text) throw new HttpError(400, 'Reply is empty');
  const dup = await ctx.db.one<{ id: string; guide_entry_id: string | null }>('select id, guide_entry_id from host_replies where idempotency_key = $1', [input.idempotencyKey]);
  if (dup) return { replyId: dup.id, guideEntryId: dup.guide_entry_id, duplicate: true };
  const q = await ctx.db.one<HostQuestion>('select * from host_questions where id = $1', [input.questionId]);
  if (!q) throw notFound('Question not found');

  let guideEntryId: string | null = null;
  if (input.audience === 'guest_and_guide') {
    const g = input.guide ?? { title: q.body, body: scrubPersonal(text), publish: false };
    if (!g.body.trim()) throw new HttpError(400, 'Guide entry is empty');
    const entry = await createEntry(ctx, {
      propertyId: q.property_id,
      title: g.title,
      body: g.body,
      status: g.publish ? 'published' : 'draft',
      aliases: [scrubPersonal(q.body)],
      sourceLabel: 'Host answer',
      origin: 'host_reply',
      originQuestionId: q.id,
      ownerId: input.ownerId,
    });
    guideEntryId = entry.id;
  }
  const row = await ctx.db.one<{ id: string }>(
    `insert into host_replies (question_id, body, audience, guide_entry_id, owner_id, channel, idempotency_key, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (idempotency_key) do nothing returning id`,
    [q.id, text, input.audience, guideEntryId, input.ownerId, input.channel, input.idempotencyKey, ctx.now()],
  );
  if (!row) {
    // Lost a race with an identical retry; the first one wins.
    const first = await ctx.db.one<{ id: string; guide_entry_id: string | null }>('select id, guide_entry_id from host_replies where idempotency_key = $1', [input.idempotencyKey]);
    if (guideEntryId && guideEntryId !== first?.guide_entry_id) await ctx.db.query('delete from guide_entries where id = $1', [guideEntryId]);
    return { replyId: first!.id, guideEntryId: first!.guide_entry_id, duplicate: true };
  }
  await ctx.db.query(`update host_questions set status = 'answered', answered_at = $2 where id = $1`, [q.id, ctx.now()]);
  return { replyId: row.id, guideEntryId, duplicate: false };
}

export async function ownerInbox(ctx: Ctx, propertyId: string) {
  const qs = await ctx.db.query<HostQuestion & { stay_label: string | null; kind: string }>(
    `select q.*, s.label as stay_label, g.kind from host_questions q
     join guest_sessions g on g.id = q.guest_session_id
     left join stays s on s.id = q.stay_id
     where q.property_id = $1
     order by case q.status when 'pending' then 0 else 1 end, q.created_at desc limit 200`,
    [propertyId],
  );
  const replies = qs.length
    ? await ctx.db.query<{ id: string; question_id: string; body: string; audience: string; guide_entry_id: string | null; channel: string; created_at: Date }>(
        'select id, question_id, body, audience, guide_entry_id, channel, created_at from host_replies where question_id = any($1::uuid[]) order by created_at',
        [qs.map((q) => q.id)],
      )
    : [];
  return qs.map((q) => ({
    id: q.id,
    body: q.body,
    status: q.status,
    urgent: q.urgent,
    refCode: q.ref_code,
    createdAt: new Date(q.created_at).toISOString(),
    stayLabel: q.stay_label,
    from: q.kind === 'tablet' ? 'House tablet' : 'Guest phone',
    replies: replies.filter((r) => r.question_id === q.id).map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() })),
  }));
}
