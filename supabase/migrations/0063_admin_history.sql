-- Okeat: history for the admin area. Photos (approved and removed, who and when)
-- and business owner requests (approved, rejected, waiting).
-- (run once in Supabase → SQL Editor → Run; safe to run again)

-- ---------- photos: what happened to each one ----------
-- A removed photo row is deleted, so its story is kept here. No foreign keys: the line stays
-- even when the place or the person is deleted later (the place name is kept as text).
create table if not exists photo_history (
  id          bigserial primary key,
  photo_id    uuid not null,
  place_id    uuid,
  place_name  text,
  user_id     uuid,
  path        text,
  uploaded_at timestamptz,
  status      text not null check (status in ('approved', 'removed')),
  decided_by  uuid,
  at          timestamptz not null default now()
);
create index if not exists photo_history_photo on photo_history (photo_id);
alter table photo_history enable row level security;
revoke all on photo_history from anon, authenticated, public;

create or replace function log_photo_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.approved and not old.approved then
      insert into photo_history (photo_id, place_id, place_name, user_id, path, uploaded_at, status, decided_by)
      values (new.id, new.place_id, (select name from places where id = new.place_id), new.user_id, new.path, new.created_at, 'approved', auth.uid());
    end if;
    return new;
  end if;
  insert into photo_history (photo_id, place_id, place_name, user_id, path, uploaded_at, status, decided_by)
  values (old.id, old.place_id, (select name from places where id = old.place_id), old.user_id, old.path, old.created_at, 'removed', auth.uid());
  return old;
end; $$;
revoke execute on function log_photo_history() from anon, authenticated, public;

drop trigger if exists place_photos_history on place_photos;
create trigger place_photos_history after update of approved or delete on place_photos
  for each row execute function log_photo_history();

-- Every photo, newest first: waiting, approved (and by whom), removed (and by whom).
create or replace function admin_photo_history()
returns table (id text, place_id uuid, place_name text, user_id uuid, user_name text, path text,
               status text, uploaded_at timestamptz, decided_at timestamptz, decided_by text)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
begin
  if not is_moderator() then raise exception 'Moderators only'; end if;
  return query
  select * from (
    select ph.id::text as hid, ph.place_id as hplace, pl.name as hplace_name, ph.user_id as huser,
           nullif(up.display_name, '') as huser_name, ph.path as hpath,
           case when ph.approved then 'approved' else 'pending' end as hstatus,
           ph.created_at as huploaded, h.at as hdecided, nullif(dp.display_name, '') as hdecider
      from place_photos ph
      left join places pl on pl.id = ph.place_id
      left join profiles up on up.id = ph.user_id
      left join lateral (select x.at, x.decided_by from photo_history x
                          where x.photo_id = ph.id and x.status = 'approved' order by x.at desc limit 1) h on true
      left join profiles dp on dp.id = h.decided_by
    union all
    select 'removed-' || x.id, case when pl.id is null then null else x.place_id end, coalesce(pl.name, x.place_name), x.user_id, nullif(up.display_name, ''), null::text,
           'removed', x.uploaded_at, x.at, nullif(dp.display_name, '')
      from photo_history x
      left join places pl on pl.id = x.place_id
      left join profiles up on up.id = x.user_id
      left join profiles dp on dp.id = x.decided_by
     where x.status = 'removed'
  ) t
  order by coalesce(t.hdecided, t.huploaded) desc
  limit 300;
end;
$$;
revoke execute on function admin_photo_history() from anon, public;
grant execute on function admin_photo_history() to authenticated;

-- ---------- business owners: every request and how it ended ----------
create or replace function admin_owner_history()
returns table (id uuid, place_id uuid, place_name text, user_id uuid, user_name text, code text,
               proof_url text, note text, status text, created_at timestamptz, decided_at timestamptz, decided_by text)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  return query
    select o.id, o.place_id, pl.name, o.user_id, nullif(up.display_name, ''), o.code,
           o.proof_url, o.note, o.status, o.created_at, o.decided_at, nullif(dp.display_name, '')
      from owner_requests o
      left join places pl on pl.id = o.place_id
      left join profiles up on up.id = o.user_id
      left join profiles dp on dp.id = o.decided_by
     order by coalesce(o.decided_at, o.created_at) desc
     limit 300;
end;
$$;
revoke execute on function admin_owner_history() from anon, public;
grant execute on function admin_owner_history() to authenticated;

notify pgrst, 'reload schema';
