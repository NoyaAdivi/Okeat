-- Okeat: the admin can remove a kosher certificate: only the certificate (the place stays kosher, without a
-- certificate), or the certificate together with the kosher information. Both are kept in the history.
-- (run once in Supabase → SQL Editor → Run; safe to run again)

create or replace function admin_remove_certificate(p_claim uuid, p_also_info boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_path text;
  v_place text;
begin
  if not coalesce(is_admin(), false) then raise exception 'Admins only'; end if;
  select p.name into v_place from claims c join places p on p.id = c.place_id where c.id = p_claim;
  delete from kosher_certificates where claim_id = p_claim returning image_path into v_path;
  if p_also_info then
    update claims set status = 'rejected' where id = p_claim and status <> 'rejected';
  end if;
  insert into admin_log (actor, action, detail)
  values (auth.uid(), case when p_also_info then 'certificate_and_kosher_removed' else 'certificate_removed' end, v_place);
  return v_path;
end; $$;
revoke execute on function admin_remove_certificate(uuid, boolean) from anon, public;
grant execute on function admin_remove_certificate(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
