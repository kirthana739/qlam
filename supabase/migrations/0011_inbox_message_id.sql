-- 0011_inbox_message_id.sql
-- Step 8: Add message_id for webhook deduplication and OTP polling index on public.emails

alter table public.emails
  add column if not exists message_id text;

-- Plain unique index (not partial) so upsert(..., { onConflict: 'message_id' }) works
create unique index if not exists idx_emails_message_id
  on public.emails(message_id);

-- Speed up worker OTP polling: user_id, read = false, created_at >= runStartedAt, otp_code is not null
create index if not exists idx_emails_otp_poll
  on public.emails(user_id, read, created_at desc)
  where otp_code is not null;
