-- 0063: the list of users is private again.
-- (already run in Supabase on 19 Dec 2026; kept here so the code matches the live database. Safe to run again.)
--
-- A security check found that anyone with the public site key could list every profile
-- (names, profile pictures, join dates, roles). The cause was an extra "read" policy added
-- outside Okeat's migrations. The site only ever reads a person's own profile; names on
-- reviews, lists and profile pages come from security definer functions, so nothing breaks.

do $$ declare r record; begin
  for r in select policyname from pg_policies
           where schemaname = 'public' and tablename = 'profiles'
             and cmd in ('SELECT', 'ALL') and policyname <> 'own profile readable'
  loop
    execute format('drop policy %I on public.profiles', r.policyname);
    raise notice 'removed policy "%" on profiles', r.policyname;
  end loop;
end $$;

revoke select on public.profiles from anon;

notify pgrst, 'reload schema';
