-- Okeat: a confirmation counts only while the person who gave it still has an account.
-- Until now, when an account was deleted its votes disappeared but the count on the claim stayed, so
-- something could show "2 of 3" with only one person who voted. From now on deleting an account takes its
-- votes off what still waits for the community, and the counts that are already off are fixed once.
-- (Information that was already approved stays approved.)
-- Run once in Supabase → SQL Editor → Run. Safe to run again.

create or replace function drop_votes_of_deleted_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update claims c
     set confirm_count = greatest(0, c.confirm_count - case when v.vote = 1 then 1 else 0 end),
         reject_count = greatest(0, c.reject_count - case when v.vote = -1 then 1 else 0 end)
    from claim_votes v
   where v.user_id = old.id and v.claim_id = c.id and c.status in ('pending', 'disputed') and c.source = 'community';
  return old;
end; $$;
revoke execute on function drop_votes_of_deleted_account() from anon, authenticated, public;

drop trigger if exists drop_votes_of_deleted_account on profiles;
create trigger drop_votes_of_deleted_account before delete on profiles for each row execute function drop_votes_of_deleted_account();

-- the counts that are already off: what waits for the community counts the votes that really exist
with real as (
  select c.id,
         (select count(*) from claim_votes v where v.claim_id = c.id and v.vote = 1)::int as yes,
         (select count(*) from claim_votes v where v.claim_id = c.id and v.vote = -1)::int as no
    from claims c
   where c.status = 'pending' and c.source = 'community'
)
update claims c set confirm_count = real.yes, reject_count = real.no
  from real
 where c.id = real.id and (c.confirm_count <> real.yes or c.reject_count <> real.no);

-- check: should list nothing (claims waiting for the community whose count differs from their votes)
select c.id, p.name, c.confirm_count,
       (select count(*) from claim_votes v where v.claim_id = c.id and v.vote = 1) as real_yes
  from claims c join places p on p.id = c.place_id
 where c.status = 'pending' and c.source = 'community'
   and c.confirm_count <> (select count(*) from claim_votes v where v.claim_id = c.id and v.vote = 1);
