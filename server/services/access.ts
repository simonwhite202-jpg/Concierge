// Server-side access checks. Every route resolves its caller here before touching data.
import { HttpError, notFound, type Ctx } from './context.js';
import { hashToken } from './security.js';

export interface OwnerCaller {
  id: string;
  email: string;
  name: string;
  whatsapp_number: string | null;
}

export async function ownerFromSession(ctx: Ctx, token: string | undefined): Promise<OwnerCaller> {
  if (!token) throw new HttpError(401, 'Sign in required');
  const row = await ctx.db.one<OwnerCaller>(
    `select o.id, o.email, o.name, o.whatsapp_number from owner_sessions s join owners o on o.id = s.owner_id
     where s.token_hash = $1 and s.expires_at > $2`,
    [hashToken(token), ctx.now()],
  );
  if (!row) throw new HttpError(401, 'Sign in required');
  return row;
}

/** Throws 404 (not 403) so owners cannot probe for other people's properties. */
export async function requireMember(ctx: Ctx, ownerId: string, propertyId: string) {
  const ok = await ctx.db.one('select 1 from property_members where owner_id = $1 and property_id = $2', [ownerId, propertyId]);
  if (!ok) throw notFound('Property not found');
}

export async function propertyOf(ctx: Ctx, table: 'guide_entries' | 'recommendations' | 'stays' | 'devices' | 'host_questions', id: string, ownerId: string) {
  const row = await ctx.db.one<{ property_id: string | null }>(`select property_id from ${table} where id = $1`, [id]);
  if (!row?.property_id) throw notFound();
  await requireMember(ctx, ownerId, row.property_id);
  return row.property_id;
}

export interface DeviceCaller {
  id: string;
  property_id: string;
  label: string;
}

export async function deviceFromToken(ctx: Ctx, token: string | undefined): Promise<DeviceCaller> {
  if (!token) throw new HttpError(401, 'Device not paired');
  const d = await ctx.db.one<DeviceCaller>(
    'select id, property_id, label from devices where token_hash = $1 and revoked_at is null and property_id is not null',
    [hashToken(token)],
  );
  if (!d) throw new HttpError(401, 'Device not paired');
  await ctx.db.query('update devices set last_seen_at = $2 where id = $1', [d.id, ctx.now()]);
  return d;
}

export interface GuestCaller {
  id: string;
  property_id: string;
  stay_id: string | null;
  device_id: string | null;
  kind: 'tablet' | 'phone';
}

/**
 * A guest session is valid only while: it has not been ended; its tablet (if any) is still
 * paired to the same property; and its stay (if any) is unrevoked and inside its access window.
 */
export async function guestFromToken(ctx: Ctx, token: string | undefined): Promise<GuestCaller> {
  if (!token) throw new HttpError(401, 'Guest session required');
  const g = await ctx.db.one<GuestCaller & { ended_at: Date | null; d_ok: boolean | null; s_ok: boolean | null }>(
    `select g.id, g.property_id, g.stay_id, g.device_id, g.kind, g.ended_at,
       case when g.device_id is null then null
            else (d.revoked_at is null and d.property_id = g.property_id) end as d_ok,
       case when g.stay_id is null then null
            else (s.revoked_at is null and s.access_expires_at > $2 and s.property_id = g.property_id) end as s_ok
     from guest_sessions g
     left join devices d on d.id = g.device_id
     left join stays s on s.id = g.stay_id
     where g.token_hash = $1`,
    [hashToken(token), ctx.now()],
  );
  if (!g || g.ended_at || g.d_ok === false || g.s_ok === false) throw new HttpError(401, 'This guest link has expired');
  return { id: g.id, property_id: g.property_id, stay_id: g.stay_id, device_id: g.device_id, kind: g.kind };
}

/** The stay currently in progress at a property, if any (used to give tablet guests a phone QR). */
export async function activeStay(ctx: Ctx, propertyId: string) {
  return ctx.db.one<{ id: string; access_token: string; short_code: string | null; ends_at: Date; label: string }>(
    `select id, access_token, short_code, ends_at, label from stays
     where property_id = $1 and revoked_at is null and starts_at <= $2 and access_expires_at > $2
     order by starts_at desc limit 1`,
    [propertyId, ctx.now()],
  );
}
