-- goodstat 0032_editable_event_ticket_prices.sql
-- Per-event editable spectator / VIP / fuel-pack ticket prices (NGN).
-- Defaults match the shipped prices; hosts can change them in the app at any time.
-- Idempotent: safe to re-run.

alter table public.events
  add column if not exists ticket_price_reg_ngn integer not null default 1000,
  add column if not exists ticket_price_vip_ngn integer not null default 2500,
  add column if not exists ticket_price_snack_ngn integer not null default 2000;
