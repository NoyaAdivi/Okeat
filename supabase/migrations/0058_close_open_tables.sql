-- Supabase warned (12 Dec 2026): a table in "public" has Row-Level Security turned off,
-- so anyone with the site's public key could read, change or delete it.
-- Every table the site itself uses already has RLS (migrations 0001-0057), so this
-- closes whatever was added outside them, without touching how the site works.
-- Safe to run more than once.

-- 1. Which tables are open right now (shown in the results).
select tablename as open_table
from pg_tables
where schemaname = 'public' and not rowsecurity;

-- 2. Turn RLS on for each of them. With no policies, the public key gets nothing;
--    the site's server key and the database functions keep working as before.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and not rowsecurity loop
    begin
      execute format('alter table public.%I enable row level security', t.tablename);
      raise notice 'RLS on: %', t.tablename;
    exception when insufficient_privilege then
      raise notice 'Not the owner, handled below: %', t.tablename;
    end;
  end loop;
end $$;

-- 3. spatial_ref_sys belongs to PostGIS (the map uses it) and cannot get RLS.
--    It only holds coordinate-system definitions, so reading it stays allowed,
--    but nobody from outside may change or delete it.
do $$
begin
  if to_regclass('public.spatial_ref_sys') is not null then
    revoke insert, update, delete, truncate on public.spatial_ref_sys from anon, authenticated;
  end if;
end $$;

-- 4. Check: should list nothing, or only spatial_ref_sys.
select tablename as still_open
from pg_tables
where schemaname = 'public' and not rowsecurity;
