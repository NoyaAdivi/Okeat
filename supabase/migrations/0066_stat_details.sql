-- Okeat: every number in the admin's overview and insights opens its details: day by day,
-- and for sign-ups, who signed up and when. (run once in Supabase → SQL Editor → Run; safe to run again)

-- p_days: how many days back (1 = today), 0 = everything (up to a year)
create or replace function admin_stat_days(p_days int default 7) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  n int := case when coalesce(p_days, 7) <= 0 then 365 else least(p_days, 365) end;
  first_visit date := (select (min(started) at time zone 'Asia/Jerusalem')::date from site_visits);
  from_day date := greatest((now() at time zone 'Asia/Jerusalem')::date - (n - 1),
                            case when coalesce(p_days, 7) <= 0 then coalesce(first_visit, (now() at time zone 'Asia/Jerusalem')::date) else '-infinity'::date end);
  since timestamptz := from_day::timestamp at time zone 'Asia/Jerusalem';
  result jsonb;
begin
  if not coalesce(is_admin(), false) then raise exception 'Admins only'; end if;
  with g as (
    select d::date as day from generate_series(from_day, (now() at time zone 'Asia/Jerusalem')::date, interval '1 day') d
  ), v as (
    select (started at time zone 'Asia/Jerusalem')::date as day, * from site_visits where started >= since
  ), u as (
    select (x.created_at at time zone 'Asia/Jerusalem')::date as day, x.id, x.created_at
      from auth.users x where not coalesce(x.is_anonymous, false) and x.email_confirmed_at is not null and x.created_at >= since
  )
  select jsonb_build_object(
    'days', coalesce((select jsonb_agg(jsonb_build_object(
        'day', g.day,
        'visits', (select count(*) from v where v.day = g.day),
        'avgSeconds', (select coalesce(round(avg(seconds)), 0) from v where v.day = g.day),
        'totalSeconds', (select coalesce(sum(seconds), 0) from v where v.day = g.day),
        'avgPages', (select coalesce(round(avg(pages), 1), 0) from v where v.day = g.day),
        'signedIn', (select count(*) from v where v.day = g.day and v.signed_in),
        'signups', (select count(*) from u where u.day = g.day),
        'phone', (select count(*) from v where v.day = g.day and v.device = 'phone'),
        'computer', (select count(*) from v where v.day = g.day and v.device = 'computer'),
        'tablet', (select count(*) from v where v.day = g.day and v.device = 'tablet')
      ) order by g.day desc) from g), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('day', s.day, 'source', s.source, 'visits', s.n)) from (
        select day, coalesce(source, 'direct') as source, count(*) as n from v
         where source is not null or device is not null group by 1, 2) s), '[]'::jsonb),
    'users', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', p.display_name, 'at', u.created_at) order by u.created_at desc)
        from u left join profiles p on p.id = u.id), '[]'::jsonb)
  ) into result;
  return result;
end; $$;
revoke execute on function admin_stat_days(int) from anon, public;
grant execute on function admin_stat_days(int) to authenticated;

notify pgrst, 'reload schema';
