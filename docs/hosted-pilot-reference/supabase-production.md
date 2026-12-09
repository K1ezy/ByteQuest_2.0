# Hosted Supabase Production Reference

> **Retrieved via Firecrawl:** December 9, 2026  
> **Scope:** Gate `G1` (Migrations, Auth, Storage), Gate `G2` (Role & privacy isolation), Gate `G4` (Connection pool under 30-student load), Gate `G5` (Backup & restore)  
> **Cross-checked against:** [backend.prod.env.example](../../infra/backend.prod.env.example), [docker-compose.yml](../../infra/docker-compose.yml), [KVM2_LIVE_PILOT_CHECKLIST.md](../KVM2_LIVE_PILOT_CHECKLIST.md)

---

## 1. Connection Pooling & Compute Ceiling Math (CRITICAL)

From [Supabase Compute and Disk](https://supabase.com/docs/guides/platform/compute-and-disk), [Connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres), and [Connection Management](https://supabase.com/docs/guides/database/connection-management) (retrieved 2026-12-09):

| Compute Size | Monthly Est. | RAM | Database Max Connections | Pooler Max Clients | **Default Pool Size** |
| --- | --- | --- | ---: | ---: | ---: |
| **Nano (Free Plan)** | $0 | Up to 0.5 GB | 60 | 200 | **15** |
| **Micro (Pro Default)** | ~$10 | 1 GB | 60 | 200 | **15** |
| **Small** | ~$15 | 2 GB | 90 | 400 | **15** |
| **Medium** | ~$60 | 4 GB | 120 | 600 | **15** |

### Connection Mode Selection for ByteQuest on KVM 2
- **Direct connection (`db.<ref>.supabase.co:5432`):** IPv6 only unless you purchase the paid IPv4 add-on (note: enabling the IPv4 add-on replaces `AAAA` with `A`—it is not dual-stack).
- **Shared Pooler — Session Mode (`<pooler-host>:5432`):** IPv4-compatible, supports prepared statements and persistent FastAPI/SQLAlchemy pools. **Recommended for ByteQuest's KVM 2 VPS.**
- **Shared Pooler — Transaction Mode (`<pooler-host>:6543`):** Does **not** support prepared statements or query pipelining. Avoid unless SQLAlchemy prepared statements are explicitly disabled.

### CRITICAL TRAP: `DB_CONNECTION_BUDGET=26` vs. Default Pool Size `15`
- ByteQuest's [backend.prod.env.example:8–10](../../infra/backend.prod.env.example) + [docker-compose.yml:52, 97–98](../../infra/docker-compose.yml) configure:
  - FastAPI: `UVICORN_WORKERS=2` × (`DB_POOL_SIZE=4` + `DB_MAX_OVERFLOW=4`) = **16** connections
  - Grading worker: `DB_POOL_SIZE=5` + `DB_MAX_OVERFLOW=5` = **10** connections
  - Total ceiling: **`26` simultaneous Session-mode connections**
- Because **Nano, Micro, Small, and Medium all ship with `Default Pool Size = 15`**, running ByteQuest on Session Mode (`5432`) without changing Supabase's pool size will fail under 30-student concurrency with `MaxClientsInSessionMode`.
- **Required pre-provisioning action (pick one):**
  1. **Recommended:** In **Supabase Dashboard → Database Settings → Connection Pooling**, raise **Pool Size** from `15` to **`30`–`35`** (leaves `25–30` of the `60` Postgres connections free for Supabase Auth, Storage, and `pg_cron`, consistent with Supabase's 40–80% guidance when PostgREST is not heavily used), **OR**
  2. Keep Pool Size at `15` and lower ByteQuest's pool ceiling to `≤ 14` (e.g., `UVICORN_WORKERS=2`, `DB_POOL_SIZE=2`, `DB_MAX_OVERFLOW=2` = 8 + worker `DB_POOL_SIZE=3`, `DB_MAX_OVERFLOW=2` = 5 → total `13`).

---

## 2. Supabase Auth Rate Limits & Custom SMTP (CRITICAL FOR 30-STUDENT LAB)

From [Supabase Auth Rate Limits](https://supabase.com/docs/guides/auth/rate-limits) (updated Dec 4, 2026) and [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) (retrieved 2026-12-09):

| Auth Operation | Endpoint(s) | Scope | Default Limit | Customizable? |
| --- | --- | --- | --- | --- |
| **Emails sent (built-in)** | All Auth email endpoints | Project | **2 emails / hour** (all plans) | Only via Custom SMTP / Hook |
| **Sign-ups & Sign-ins** | `/auth/v1/signup`, `/auth/v1/recover`, `/auth/v1/otp`, `/auth/v1/user` | **IP Address** | **30 req / 5 min** (burst 30) | Yes (Dashboard / Mgmt API) |
| **Verification** | `/auth/v1/verify` | **IP Address** | **30 req / 5 min** (burst 30) | Yes |
| **Token requests** | `/auth/v1/token` (password, refresh, PKCE) | **IP Address** | **150 req / 5 min** (burst 30) | Yes |
| **Per-user cooldown** | `/auth/v1/signup`, `/auth/v1/recover`, `/auth/v1/otp` | User | 1 req / 60 sec | Yes |

### Two Classroom-Lab Traps to Fix Before Gate `G2`
1. **Shared campus NAT IP collision (`30 req / 5 min`):** In a computer lab where all 30 students share one public IP address, simultaneous sign-up or sign-in (+ a single retry or instructor account) exceeds `30 req / 5 min` and triggers `429 Too Many Requests`. **Raise the Sign-up / Sign-in & Verification IP rate limits in Supabase Dashboard → Authentication → Rate Limits** (e.g., to `100`–`150 / 5 min`) before the pilot session.
2. **Built-in email ceiling (`2 emails / hour`):** Built-in Supabase email cannot support classroom password resets or invitations. Configure **Custom SMTP** (e.g., Resend, AWS SES, Postmark, or institutional SMTP) before enabling password recovery, and verify delivery with a synthetic account.
3. **Redirect URLs:** From [Auth Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), set **Site URL** to your exact production Vercel HTTPS origin (`https://<your-domain>`) and explicitly allowlist recovery/onboarding redirect paths (never localhost in production).

---

## 3. Free vs. Pro Plan Limits, Storage, Cron & Backups

From [Supabase Pricing](https://supabase.com/pricing), [Storage Access Control](https://supabase.com/docs/guides/storage/security/access-control), and [Supabase Cron](https://supabase.com/docs/guides/cron) (retrieved 2026-12-09):

| Feature | Free Plan (Nano) | Pro Plan (Micro+) | ByteQuest Pilot Impact |
| --- | --- | --- | --- |
| **Inactivity pausing** | Pauses after **1 week** of inactivity | Never | Risk during multi-week pilot gaps if Free is used without activity/upgrade. |
| **Automatic backups** | **Not included** | 7 days daily | On Free, encrypted offsite backups via `infra/backup-supabase.sh` + Gate `G5` restore drill are mandatory. |
| **Database size** | 500 MB | 8 GB included | Adequate for a 30-student rehearsal/pilot, monitor `document_chunks` vector size. |
| **Egress** | 5 GB (5 GB cached) | 250 GB | Monitor if 30 students repeatedly download large PDFs. |
| **Max file upload size** | **50 MB** | 500 GB | **Note:** [Caddyfile:18](../../infra/Caddyfile) allows `52 MiB` (`54,525,952` B), which is `2 MiB` above Supabase Free's `50 MB` limit. Keep PDFs `≤ 45 MB` (ByteQuest student chat PDF cap is already `10 MiB`). |
| **MAUs** | 50,000 | 100,000 | Ample for 30–222 pilot/survey users. |
| **Storage RLS** | Private buckets enforce `storage.objects` RLS; signed URLs skip re-checking after issuance; `service_role` bypasses RLS | Same | Matches ByteQuest's private instructional PDF bucket architecture. |
| **Supabase Cron (`pg_cron`)** | Supported (`cron.job`, `cron.job_run_details`); max 8 concurrent jobs, `≤ 10 min` each | Same | Supports `bytequest-expire-chat-history` before enabling `CHAT_HISTORY_ENABLED=true`. |
