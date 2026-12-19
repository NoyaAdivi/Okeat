-- 0060: the three invented demo places from seed.sql reached the live site, and two places that are not food.
-- (run once in Supabase -> SQL Editor -> Run; safe to run again)
-- Hidden, not deleted, so any of them can come back.

update places set removed = true
where not removed and (
  id in ('00000000-0000-0000-0000-000000000001',
         '00000000-0000-0000-0000-000000000002',
         '00000000-0000-0000-0000-000000000003')
  or name like '%(דוגמה)%'
  or name = 'מושב גיאה'
  or name like 'פעוטון לגדול בו%'
);

notify pgrst, 'reload schema';

-- Check: every row here should say removed = true.
select name, removed from places
where name like '%(דוגמה)%' or name = 'מושב גיאה' or name like 'פעוטון לגדול בו%'
order by name;
