-- Okeat: more to learn from, for the admin, never about a person.
--   * where visits come from (only the name of the site, like mako.co.il) and whether it was a phone or a computer
--   * searches that found nothing, places people open, and filters people use: counted per day, without who
-- Run once in Supabase → SQL Editor → Run. Safe to run again.

-- ---------- 1. visits: source and device ----------
alter table site_visits add column if not exists source text;
alter table site_visits add column if not exists device text;
create index if not exists site_visits_started_source on site_visits (started, source);

drop function if exists log_visit(text, int, int, boolean);
create or replace function log_visit(p_sid text, p_seconds int, p_pages int, p_signed boolean,
                                     p_source text default null, p_device text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  -- only a site name (letters, digits, dots and dashes), never a full address
  v_source text := case when lower(coalesce(p_source, '')) ~ '^[a-z0-9.-]{2,40}$' then lower(p_source) else null end;
  v_device text := case when p_device in ('phone', 'tablet', 'computer') then p_device else null end;
begin
  if length(coalesce(p_sid, '')) not between 8 and 40 then return; end if;
  insert into site_visits (sid, seconds, pages, signed_in, source, device)
  values (p_sid, least(greatest(coalesce(p_seconds, 0), 0), 120), greatest(least(coalesce(p_pages, 1), 20), 1), coalesce(p_signed, false), v_source, v_device)
  on conflict (sid) do update
     set seconds = site_visits.seconds + least(greatest(coalesce(p_seconds, 0), 0), 120),
         pages = site_visits.pages + least(greatest(coalesce(p_pages, 0), 0), 20),
         signed_in = site_visits.signed_in or coalesce(p_signed, false),
         source = coalesce(site_visits.source, v_source),
         device = coalesce(site_visits.device, v_device),
         last_seen = now();
  if random() < 0.002 then delete from site_visits where started < now() - interval '180 days'; end if;
end; $$;
revoke execute on function log_visit(text, int, int, boolean, text, text) from public;
grant execute on function log_visit(text, int, int, boolean, text, text) to anon, authenticated;

-- ---------- 2. searches that found nothing ----------
create table if not exists search_misses (
  term  text not null check (length(term) between 2 and 40),
  day   date not null default (now() at time zone 'Asia/Jerusalem')::date,
  times int not null default 1,
  primary key (term, day)
);
alter table search_misses enable row level security;

create or replace function log_search_miss(p_term text) returns void
language plpgsql security definer set search_path = public as $$
declare v text := lower(trim(p_term));
begin
  -- like log_search: no numbers or emails, so no phone numbers or addresses are kept
  if length(v) not between 2 and 40 or v ~ '[0-9@]' then return; end if;
  insert into search_misses (term) values (v)
  on conflict (term, day) do update set times = search_misses.times + 1;
  if random() < 0.002 then delete from search_misses where day < current_date - 180; end if;
end; $$;
revoke execute on function log_search_miss(text) from public;
grant execute on function log_search_miss(text) to anon, authenticated;

-- ---------- 3. places people open ----------
create table if not exists place_views (
  place_id uuid not null references places(id) on delete cascade,
  day      date not null default (now() at time zone 'Asia/Jerusalem')::date,
  views    int not null default 1,
  primary key (place_id, day)
);
alter table place_views enable row level security;

create or replace function log_place_view(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_id is null or not exists (select 1 from places where id = p_id and not removed) then return; end if;
  insert into place_views (place_id) values (p_id)
  on conflict (place_id, day) do update set views = place_views.views + 1;
  if random() < 0.001 then delete from place_views where day < current_date - 365; end if;
end; $$;
revoke execute on function log_place_view(uuid) from public;
grant execute on function log_place_view(uuid) to anon, authenticated;

-- ---------- 4. filters people turn on ----------
create table if not exists filter_uses (
  name text not null check (name ~ '^[a-z_:]{2,40}$'),
  day  date not null default (now() at time zone 'Asia/Jerusalem')::date,
  uses int not null default 1,
  primary key (name, day)
);
alter table filter_uses enable row level security;

create or replace function log_filter(p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare v text := lower(coalesce(p_name, ''));
begin
  if v !~ '^[a-z_:]{2,40}$' then return; end if;
  insert into filter_uses (name) values (v)
  on conflict (name, day) do update set uses = filter_uses.uses + 1;
  if random() < 0.001 then delete from filter_uses where day < current_date - 365; end if;
end; $$;
revoke execute on function log_filter(text) from public;
grant execute on function log_filter(text) to anon, authenticated;

-- ---------- 5. the admin's view of all this ----------
create or replace function admin_insights(p_days int default 7) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  days int := least(greatest(coalesce(p_days, 7), 1), 365);
  from_day date := (now() at time zone 'Asia/Jerusalem')::date - (days - 1);
  since timestamptz := from_day::timestamp at time zone 'Asia/Jerusalem';
  before_since timestamptz := (from_day - days)::timestamp at time zone 'Asia/Jerusalem';
  result jsonb;
begin
  if not coalesce(is_admin(), false) then raise exception 'Admins only'; end if;
  select jsonb_build_object(
    'visits', (select count(*) from site_visits where started >= since),
    -- the same number of days just before, to compare
    'prevVisits', (select count(*) from site_visits where started >= before_since and started < since),
    'signups', (select count(*) from auth.users u where not coalesce(u.is_anonymous, false) and u.email_confirmed_at is not null and u.created_at >= since),
    'prevSignups', (select count(*) from auth.users u where not coalesce(u.is_anonymous, false) and u.email_confirmed_at is not null and u.created_at >= before_since and u.created_at < since),
    'counted', (select min(started) from site_visits where source is not null or device is not null),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', s.source, 'visits', s.n) order by s.n desc) from (
        select coalesce(source, 'direct') as source, count(*) as n from site_visits
         where started >= since and (source is not null or device is not null)
         group by 1 order by 2 desc limit 12) s), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('device', d.device, 'visits', d.n) order by d.n desc) from (
        select device, count(*) as n from site_visits where started >= since and device is not null group by 1) d), '[]'::jsonb),
    -- day of the week (0 Sunday) and hour, in Israel's time
    'hours', coalesce((select jsonb_agg(jsonb_build_object('dow', h.dow, 'hour', h.hour, 'visits', h.n)) from (
        select extract(dow from started at time zone 'Asia/Jerusalem')::int as dow,
               extract(hour from started at time zone 'Asia/Jerusalem')::int as hour, count(*) as n
          from site_visits where started >= since group by 1, 2) h), '[]'::jsonb),
    'misses', coalesce((select jsonb_agg(jsonb_build_object('term', m.term, 'times', m.n) order by m.n desc) from (
        select term, sum(times) as n from search_misses where day >= from_day group by term order by 2 desc limit 20) m), '[]'::jsonb),
    'places', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'address', p.address, 'views', v.n) order by v.n desc) from (
        select place_id, sum(views) as n from place_views where day >= from_day group by place_id order by 2 desc limit 12) v
        join places p on p.id = v.place_id where not p.removed), '[]'::jsonb),
    'filters', coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'uses', f.n) order by f.n desc) from (
        select name, sum(uses) as n from filter_uses where day >= from_day group by name order by 2 desc limit 16) f), '[]'::jsonb)
  ) into result;
  return result;
end; $$;
revoke execute on function admin_insights(int) from anon, public;
grant execute on function admin_insights(int) to authenticated;

-- ---------- 6. check: the four tables are closed to the public key (should list nothing) ----------
select tablename as still_open from pg_tables
 where schemaname = 'public' and not rowsecurity and tablename in ('search_misses', 'place_views', 'filter_uses', 'site_visits');
