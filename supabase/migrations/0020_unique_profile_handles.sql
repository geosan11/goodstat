-- 0020: prevent new duplicate profile handles (case-insensitive).
-- Safe to re-run. Non-destructive: existing duplicate handles are left untouched
-- (never renamed); the trigger only rejects NEW inserts or handle changes that
-- would collide with another profile. Rows keeping their current handle are allowed.
-- NOTE: not applied to the live project.

create or replace function public.prevent_duplicate_profile_handle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.handle is null or btrim(new.handle) = '' then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and lower(btrim(coalesce(old.handle, ''))) = lower(btrim(new.handle)) then
    return new;
  end if;
  if exists (
    select 1 from public.profiles p
    where p.id <> new.id
      and p.handle is not null
      and lower(btrim(p.handle)) = lower(btrim(new.handle))
  ) then
    raise exception 'That username is already taken. Try another one.' using errcode = '23505';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_prevent_duplicate_handle on public.profiles;
create trigger profiles_prevent_duplicate_handle
  before insert or update of handle on public.profiles
  for each row execute function public.prevent_duplicate_profile_handle();

-- Read-only report of existing duplicates (does not modify rows):
-- select lower(btrim(handle)) as handle, count(*) from public.profiles
-- where handle is not null group by 1 having count(*) > 1;
