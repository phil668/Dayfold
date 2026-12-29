-- Dayfold Multi-Device Cloud Sync Schema for Supabase
-- Run this once in your Supabase Dashboard -> SQL Editor.
-- Then enter your Project URL, API Key (anon/service key), and Workspace ID in Dayfold Settings -> Cloud sync.

create table if not exists public.dayfold_sync_workspaces (
  workspace_id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  revision bigint not null default 1
);

-- Optional: enable Row Level Security if exposing via anon key.
-- For personal single-user or team-shared workspace keys, configure policies matching your auth setup:
alter table public.dayfold_sync_workspaces enable row level security;

-- Example policy for a private personal Supabase project using anon key:
-- (Replace with `auth.uid() = owner_id` if you add Supabase Auth.)
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'dayfold_sync_workspaces'
      and policyname = 'dayfold_sync_rw'
  ) then
    create policy dayfold_sync_rw
      on public.dayfold_sync_workspaces
      for all
      using (true)
      with check (true);
  end if;
end $$;

-- Custom REST API contract (if using "Custom API" provider instead of Supabase):
--   GET {endpoint}?workspaceId={workspaceId}
--     Headers: Authorization: Bearer <token> (optional), X-Dayfold-Workspace: <workspaceId>
--     Response 200: { "payload": { ...SyncPayload }, "updatedAt": "...", "revision": 1 }
--     Response 404: empty/new workspace (first push initializes it)
--
--   PUT {endpoint}?workspaceId={workspaceId}
--     Headers: Content-Type: application/json, Authorization: Bearer <token> (optional), X-Dayfold-Workspace: <workspaceId>
--     Body: { "workspaceId": "...", "updatedAt": "...", "payload": { ...SyncPayload } }
--     Response 200/201/204
