-- Run once in Supabase Dashboard -> SQL Editor -> New query.
--
-- Lets a signed-in user permanently delete ONLY their own account (and its
-- cascaded user_libraries row) without exposing a service_role key in the app.
-- The function runs as its owner (postgres) and derives the target user from
-- auth.uid(), so an authenticated caller cannot delete anyone else.

create or replace function public.delete_my_account()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  delete from public.user_libraries where user_id = uid;
  delete from auth.users where id = uid;
  return true;
end;
$$;

revoke all on function public.delete_my_account() from public;
revoke all on function public.delete_my_account() from anon;
grant execute on function public.delete_my_account() to authenticated;
