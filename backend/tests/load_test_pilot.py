"""Load test with synthetic student sessions and published Workshop challenges.

Set BYTEQUEST_STUDENT_TOKENS_FILE to a JSON array of distinct access tokens,
BYTEQUEST_ACTIVITY_ID, and BYTEQUEST_SOURCE_FILE to a passing solution.
Set BYTEQUEST_LOAD_STUDENTS to match the token count (default: 30).
For a mixed-language burst, use BYTEQUEST_LOAD_WORKLOAD_FILE instead. Each
entry has token, activity_id, and source_file, relative to the workload file.
Set BYTEQUEST_LOAD_P95_SECONDS to the agreed end-to-end target for this run.
Never commit tokens or use real students for this test.
"""

import asyncio
import json
import math
import os
import statistics
import time
import uuid
from pathlib import Path

import httpx

BASE = os.environ.get("BYTEQUEST_BASE_URL", "http://127.0.0.1:8000").rstrip("/")
STUDENTS = int(os.environ.get("BYTEQUEST_LOAD_STUDENTS", "30"))


async def prepare_student(client, token, activity_id, code):
    headers = {"Authorization": f"Bearer {token}"}
    dashboard = await client.get(f"{BASE}/api/v1/pilot/dashboard", headers=headers)
    dashboard.raise_for_status()
    draft = await client.put(f"{BASE}/api/v1/pilot/drafts/{activity_id}",
                             headers=headers, json={"source_code": code})
    draft.raise_for_status()


async def grade_student(client, token, activity_id, code, index):
    headers = {"Authorization": f"Bearer {token}"}
    started = time.monotonic()
    response = await client.post(f"{BASE}/api/v1/submission-jobs", headers={**headers,
        "Idempotency-Key": f"load-{uuid.uuid4()}"}, json={"activity_id": activity_id,
        "source_code": code, "dry_run_only": False})
    response.raise_for_status()
    job_id = response.json()["id"]
    while time.monotonic() - started < 90:
        status = await client.get(f"{BASE}/api/v1/submission-jobs/{job_id}", headers=headers)
        status.raise_for_status()
        job = status.json()
        if job["status"] in ("completed", "failed"):
            result = job.get("result") or {}
            timing = result.get("timing") or {}
            return {"student": index, "status": job["status"], "job_id": job_id,
                    "attempt_id": result.get("attempt_id"),
                    "passed": (result.get("evaluation") or {}).get("is_successful"),
                    "seconds": round(time.monotonic() - started, 2), "error": job.get("error"),
                    "ready_queue_seconds": timing.get("ready_queue_seconds"),
                    "final_run_seconds": timing.get("final_run_seconds")}
        await asyncio.sleep(2)
    return {"student": index, "status": "pending", "seconds": 90, "error": None}


def workload():
    if manifest := os.environ.get("BYTEQUEST_LOAD_WORKLOAD_FILE"):
        path = Path(manifest)
        entries = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(entries, list) or any(not isinstance(entry, dict) for entry in entries):
            raise SystemExit("The workload file must contain a list of student entries.")
        try:
            rows = [(entry["token"], entry["activity_id"], path.parent / entry["source_file"]) for entry in entries]
        except (KeyError, TypeError):
            raise SystemExit("Each workload entry needs token, activity_id and source_file.") from None
    else:
        tokens_path = os.environ.get("BYTEQUEST_STUDENT_TOKENS_FILE")
        activity_id = os.environ.get("BYTEQUEST_ACTIVITY_ID")
        source_file = os.environ.get("BYTEQUEST_SOURCE_FILE")
        if not all((tokens_path, activity_id, source_file)):
            raise SystemExit("Set BYTEQUEST_LOAD_WORKLOAD_FILE or the token, activity and source settings.")
        tokens = json.loads(Path(tokens_path).read_text(encoding="utf-8"))
        if not isinstance(tokens, list):
            raise SystemExit("The token file must contain a JSON array.")
        rows = [(token, activity_id, Path(source_file)) for token in tokens]

    tokens = [token for token, _, _ in rows]
    if (len(tokens) != STUDENTS or any(not isinstance(token, str) or not token for token in tokens)
            or len(set(tokens)) != STUDENTS):
        raise SystemExit(f"The token file must contain {STUDENTS} distinct synthetic student tokens.")
    return [(token, str(uuid.UUID(activity_id)), path.read_text(encoding="utf-8")) for token, activity_id, path in rows]


def print_timings(results, field):
    values = sorted(result[field] for result in results if isinstance(result.get(field), (int, float)))
    if values:
        p95 = values[math.ceil(len(values) * 0.95) - 1]
        print(f"{field} (n={len(values)}): p50={statistics.median(values):.2f}s p95={p95:.2f}s")
        return p95
    return None


async def main():
    rows = workload()
    target_value = os.environ.get("BYTEQUEST_LOAD_P95_SECONDS")
    try:
        target = float(target_value) if target_value is not None else None
        if target is not None and (not math.isfinite(target) or target <= 0):
            raise ValueError
    except ValueError:
        raise SystemExit("BYTEQUEST_LOAD_P95_SECONDS must be a positive number.") from None
    async with httpx.AsyncClient(timeout=20) as client:
        await asyncio.gather(*(prepare_student(client, *row) for row in rows))
        results = await asyncio.gather(*(grade_student(client, *row, i)
                                         for i, row in enumerate(rows, 1)), return_exceptions=True)
    for item in results:
        print(item if not isinstance(item, Exception) else f"request failure: {type(item).__name__}: {item}")
    completed = [r for r in results if isinstance(r, dict) and r["status"] == "completed"]
    attempt_ids = {r["attempt_id"] for r in completed if r.get("attempt_id")}
    within_30 = sum(r["seconds"] <= 30 for r in completed)
    print(f"Completed: {len(completed)}/{STUDENTS}; distinct grades: {len(attempt_ids)}; within 30s: {within_30}/{STUDENTS}")
    total_p95 = print_timings(completed, "seconds")
    print_timings(completed, "ready_queue_seconds")
    print_timings(completed, "final_run_seconds")
    if len(completed) != STUDENTS or len(attempt_ids) != STUDENTS or not all(r["passed"] for r in completed):
        raise SystemExit(1)
    if (target is not None and (total_p95 is None or total_p95 > target)) or (
        target is None and within_30 * 10 < STUDENTS * 9
    ):
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
