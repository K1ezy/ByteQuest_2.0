import asyncio
from threading import Event, Lock

import anyio

from app.services import submission_worker as worker
from app.services.judge0.client import Judge0UnavailableError, judge0_client


def test_queue_claims_resume_when_sandbox_recovers(monkeypatch):
    async def run():
        recovered = anyio.Event()
        checked = anyio.Event()
        graded = anyio.Event()

        async def probe():
            checked.set()
            if not recovered.is_set():
                raise Judge0UnavailableError("Sandbox offline")
            return True

        monkeypatch.setattr(judge0_client, "check_execution", probe)
        monkeypatch.setattr(worker, "_write_heartbeat", lambda *args: None)
        monkeypatch.setattr(worker, "SANDBOX_RETRY_SECONDS", 0, raising=False)
        monkeypatch.setattr(worker, "claim_exam", lambda: None)
        monkeypatch.setattr(worker, "claim", object)
        monkeypatch.setattr(worker, "deliver_one", lambda: False)
        monkeypatch.setattr(worker, "run_one", lambda _: anyio.from_thread.run_sync(graded.set))

        async with anyio.create_task_group() as tasks:
            tasks.start_soon(worker.main)
            with anyio.fail_after(3):
                await checked.wait()
                await anyio.sleep(0.05)
                assert not graded.is_set()
                recovered.set()
                await graded.wait()
            tasks.cancel_scope.cancel()

    asyncio.run(run())


def test_two_exam_claims_leave_room_for_practice(monkeypatch):
    async def ready():
        return True

    monkeypatch.setattr(worker.settings, "SUBMISSION_WORKER_CONCURRENCY", 3)
    monkeypatch.setattr(worker.settings, "EXAM_GRADING_CONCURRENCY", 2)
    monkeypatch.setattr(judge0_client, "check_execution", ready)
    monkeypatch.setattr(worker, "_write_heartbeat", lambda _: None)
    monkeypatch.setattr(worker, "claim_exam", object)
    monkeypatch.setattr(worker, "claim", object)

    started = Event()
    released = Event()
    lock = Lock()
    jobs: list[str] = []

    def hold(kind: str):
        with lock:
            jobs.append(kind)
            if len(jobs) == 3:
                started.set()
        released.wait(5)

    monkeypatch.setattr(worker, "grade_exam", lambda _: hold("exam"))
    monkeypatch.setattr(worker, "run_one", lambda _: hold("practice"))

    async def run():
        async with anyio.create_task_group() as tasks:
            tasks.start_soon(worker.main)
            try:
                assert await anyio.to_thread.run_sync(started.wait, 4)
                assert sorted(jobs) == ["exam", "exam", "practice"]
            finally:
                tasks.cancel_scope.cancel()
                released.set()

    asyncio.run(run())
