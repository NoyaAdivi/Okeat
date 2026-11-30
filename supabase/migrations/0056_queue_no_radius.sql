-- Community queue: no distance limit. Shows every pending claim, closest first.
-- p_radius_m stays for compatibility; null means "everywhere".
create or replace function pending_claims_near(
  p_lat double precision,
  p_lng double precision,
  p_radius_m int default null
)
returns table (
  claim_id uuid,
  place_id uuid,
  place_name text,
  need need,
  level text,
  confirm_count int,
  proposed_at timestamptz,
  has_certificate boolean,
  distance_m double precision
)
language sql
stable
as $$
  select c.id, p.id, p.name, c.need, c.level, c.confirm_count, c.proposed_at,
         exists (select 1 from kosher_certificates k where k.claim_id = c.id),
         st_distance(p.location, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography) as dist
    from claims c
    join places p on p.id = c.place_id
   where c.status = 'pending'
     and not p.removed
     and (p_radius_m is null
          or st_dwithin(p.location, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, p_radius_m))
     and c.proposed_by is distinct from auth.uid()
     and not exists (select 1 from claim_votes v where v.claim_id = c.id and v.user_id = auth.uid())
   order by dist, c.proposed_at
   limit 200
$$;

grant execute on function pending_claims_near(double precision, double precision, int) to authenticated;

notify pgrst, 'reload schema';
