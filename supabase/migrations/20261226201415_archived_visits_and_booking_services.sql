-- Keep original slot, payment records, reviews, and attachments after removal from active visits.
alter table public.appointments drop constraint appointments_status_check,
  add constraint appointments_status_check check (status in (
    'new','awaiting_payment','payment_review','confirmed','completed','canceled','archived'
  ));
-- Old Telegram keyboards used unstable array offsets.
alter table public.bot_pending_booking add column service_id uuid
  references public.services(id) on delete set null;
