# ByteQuest 2.0 Classroom Pilot Operator Runbook

This runbook guides lab administrators, instructors, and engineers through operating and verifying the ByteQuest 2.0 Classroom Pilot for a cohort of 30 concurrent students.

---

## 1. Hard Safety Gates (Enforced by Configuration)

Before launching any classroom session, verify the following safety gates:

| Gate | Configuration Setting | Expected Production Value | Purpose / Constraint |
| :--- | :--- | :--- | :--- |
| **Research Telemetry** | `ML_SHADOW_ENABLED`, `ML_SHADOW_RESEARCH_APPROVED`, `RESEARCH_CONSENT_ACTIVE` | `false` | Keep shadow scoring and research collection off until institutional approval, approved consent text, and data-handling rules are supplied. The withdrawal page must confirm a server response before reporting success. |
| **Outbound Email** | `EMAIL_ENABLED`, `OUTBOUND_EMAIL_ENABLED`, institutional SMTP | `false` | No external SMTP emails are dispatched. Supabase Auth password recovery needs separately configured institutional email delivery before it is usable in production. |
| **Hidden Answer Protection** | Student activity and grading responses | Automatic | Students receive visible sample cases and feedback on their own graded work. Hidden cases, instructor reference code, and quiz answer keys stay private. |

The local quota and access matrix is recorded in [Local API security](LOCAL_API_SECURITY.md). The pilot uses Postgres counters shared by API workers; a 429 response includes `Retry-After` so students can wait without losing saved drafts. This does not configure a hosted Supabase project.
The local multi-role rehearsal creates and cleans up its synthetic accounts. Choose worker concurrency within the database and Judge0 capacity measured on the rehearsal stack.

---

## 2. Lab Station & Shared-Computer Protocol

Classroom computer labs frequently have students rotating across shared workstations.

### Student Sign-Out Procedure
When a student finishes a session:
1. Clicking **Sign Out** triggers `signOutSharedComputer()` in `frontend/src/lib/supabase.ts`.
2. This invokes `supabase.auth.signOut({ scope: 'local' })`.
3. All local drafts, autosaved code fragments, exam snapshots, and session tokens matching `bytequest:*`, `draft:*`, `exam:*`, and `sb-*` are purged from both `localStorage` and `sessionStorage`.
4. The workstation client is cleanly redirected to `/onboarding`.

---

## 3. Network Resilience & Live Draft Sync

### Classroom Wi-Fi Reconnect Banner
- If network connectivity drops, an assertive status banner appears: *"Connection lost — your code is being saved safely on this device and will sync automatically when reconnected."*
- Synced Draft Status Pill states:
  - `Syncing draft...` (in-flight network request)
  - `Draft synced at HH:MM:SS` (persisted on server)
  - `Saved locally (waiting for network)` (offline safe mode)
- On network restoration (`window.addEventListener('online')`), local drafts are automatically flushed to the server.

### Idempotent Submissions & Double-Click Protection
- The browser retains an idempotency key in session storage until the server acknowledges the job. The API also deduplicates identical work submitted within 15 seconds.
- Submissions queue into `submission_jobs`. A worker retries transient failures with bounded backoff, up to `SUBMISSION_MAX_RETRIES`; stale running jobs are recovered after 120 seconds.
- Open **Admin → Monitoring** to check the **ByteQuest grading worker**, **Judge0 sandbox**, and **Submission queue** separately. The worker writes a heartbeat every 15 seconds. A heartbeat older than 60 seconds is stale. The Judge0 check runs a small Python program and shares its result across Admin Overview and Monitoring for 15 seconds. Refresh after that interval to recheck it.
- Students can leave the results page and return to the same submission. If automatic retries are exhausted, **Retry grading** uses the original code and acceptance time, including after the challenge closes. If Judge0 is waiting through a cooldown, the worker schedules the next attempt after it ends.

---

## 4. Workshop practice rehearsal

1. Have the synthetic instructor publish a reviewed concept check and verified coding challenge to the intended Workshop. Use the join code with synthetic students and check that an outside account has no access. Test a private Workshop PDF download with both accounts.
2. From **Next up** on a signed-in physical phone, answer part of the quiz and return to **Resume quiz** in the same tab. Submit, review the graded choices and check that repeating a request after a lost response returns the original result. Switch accounts and verify answers stay with their owner.
3. In Arena, edit code, refresh or briefly disconnect, and use **Resume coding**. Run a sample and check that it creates no grade. Submit one failing and one passing official attempt, check the feedback and pass mark, and confirm the same grades in **Workshop → Progress**, **Gradebook** and **Activity Analysis**.
4. Rehearse the 30-student burst against the authorized rehearsal VPS API. Record queue wait, execution and end-to-end time separately. During separate recovery checks, restart a stopped worker and restore a briefly unavailable Judge0. Follow the original job through recovery and confirm one final grade and one eligible XP award.
5. Use the isolated restore project to sign in, open a restored private PDF, confirm Workshop membership and submit another activity. Record the revision, migration, environment, operator, and evidence for each gate. [Hosted acceptance gates](SYSTEM_STATUS_AND_RELEASE_PLAN.md#5-six-gates-before-a-live-classroom-pilot)

For the study navigation check, use a signed-in physical phone with a synthetic student. Open **Progress** from the rail. Filter Quest Map, open an activity below the fold, refresh it, and verify the return action restores the selected card and filters. Submit an official coding challenge, leave its result page while it grades, and open **Result ready** from the top bar. Confirm that the Passed result leads back to the origin, then repeat with Reduce Motion enabled. Record the device, browser, revision, and observed outcomes before freezing the study build.

---

## 5. Verification Commands

Run these verification suites before every pilot session:

```bash
# 1. Frontend validation (TypeScript typecheck + ESLint)
cd frontend
npm run typecheck
npm run lint
npm run build
npm run test:layout

# 2. Backend tests and local multi-role rehearsal (local Supabase and Judge0)
cd ../backend
python -m pytest -v
python tests/qa_live_multi_role.py --students 30

# 3. Hosted load test on the rehearsal VPS API
export BYTEQUEST_BASE_URL=https://api.example.test
export BYTEQUEST_LOAD_WORKLOAD_FILE=/secure/path/workload.json
export BYTEQUEST_LOAD_P95_SECONDS=30 # Replace with the target agreed for this rehearsal
python tests/load_test_pilot.py
```

Provision 30 synthetic accounts and join them to the pilot Workshops before the hosted run. Keep `workload.json` outside Git. Each of its 30 entries has the student's `token`, a published coding challenge `activity_id`, and a `source_file` for a known passing solution. The script first saves the drafts, then starts the official submissions together. Save its queue, final execution and total-time results with the VPS resource measurements.

---

## 6. Incident Troubleshooting

| Symptom | Cause | Remedy |
| :--- | :--- | :--- |
| Student cannot submit a Workshop activity | Activity is closed or its Workshop is no longer available to the student | Check the membership, published destination and closing time. Reopen an activity only when its publication rules allow it. |
| Submission stuck in `queued` or `running` | ByteQuest worker unavailable, Judge0 unavailable, or grading delayed | Check **Admin → Monitoring**. Restart the ByteQuest worker if its heartbeat is stale. Check the sandbox service and queue if the Judge0 test fails. Stale running jobs are eligible for recovery after 120 seconds. |
| Student cannot reset password | Supabase Auth email delivery is not configured | Configure institutional SMTP and approved redirect URLs before enabling email recovery; use an authorized Supabase admin process for urgent account recovery. |
