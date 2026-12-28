-- 0021: scrimmage formats (side size 1v1..5v5 and half/full court).
-- Safe to re-run. NOTE: not applied to the live project yet; the app keeps these
-- fields local (stripped on upload, preserved on pull) until sync is enabled.

alter table public.games
  add column if not exists side_size smallint not null default 5,
  add column if not exists court_layout text not null default 'full';

alter table public.games drop constraint if exists games_side_size_check;
alter table public.games add constraint games_side_size_check check (side_size between 1 and 5);

alter table public.games drop constraint if exists games_court_layout_check;
alter table public.games add constraint games_court_layout_check check (court_layout in ('half', 'full'));
