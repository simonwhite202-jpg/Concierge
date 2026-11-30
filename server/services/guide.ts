// House guide: versioned entries with approval (status) and visibility.
// Only status='published' AND visibility='guest' entries are ever used to answer guests.
import { notFound, type Ctx } from './context.js';

export interface GuideEntry {
  id: string;
  property_id: string;
  status: 'draft' | 'published' | 'archived';
  visibility: 'guest' | 'owner_only';
  title: string;
  body: string;
  aliases: string[];
  version: number;
  source_label: string;
  source_ref: string | null;
  origin: string;
  origin_question_id: string | null;
  embedding: number[] | null;
  embedding_model: string | null;
  updated_at: Date;
  published_at: Date | null;
}

const COLS = `id, property_id, status, visibility, title, body, aliases, version, source_label, source_ref, origin,
  origin_question_id, embedding, embedding_model, updated_at, published_at`;

export async function listGuide(ctx: Ctx, propertyId: string): Promise<GuideEntry[]> {
  return ctx.db.query(
    `select ${COLS} from guide_entries where property_id = $1
     order by case status when 'draft' then 0 when 'published' then 1 else 2 end, updated_at desc`,
    [propertyId],
  );
}

export async function guestVisibleGuide(ctx: Ctx, propertyId: string): Promise<GuideEntry[]> {
  return ctx.db.query(
    `select ${COLS} from guide_entries where property_id = $1 and status = 'published' and visibility = 'guest' order by title`,
    [propertyId],
  );
}

export async function getEntry(ctx: Ctx, id: string): Promise<GuideEntry> {
  const e = await ctx.db.one<GuideEntry>(`select ${COLS} from guide_entries where id = $1`, [id]);
  if (!e) throw notFound('Guide entry not found');
  return e;
}

async function embedInto(ctx: Ctx, e: { id: string; title: string; body: string; aliases: string[] }) {
  if (!ctx.model.embeddingModel) return;
  try {
    const [v] = (await ctx.model.embed([`${e.title}\n${e.aliases.join('\n')}\n${e.body}`], 'document')) ?? [];
    if (v) await ctx.db.query('update guide_entries set embedding = $2, embedding_model = $3 where id = $1', [e.id, JSON.stringify(v), ctx.model.embeddingModel]);
  } catch (err) {
    // Lexical retrieval still works without the vector; log and carry on.
    ctx.log.warn({ err: String(err) }, 'embedding failed');
  }
}

export interface NewEntry {
  propertyId: string;
  title: string;
  body: string;
  status?: GuideEntry['status'];
  visibility?: GuideEntry['visibility'];
  aliases?: string[];
  sourceLabel?: string;
  sourceRef?: string | null;
  origin?: 'manual' | 'import' | 'host_reply' | 'seed';
  originQuestionId?: string | null;
  ownerId?: string | null;
}

export async function createEntry(ctx: Ctx, n: NewEntry): Promise<GuideEntry> {
  const status = n.status ?? 'draft';
  const row = await ctx.db.one<{ id: string }>(
    `insert into guide_entries (property_id, status, visibility, title, body, aliases, source_label, source_ref, origin,
       origin_question_id, created_by, published_at, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$13) returning id`,
    [
      n.propertyId, status, n.visibility ?? 'guest', n.title.trim(), n.body.trim(), JSON.stringify(n.aliases ?? []),
      n.sourceLabel ?? 'House guide', n.sourceRef ?? null, n.origin ?? 'manual', n.originQuestionId ?? null,
      n.ownerId ?? null, status === 'published' ? ctx.now() : null, ctx.now(),
    ],
  );
  await ctx.db.query(
    'insert into guide_entry_versions (entry_id, version, title, body, status, edited_by) values ($1, 1, $2, $3, $4, $5)',
    [row!.id, n.title.trim(), n.body.trim(), status, n.ownerId ?? null],
  );
  await embedInto(ctx, { id: row!.id, title: n.title, body: n.body, aliases: n.aliases ?? [] });
  return getEntry(ctx, row!.id);
}

export interface EntryPatch {
  title?: string;
  body?: string;
  status?: GuideEntry['status'];
  visibility?: GuideEntry['visibility'];
  aliases?: string[];
}

/** Every change makes a new version, so the previous wording is recoverable. */
export async function updateEntry(ctx: Ctx, id: string, patch: EntryPatch, ownerId: string | null): Promise<GuideEntry> {
  const cur = await getEntry(ctx, id);
  const next = {
    title: patch.title?.trim() ?? cur.title,
    body: patch.body?.trim() ?? cur.body,
    status: patch.status ?? cur.status,
    visibility: patch.visibility ?? cur.visibility,
    aliases: patch.aliases ?? cur.aliases,
  };
  const version = cur.version + 1;
  await ctx.db.query(
    `update guide_entries set title=$2, body=$3, status=$4, visibility=$5, aliases=$6::jsonb, version=$7, updated_at=$8,
       published_at = case when $4 = 'published' and status <> 'published' then $8 else published_at end
     where id = $1`,
    [id, next.title, next.body, next.status, next.visibility, JSON.stringify(next.aliases), version, ctx.now()],
  );
  await ctx.db.query(
    'insert into guide_entry_versions (entry_id, version, title, body, status, edited_by) values ($1,$2,$3,$4,$5,$6)',
    [id, version, next.title, next.body, next.status, ownerId],
  );
  if (next.title !== cur.title || next.body !== cur.body || JSON.stringify(next.aliases) !== JSON.stringify(cur.aliases)) {
    await ctx.db.query('update guide_entries set embedding = null where id = $1', [id]);
    await embedInto(ctx, { id, ...next });
  }
  return getEntry(ctx, id);
}

export const sourceLabelOf = (e: Pick<GuideEntry, 'source_label' | 'title'>) => `${e.source_label} · ${e.title}`;

export function toPublic(e: GuideEntry) {
  return { id: e.id, title: e.title, body: e.body, sourceLabel: sourceLabelOf(e), updatedAt: new Date(e.updated_at).toISOString() };
}

export function toOwner(e: GuideEntry) {
  const { embedding, embedding_model, ...rest } = e;
  return { ...rest, embedded: Boolean(embedding), sourceLabelText: sourceLabelOf(e) };
}
