create table public.quiz_submission_receipts (
    student_id uuid not null references public.profiles(id) on delete cascade,
    idempotency_key varchar(100) not null,
    attempt_id uuid not null unique references public.activity_attempts(id) on delete cascade,
    response_json jsonb not null,
    primary key (student_id, idempotency_key)
);

alter table public.quiz_submission_receipts enable row level security;
revoke all on table public.quiz_submission_receipts from public, anon, authenticated;
