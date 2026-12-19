-- Okeat: every number in "Information trust" opens its own list (approved by an admin, imported,
-- certificates, not reconfirmed in a year, votes...). Adds p_view to admin_claim_history.
-- (run once in Supabase → SQL Editor → Run; safe to run again)

drop function if exists admin_claim_history(text, text, text, int, int);

create or replace function admin_claim_history(p_search text default null, p_status text default null, p_source text default 'community',
                                               p_limit int default 50, p_offset int default 0, p_view text default null) returns jsonb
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
     where (c.status <> 'pending' or p_view = 'voted')
       and (p_status is null or c.status::text = p_status)
       -- p_view: the details behind one number of the summary (same rules as the summary below)
       and (p_view is null or not p.removed)
       and (p_view is null
            or (p_view = 'verified' and c.status = 'verified')
            or (p_view = 'by_votes' and c.status = 'verified' and c.source = 'community' and c.confirm_count >= verify_threshold())
            or (p_view = 'by_admin' and c.status = 'verified' and c.source = 'community' and c.confirm_count < verify_threshold())
            or (p_view = 'imported' and c.status = 'verified' and c.source <> 'community')
            or (p_view = 'community_verified' and c.status = 'verified' and c.source = 'community' and c.verified_at is not null)
            or (p_view = 'certificates' and c.status = 'verified' and exists (select 1 from kosher_certificates k where k.claim_id = c.id))
            or (p_view = 'stale' and c.status = 'verified' and coalesce(c.last_confirmed_at, c.verified_at) < now() - interval '365 days')
            or (p_view = 'voted' and exists (select 1 from claim_votes v where v.claim_id = c.id)))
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
        'hoursToConfirm', case when b.status = 'verified' and b.verified_at is not null
                               then greatest(0, round(extract(epoch from b.verified_at - b.proposed_at) / 3600)) end,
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
revoke execute on function admin_claim_history(text, text, text, int, int, text) from anon, public;
grant execute on function admin_claim_history(text, text, text, int, int, text) to authenticated;

notify pgrst, 'reload schema';
