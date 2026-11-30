-- Concierge schema. Every property-owned record carries property_id.
-- Access is enforced in the API layer (server/services/access.ts) for every read and write;
-- the browser never talks to the database directly.

create table owners (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  whatsapp_number text,                 -- E.164 digits only, e.g. 447700900123
  wa_last_inbound_at timestamptz,       -- opens WhatsApp's 24h customer-service window
  created_at timestamptz not null default now()
);

create table owner_sessions (
  token_hash text primary key,
  owner_id uuid not null references owners(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table properties (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  area text not null default '',
  timezone text not null default 'Europe/London',
  latitude double precision,
  longitude double precision,
  branding jsonb not null default '{}',  -- monogram, wordmark, welcome, tagline, colours, hero/idle photos
  settings jsonb not null default '{}',  -- idle seconds, starter prompts, checkout time etc.
  contacts jsonb not null default '{}',  -- urgent route shown to guests
  created_at timestamptz not null default now()
);

create table property_members (
  property_id uuid not null references properties(id) on delete cascade,
  owner_id uuid not null references owners(id) on delete cascade,
  role text not null default 'owner',
  primary key (property_id, owner_id)
);

create table devices (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references properties(id) on delete set null,
  label text not null default 'House tablet',
  token_hash text not null unique,
  paired_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_seen_at timestamptz
);

create table pairing_codes (
  code text primary key,
  property_id uuid not null references properties(id) on delete cascade,
  label text not null default 'House tablet',
  created_by uuid references owners(id),
  expires_at timestamptz not null,
  used_at timestamptz,
  device_id uuid references devices(id)
);

create table stays (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties(id) on delete cascade,
  label text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  access_expires_at timestamptz not null,
  access_token text not null unique,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table guest_sessions (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties(id) on delete cascade,
  stay_id uuid references stays(id) on delete cascade,
  device_id uuid references devices(id) on delete cascade,
  kind text not null check (kind in ('tablet', 'phone')),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  last_seen_at timestamptz
);

create table guide_entries (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  visibility text not null default 'guest' check (visibility in ('guest', 'owner_only')),
  title text not null,
  body text not null,
  aliases jsonb not null default '[]',   -- other ways guests have asked this
  version integer not null default 1,
  source_label text not null default 'House guide',
  source_ref text,                       -- e.g. "Coillemore House — Playing Music, p.1"
  origin text not null default 'manual' check (origin in ('manual', 'import', 'host_reply', 'seed')),
  origin_question_id uuid,
  embedding jsonb,
  embedding_model text,
  created_by uuid references owners(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);
create index guide_entries_property on guide_entries(property_id, status, visibility);

create table guide_entry_versions (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references guide_entries(id) on delete cascade,
  version integer not null,
  title text not null,
  body text not null,
  status text not null,
  edited_by uuid references owners(id),
  created_at timestamptz not null default now()
);

create table guide_imports (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties(id) on delete cascade,
  filename text not null,
  page_count integer not null default 0,
  unreadable_pages jsonb not null default '[]',
  draft_count integer not null default 0,
  created_by uuid references owners(id),
  created_at timestamptz not null default now()
);

create table host_questions (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties(id) on delete cascade,
  guest_session_id uuid not null references guest_sessions(id) on delete cascade,
  stay_id uuid references stays(id) on delete set null,
  body text not null,
  status text not null default 'pending' check (status in ('pending', 'answered', 'closed')),
  urgent boolean not null default false,
  idempotency_key text not null,
  ref_code text not null,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  unique (guest_session_id, idempotency_key)
);
create index host_questions_property on host_questions(property_id, status, created_at);

create table host_replies (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references host_questions(id) on delete cascade,
  body text not null,
  audience text not null check (audience in ('guest', 'guest_and_guide')),
  guide_entry_id uuid references guide_entries(id) on delete set null,
  owner_id uuid references owners(id),
  channel text not null default 'web' check (channel in ('web', 'whatsapp')),
  idempotency_key text unique,
  created_at timestamptz not null default now()
);

create table claim_links (
  token_hash text primary key,
  guest_session_id uuid not null references guest_sessions(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table recommendations (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties(id) on delete cascade,
  title text not null,
  place text not null default '',
  description text not null default '',
  photo_url text,
  moods jsonb not null default '[]',      -- food | outdoors | stories
  pace jsonb not null default '["easy"]', -- easy | full_day
  weather text not null default 'any' check (weather in ('any', 'dry', 'sheltered')),
  transport jsonb not null default '["car"]', -- car | on_foot (on_foot = host-confirmed walk from the house)
  access_note text not null default '',
  latitude double precision,
  longitude double precision,
  coords_verified boolean not null default false,
  official_url text,
  sort_order integer not null default 0,
  active boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table saved_ideas (
  guest_session_id uuid not null references guest_sessions(id) on delete cascade,
  recommendation_id uuid not null references recommendations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (guest_session_id, recommendation_id)
);

create table media (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties(id) on delete cascade,
  content_type text not null,
  data_base64 text not null,
  created_at timestamptz not null default now()
);

-- WhatsApp bookkeeping
create table whatsapp_messages (
  wamid text primary key,
  owner_id uuid references owners(id) on delete cascade,
  question_id uuid references host_questions(id) on delete cascade,
  kind text not null,
  created_at timestamptz not null default now()
);

create table whatsapp_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references owners(id) on delete cascade,
  question_id uuid not null references host_questions(id) on delete cascade,
  body text not null,
  state text not null default 'pending' check (state in ('pending', 'sent', 'cancelled')),
  guide_entry_id uuid references guide_entries(id) on delete set null,
  created_at timestamptz not null default now()
);

create table processed_webhooks (
  message_id text primary key,
  created_at timestamptz not null default now()
);
