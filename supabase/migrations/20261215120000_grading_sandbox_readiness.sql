alter table public.grading_worker_heartbeat
    add column sandbox_ready boolean not null default false;
