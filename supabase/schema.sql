-- Wanas schema (was db/schema.ts under Netlify Database)
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  owner text not null,
  title text not null,
  updated_at timestamptz not null default now()
);
create index if not exists conversations_owner_idx on public.conversations (owner);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null,
  content text not null,
  image_mime text,
  image_data text,
  created_at timestamptz not null default now()
);
create index if not exists messages_conversation_idx on public.messages (conversation_id);

create table if not exists public.preferences (
  owner text primary key,
  settings jsonb not null
);

-- The API reaches Postgres directly; the Data API is not used by the app, so nothing is exposed.
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.preferences enable row level security;
