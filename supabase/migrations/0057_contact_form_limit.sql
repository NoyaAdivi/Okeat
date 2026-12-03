-- 0057: a limit on contact form messages from visitors who are not signed in.
-- (run once in Supabase -> SQL Editor -> Run; safe to run again)
--
-- Signed-in users could already send at most 5 messages an hour (0006).
-- Visitors without an account had no limit, so a script could fill the feedback table.
-- Now all such visitors together can send at most 20 messages an hour.
-- Signed-in users are not affected. The error text starts with "Too many",
-- so the contact form shows its usual friendly message.

create or replace function feedback_rate_limit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid(); -- never trust the id sent by the browser
  if new.user_id is not null then
    if (select count(*) from feedback where user_id = new.user_id and created_at > now() - interval '1 hour') >= 5 then
      raise exception 'Too many messages, try again later';
    end if;
  elsif (select count(*) from feedback where user_id is null and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many messages, try again later';
  end if;
  return new;
end;
$$;

drop trigger if exists feedback_limit on feedback;
create trigger feedback_limit before insert on feedback for each row execute function feedback_rate_limit();
revoke execute on function feedback_rate_limit() from anon, authenticated, public;

notify pgrst, 'reload schema';
