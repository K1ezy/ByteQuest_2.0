"""Unit tests for grading worker availability reporting on submission jobs."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import uuid

from app.api.submission_jobs import view
from app.services.monitoring import HEARTBEAT_STALE_AFTER, grading_runner_available


class _FakeDb:
    def __init__(self, seen_at, sandbox_ready=True):
        self._heartbeat = SimpleNamespace(seen_at=seen_at, sandbox_ready=sandbox_ready) if seen_at else None

    def get(self, _model, _pk):
        return self._heartbeat


def _fake_job(status: str = "queued", dry_run_only: bool = True):
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=uuid.uuid4(),
        activity_id=uuid.uuid4(),
        status=status,
        dry_run_only=dry_run_only,
        result_json=None,
        error_message=None,
        created_at=now,
        attempts=0,
        next_attempt_at=now,
    )


def test_worker_is_available_handles_missing_stale_and_fresh_heartbeats():
    now = datetime.now(timezone.utc)
    assert grading_runner_available(_FakeDb(None)) is False
    assert grading_runner_available(_FakeDb(now - HEARTBEAT_STALE_AFTER - timedelta(seconds=5))) is False
    assert grading_runner_available(_FakeDb(now, sandbox_ready=False)) is False
    assert grading_runner_available(_FakeDb(now - timedelta(seconds=10))) is True


def test_view_reports_worker_available_on_queued_jobs():
    now = datetime.now(timezone.utc)
    student = SimpleNamespace(id=uuid.uuid4())

    offline_payload = view(_fake_job("queued"), _FakeDb(None), student)
    assert offline_payload["worker_available"] is False

    online_payload = view(_fake_job("queued"), _FakeDb(now - timedelta(seconds=5)), student)
    assert online_payload["worker_available"] is True

    # Completed jobs always report True without needing a heartbeat query
    completed_payload = view(_fake_job("completed"), _FakeDb(None), student)
    assert completed_payload["worker_available"] is True
