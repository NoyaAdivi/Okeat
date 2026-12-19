-- 0061: two new kinds of information, filled in by the community only:
--   kids      = 'options' (dishes that suit kids) or 'full' (a kids' menu)
--   pregnancy = 'options' (well-cooked on request: well-done meat, pasteurized cheese, cooked fish)
-- They use the same two levels as vegetarian and the allergies, so level_rank(), the map
-- functions and the filters already handle them. Nothing is guessed or imported.
-- (run once in Supabase -> SQL Editor -> Run; safe to run again)

alter type need add value if not exists 'kids';
alter type need add value if not exists 'pregnancy';

notify pgrst, 'reload schema';
