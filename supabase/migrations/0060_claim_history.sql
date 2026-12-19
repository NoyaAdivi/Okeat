-- Okeat: the trust behind every piece of information, for the admin.
--   * every change of a claim from now on is written down: added, confirmed by the community, approved or
--     rejected by an admin (and which admin), disputed, replaced
--   * a full list of what waits for the community, including what you already voted on
--   * the history of everything that was decided since the site began, with who confirmed it and when
-- Run once in Supabase → SQL Editor → Run. Safe to run again.

-- ---------- 1. a precise record of each step, from now on ----------
create table if not exists claim_events (
  id       bigserial primary key,
  claim_id uuid not null references claims (id) on delete cascade,
  at       timestamptz not null default now(),
  -- proposed, verified, rejected, disputed, superseded, pending
  kind     text not null,
  -- votes: three people confirmed; admin: a moderator decided; system: an import or automatic rule
  how      text not null check (how in ('user', 'votes', 'admin', 'system')),
  actor    uuid references profiles (id) on delete set null
);
create index if not exists claim_events_claim on claim_events (claim_id, at);
create index if not exists claim_events_at on claim_events (at);
alter table claim_events enable row level security;

create or replace function record_claim_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_how text;
begin
  if tg_op = 'INSERT' then
    insert into claim_events (claim_id, kind, how, actor)
    values (new.id, 'proposed', case when new.proposed_by is null then 'system' else 'user' end, new.proposed_by);
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  -- the vote that is being counted right now made this claim change (see mark_vote below)
  v_how := case
    when current_setting('okeat.vote', true) = new.id::text then 'votes'
    when auth.uid() is not null and coalesce(is_moderator(auth.uid()), false) then 'admin'
    else 'system' end;
  insert into claim_events (claim_id, kind, how, actor)
  values (new.id, new.status::text, v_how, case when v_how = 'admin' then auth.uid() else null end);
  return new;
end; $$;

-- Before a vote is counted, note which claim it is for, so the step above knows the votes decided.
create or replace function mark_vote() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('okeat.vote', new.claim_id::text, true);
  return new;
end; $$;
revoke execute on function mark_vote() from anon, authenticated, public;
-- the name starts with "a0" so it runs before the other triggers on a vote
drop trigger if exists a0_mark_vote on claim_votes;
create trigger a0_mark_vote before insert on claim_votes for each row execute function mark_vote();

-- "a0" so "added" is written before anything that other triggers do to a new claim (like an admin's own being approved)
drop trigger if exists a0_claims_record_insert on claims;
create trigger a0_claims_record_insert after insert on claims for each row execute function record_claim_event();
drop trigger if exists claims_record_status on claims;
create trigger claims_record_status after update of status on claims for each row execute function record_claim_event();

-- ---------- 2. everything waiting for the community, for the admin ----------
create or replace function admin_pending_claims() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare result jsonb;
begin
  if not coalesce(is_admin(), false) then raise exception 'Admins only'; end if;
  select coalesce(jsonb_agg(x order by x.proposed_at desc), '[]'::jsonb) into result from (
    select c.id, c.place_id as "placeId", p.name as "placeName", p.address, c.need::text as need, c.level, c.status::text as status,
           c.confirm_count as confirms, c.reject_count as rejects,
           greatest(verify_threshold() - c.confirm_count, 0) as missing,
           c.proposed_at, pr.display_name as "proposedBy", c.proposed_by = auth.uid() as mine,
           exists (select 1 from kosher_certificates k where k.claim_id = c.id) as certificate,
           (select v.vote from claim_votes v where v.claim_id = c.id and v.user_id = auth.uid()) as "myVote",
           coalesce((select jsonb_agg(jsonb_build_object('name', vp.display_name, 'vote', v.vote, 'at', v.created_at) order by v.created_at)
                       from claim_votes v left join profiles vp on vp.id = v.user_id where v.claim_id = c.id), '[]'::jsonb) as votes
      from claims c join places p on p.id = c.place_id
      left join profiles pr on pr.id = c.proposed_by
     where c.status in ('pending', 'disputed') and c.source = 'community' and not p.removed
  ) x;
  return result;
end; $$;
revoke execute on function record_claim_event() from anon, authenticated, public;
revoke execute on function admin_pending_claims() from anon, public;
grant execute on function admin_pending_claims() to authenticated;

-- ---------- 3. the history of what was decided ----------
-- p_status: null for all decided, or verified / rejected / disputed / superseded
-- p_source: 'community' (people and admins), 'imported' (OpenStreetMap and automatic guesses), or null for both
create or replace function admin_claim_history(p_search text default null, p_status text default null, p_source text default 'community',
                                               p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(trim(coalesce(p_search, '')), '');
  result jsonb;
begin
  if not coalesce(is_admin(), false) then raise exception 'Admins only'; end if;
  with base as (
    select c.*, p.name as place_name, p.address as place_address,
           -- when it was decided: the recorded step, else what the claim itself remembers
           coalesce((select max(e.at) from claim_events e where e.claim_id = c.id and e.kind = c.status::text), c.verified_at,
                    (select max(v.created_at) from claim_votes v where v.claim_id = c.id), c.proposed_at) as decided_at
      from claims c join places p on p.id = c.place_id
     where c.status <> 'pending'
       and (p_status is null or c.status::text = p_status)
       and (p_source is null or (p_source = 'community' and c.source = 'community') or (p_source = 'imported' and c.source <> 'community'))
       and (v_search is null or p.name ilike '%' || v_search || '%' or coalesce(p.address, '') ilike '%' || v_search || '%')
  ), page as (
    select * from base order by decided_at desc nulls last limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', b.id, 'placeId', b.place_id, 'placeName', b.place_name, 'address', b.place_address,
        'need', b.need::text, 'level', b.level, 'status', b.status::text, 'source', b.source,
        'confirms', b.confirm_count, 'rejects', b.reject_count,
        'proposedAt', b.proposed_at, 'proposedBy', (select display_name from profiles where id = b.proposed_by),
        'verifiedAt', b.verified_at, 'lastConfirmedAt', b.last_confirmed_at, 'decidedAt', b.decided_at,
        'certificate', exists (select 1 from kosher_certificates k where k.claim_id = b.id),
        -- how it was decided: the recorded step when there is one; before this file, worked out from what is known
        'how', coalesce(
          (select e.how from claim_events e where e.claim_id = b.id and e.kind = b.status::text order by e.at desc, e.id desc limit 1),
          case when b.source <> 'community' and b.proposed_by is null then 'system'
               when b.status = 'verified' and b.confirm_count >= verify_threshold() then 'votes'
               when b.status = 'rejected' and b.reject_count >= verify_threshold() then 'votes'
               when b.status = 'disputed' then 'votes'
               when b.status = 'superseded' then 'system'
               else 'admin' end),
        'decidedBy', coalesce(
          (select pr.display_name from claim_events e join profiles pr on pr.id = e.actor
            where e.claim_id = b.id and e.kind = b.status::text order by e.at desc limit 1),
          -- older decisions: the admin log line for this place and need, close to that moment
          (select pr.display_name from admin_log l join profiles pr on pr.id = l.actor
            where l.action = 'claim_' || b.status::text and l.detail = b.place_name || ': ' || b.need::text
              and l.at between b.decided_at - interval '10 minutes' and b.decided_at + interval '10 minutes'
            order by abs(extract(epoch from l.at - b.decided_at)) limit 1)),
        'votes', coalesce((select jsonb_agg(jsonb_build_object('name', vp.display_name, 'vote', v.vote, 'at', v.created_at) order by v.created_at)
                             from claim_votes v left join profiles vp on vp.id = v.user_id where v.claim_id = b.id), '[]'::jsonb),
        'events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'how', e.how, 'at', e.at, 'by', ep.display_name) order by e.at, e.id)
                              from claim_events e left join profiles ep on ep.id = e.actor where e.claim_id = b.id), '[]'::jsonb)
      ) order by b.decided_at desc nulls last) from page b), '[]'::jsonb),
    -- the whole picture, on the first page only
    'summary', case when v_offset = 0 then (
      select jsonb_build_object(
        'verified', count(*) filter (where c.status = 'verified'),
        'byVotes', count(*) filter (where c.status = 'verified' and c.source = 'community' and c.confirm_count >= verify_threshold()),
        'byAdmin', count(*) filter (where c.status = 'verified' and c.source = 'community' and c.confirm_count < verify_threshold()),
        'imported', count(*) filter (where c.status = 'verified' and c.source <> 'community'),
        'pending', count(*) filter (where c.status = 'pending' and c.source = 'community'),
        'rejected', count(*) filter (where c.status = 'rejected'),
        'disputed', count(*) filter (where c.status = 'disputed'),
        'certificates', (select count(*) from kosher_certificates k join claims kc on kc.id = k.claim_id where kc.status = 'verified'),
        'stale', count(*) filter (where c.status = 'verified' and coalesce(c.last_confirmed_at, c.verified_at) < now() - interval '365 days'),
        'avgHours', (select round(avg(extract(epoch from c2.verified_at - c2.proposed_at)) / 3600)
                       from claims c2 where c2.status = 'verified' and c2.source = 'community' and c2.verified_at is not null),
        'votes', (select count(*) from claim_votes),
        'voters', (select count(distinct user_id) from claim_votes)
      ) from claims c join places p on p.id = c.place_id where not p.removed)
    else null end
  ) into result;
  return result;
end; $$;
revoke execute on function admin_claim_history(text, text, text, int, int) from anon, public;
grant execute on function admin_claim_history(text, text, text, int, int) to authenticated;

-- ---------- 4. check: should list nothing ----------
select tablename as still_open from pg_tables where schemaname = 'public' and tablename = 'claim_events' and not rowsecurity;
