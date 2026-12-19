-- 0064: limits that stop a script from flooding the database or the contact form.
-- (run once in Supabase -> SQL Editor -> Run; safe to run again)
--
-- Nothing changes for real visitors. Each function keeps its name, inputs and permissions,
-- and when a limit is reached it simply skips the count quietly, so the site never shows an error.
--   1. visit stats: at most 5,000 new visits an hour and 20,000 a day
--   2. searches with no result: at most 500 different words a day
--   3. filter stats: at most 100 different filter names a day
--   4. contact form without an account: at most 3 messages an hour from one internet address,
--      and 60 an hour from everyone together (was 20, so one script can no longer block everyone).
--      The address is never stored: only a one-way code of it, mixed with the date, deleted after 2 days.

-- ---------- indexes for the counts below ----------
create index if not exists search_misses_day on search_misses (day);
create index if not exists filter_uses_day on filter_uses (day);

-- ---------- 1. visits ----------
create or replace function log_visit(p_sid text, p_seconds int, p_pages int, p_signed boolean,
                                     p_source text default null, p_device text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  -- only a site name (letters, digits, dots and dashes), never a full address
  v_source text := case when lower(coalesce(p_source, '')) ~ '^[a-z0-9.-]{2,40}$' then lower(p_source) else null end;
  v_device text := case when p_device in ('phone', 'tablet', 'computer') then p_device else null end;
begin
  if length(coalesce(p_sid, '')) not between 8 and 40 then return; end if;
  -- a new visit is counted only while the hourly and daily limits are not reached
  if not exists (select 1 from site_visits where sid = p_sid) and (
       (select count(*) from site_visits where started > now() - interval '1 hour') >= 5000
    or (select count(*) from site_visits where started > now() - interval '1 day') >= 20000) then
    return;
  end if;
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

-- ---------- 2. searches with no result ----------
create or replace function log_search_miss(p_term text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v text := lower(trim(p_term));
  v_day date := (now() at time zone 'Asia/Jerusalem')::date;
begin
  -- like log_search: no numbers or emails, so no phone numbers or addresses are kept
  if length(v) not between 2 and 40 or v ~ '[0-9@]' then return; end if;
  if not exists (select 1 from search_misses where term = v and day = v_day)
     and (select count(*) from search_misses where day = v_day) >= 500 then
    return;
  end if;
  insert into search_misses (term) values (v)
  on conflict (term, day) do update set times = search_misses.times + 1;
  if random() < 0.002 then delete from search_misses where day < current_date - 180; end if;
end; $$;
revoke execute on function log_search_miss(text) from public;
grant execute on function log_search_miss(text) to anon, authenticated;

-- ---------- 3. filters ----------
create or replace function log_filter(p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v text := lower(coalesce(p_name, ''));
  v_day date := (now() at time zone 'Asia/Jerusalem')::date;
begin
  if v !~ '^[a-z_:]{2,40}$' then return; end if;
  if not exists (select 1 from filter_uses where name = v and day = v_day)
     and (select count(*) from filter_uses where day = v_day) >= 100 then
    return;
  end if;
  insert into filter_uses (name) values (v)
  on conflict (name, day) do update set uses = filter_uses.uses + 1;
  if random() < 0.001 then delete from filter_uses where day < current_date - 365; end if;
end; $$;
revoke execute on function log_filter(text) from public;
grant execute on function log_filter(text) to anon, authenticated;

-- ---------- 4. contact form ----------
-- one line per message from a visitor without an account: a one-way code and the time. Nobody can read it.
create table if not exists feedback_hits (
  who text not null,
  at  timestamptz not null default now()
);
create index if not exists feedback_hits_who_at on feedback_hits (who, at);
alter table feedback_hits enable row level security;
revoke all on feedback_hits from anon, authenticated;

create or replace function feedback_rate_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ip text;
  v_who text;
begin
  new.user_id := auth.uid(); -- never trust the id sent by the browser
  if new.user_id is not null then
    if (select count(*) from feedback where user_id = new.user_id and created_at > now() - interval '1 hour') >= 5 then
      raise exception 'Too many messages, try again later';
    end if;
    return new;
  end if;

  -- everyone without an account together
  if (select count(*) from feedback where user_id is null and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Too many messages, try again later';
  end if;

  -- one internet address (when the request says it). Any problem reading it just skips this step.
  begin
    v_ip := nullif(split_part(coalesce(
              current_setting('request.headers', true)::json ->> 'cf-connecting-ip',
              current_setting('request.headers', true)::json ->> 'x-real-ip',
              current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1), '');
  exception when others then
    v_ip := null;
  end;
  if v_ip is not null then
    v_who := md5(trim(v_ip) || ':' || current_date::text || ':okeat');
    if (select count(*) from feedback_hits where who = v_who and at > now() - interval '1 hour') >= 3 then
      raise exception 'Too many messages, try again later';
    end if;
    insert into feedback_hits (who) values (v_who);
    if random() < 0.05 then delete from feedback_hits where at < now() - interval '2 days'; end if;
  end if;
  return new;
end;
$$;

drop trigger if exists feedback_limit on feedback;
create trigger feedback_limit before insert on feedback for each row execute function feedback_rate_limit();
revoke execute on function feedback_rate_limit() from anon, authenticated, public;

notify pgrst, 'reload schema';

-- Check: should list nothing (every table closed to the public key)
select tablename as still_open from pg_tables
 where schemaname = 'public' and not rowsecurity;
