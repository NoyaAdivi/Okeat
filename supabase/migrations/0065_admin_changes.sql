-- Okeat: the admin sees every change. A record of every change to a place (name, type, food, address,
-- hours, phone, site, menu, hidden, merged), of every kosher certificate (added, changed, removed),
-- and of every type suggestion that was decided. Plus two lists for the admin area:
-- admin_changes() (everything that changed, newest first) and admin_certificates() (every certificate).
-- Run AFTER 0063_admin_history.sql. (run once in Supabase → SQL Editor → Run; safe to run again)

-- ---------- 1. where the changes are kept ----------
-- No foreign keys: a line stays even after the place or the person is deleted.
create table if not exists change_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  actor      uuid,
  kind       text not null,
  place_id   uuid,
  place_name text,
  field      text,
  old_value  text,
  new_value  text,
  detail     text
);
create index if not exists change_log_at on change_log (at desc);
create index if not exists change_log_place on change_log (place_id);
alter table change_log enable row level security;
revoke all on change_log from anon, authenticated, public;

-- ---------- 2. places: one line per field that changed ----------
-- Only changes made by a signed-in person (site, owner, admin). Bulk imports run without one and are skipped.
create or replace function log_place_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  f text;
  o text;
  n text;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    insert into change_log (actor, kind, place_id, place_name, detail)
    values (auth.uid(), 'place_added', new.id, new.name, new.address);
    return new;
  end if;
  foreach f in array array['name', 'place_type', 'cuisine', 'address', 'hours', 'phone', 'website', 'menu_url', 'removed', 'merged_into'] loop
    o := to_jsonb(old) ->> f;
    n := to_jsonb(new) ->> f;
    if o is distinct from n then
      if f = 'owner_id' then
        o := (select display_name from profiles where id = o::uuid);
        n := (select display_name from profiles where id = n::uuid);
      elsif f = 'merged_into' then
        n := (select name from places where id = n::uuid);
      end if;
      insert into change_log (actor, kind, place_id, place_name, field, old_value, new_value)
      values (auth.uid(), 'place_changed', new.id, new.name, f, left(o, 500), left(n, 500));
    end if;
  end loop;
  return new;
end; $$;
revoke execute on function log_place_change() from anon, authenticated, public;

drop trigger if exists places_change_log on places;
create trigger places_change_log after insert or update on places
  for each row execute function log_place_change();

-- ---------- 3. kosher certificates ----------
create or replace function log_certificate_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c   uuid := coalesce(new.claim_id, old.claim_id);
  pid uuid;
  pnm text;
begin
  select p.id, p.name into pid, pnm from claims cl join places p on p.id = cl.place_id where cl.id = c;
  if tg_op = 'INSERT' then
    insert into change_log (actor, kind, place_id, place_name, new_value, detail)
    values (auth.uid(), 'certificate_added', pid, pnm, new.valid_until::text, new.supervising_body);
  elsif tg_op = 'UPDATE' then
    if new.valid_until is distinct from old.valid_until or new.supervising_body is distinct from old.supervising_body
       or new.image_path is distinct from old.image_path then
      insert into change_log (actor, kind, place_id, place_name, old_value, new_value, detail)
      values (auth.uid(), 'certificate_changed', pid, pnm,
              old.supervising_body || ' · ' || old.valid_until, new.supervising_body || ' · ' || new.valid_until, new.supervising_body);
    end if;
  else
    insert into change_log (actor, kind, place_id, place_name, old_value, detail)
    values (auth.uid(), 'certificate_removed', pid, pnm, old.valid_until::text, old.supervising_body);
  end if;
  return coalesce(new, old);
end; $$;
revoke execute on function log_certificate_change() from anon, authenticated, public;

drop trigger if exists kosher_certificates_change_log on kosher_certificates;
create trigger kosher_certificates_change_log after insert or update or delete on kosher_certificates
  for each row execute function log_certificate_change();

-- ---------- 4. type suggestions: approved or rejected ----------
create or replace function log_suggestion_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    insert into change_log (actor, kind, place_id, place_name, new_value, detail)
    values (auth.uid(), 'suggestion_' || new.status, new.place_id, (select name from places where id = new.place_id),
            new.place_type || case when cardinality(new.cuisine) > 0 then ' · ' || array_to_string(new.cuisine, ', ') else '' end,
            (select display_name from profiles where id = new.user_id));
  end if;
  return new;
end; $$;
revoke execute on function log_suggestion_change() from anon, authenticated, public;

drop trigger if exists place_suggestions_change_log on place_suggestions;
create trigger place_suggestions_change_log after update of status on place_suggestions
  for each row execute function log_suggestion_change();

-- ---------- 5. everything that changed, newest first ----------
-- p_group: null for all, or place / certificate / claim / photo / owner / suggestion
create or replace function admin_changes(p_group text default null, p_search text default null,
                                         p_limit int default 100, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 100), 1), 300);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(trim(coalesce(p_search, '')), '');
  result jsonb;
begin
  if not coalesce(is_admin(), false) then raise exception 'Admins only'; end if;
  with allc as (
    -- places, certificates, suggestions
    select 'c' || l.id as id, l.at, l.kind,
           case when l.kind like 'certificate%' then 'certificate' when l.kind like 'suggestion%' then 'suggestion' else 'place' end as grp,
           l.place_id, coalesce(p.name, l.place_name) as place_name, (p.id is not null) as place_exists,
           l.field, l.old_value, l.new_value, l.detail, l.actor
      from change_log l left join places p on p.id = l.place_id
    union all
    -- information (claims): added, confirmed, rejected, disputed, replaced
    select 'e' || e.id, e.at, 'claim_' || e.kind, 'claim', c.place_id, p.name, true,
           c.need::text, null, c.level, e.how, e.actor
      from claim_events e join claims c on c.id = e.claim_id join places p on p.id = c.place_id
    union all
    -- photos: approved or removed
    select 'h' || x.id, x.at, 'photo_' || x.status, 'photo', x.place_id, coalesce(p.name, x.place_name), (p.id is not null),
           null, null, x.path, (select display_name from profiles where id = x.user_id), x.decided_by
      from photo_history x left join places p on p.id = x.place_id
    union all
    -- business owners: asked
    select 'o' || o.id, o.created_at, 'owner_requested', 'owner', o.place_id, p.name, true,
           null, null, o.proof_url, o.code, o.user_id
      from owner_requests o join places p on p.id = o.place_id
    union all
    -- business owners: decided
    select 'd' || o.id, o.decided_at, 'owner_' || o.status, 'owner', o.place_id, p.name, true,
           null, null, null, (select display_name from profiles where id = o.user_id), o.decided_by
      from owner_requests o join places p on p.id = o.place_id
     where o.status <> 'pending' and o.decided_at is not null
  ), base as (
    select * from allc
     where (p_group is null or grp = p_group)
       and (v_search is null or place_name ilike '%' || v_search || '%')
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'counts', (select coalesce(jsonb_object_agg(g.grp, g.n), '{}'::jsonb) from (select grp, count(*) n from allc group by grp) g),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', b.id, 'at', b.at, 'kind', b.kind, 'group', b.grp, 'placeId', case when b.place_exists then b.place_id end,
        'placeName', b.place_name, 'field', b.field, 'oldValue', b.old_value, 'newValue', b.new_value, 'detail', b.detail,
        'by', (select display_name from profiles where id = b.actor)
      ) order by b.at desc) from (select * from base order by at desc limit v_limit offset v_offset) b), '[]'::jsonb)
  ) into result;
  return result;
end; $$;
revoke execute on function admin_changes(text, text, int, int) from anon, public;
grant execute on function admin_changes(text, text, int, int) to authenticated;

-- ---------- 6. every kosher certificate ----------
create or replace function admin_certificates() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(is_admin(), false) then raise exception 'Admins only'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'claimId', k.claim_id, 'placeId', p.id, 'placeName', p.name, 'address', p.address, 'removed', p.removed,
      'imagePath', k.image_path, 'body', k.supervising_body, 'nameOnCert', k.business_name_on_cert,
      'validUntil', k.valid_until, 'photographedAt', k.photographed_at, 'confidence', k.extraction_confidence,
      'claimStatus', c.status::text, 'level', c.level, 'confirms', c.confirm_count,
      'by', (select display_name from profiles where id = c.proposed_by), 'byId', c.proposed_by
    ) order by k.valid_until asc)
    from kosher_certificates k join claims c on c.id = k.claim_id join places p on p.id = c.place_id), '[]'::jsonb);
end; $$;
revoke execute on function admin_certificates() from anon, public;
grant execute on function admin_certificates() to authenticated;

notify pgrst, 'reload schema';
