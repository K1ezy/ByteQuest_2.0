# Hosted Pilot Verification & Drift Audit (Gates G1–G6)

> **Audit Date:** December 9, 2026 (Asia/Manila)  
> **Method:** Live official vendor documentation scraped via **Firecrawl MCP** (`24` credits used; `1,176` monthly Free Plan credits remaining) and cross-checked against `main` (`27594a9`), `infra/`, and [KVM2_LIVE_PILOT_CHECKLIST.md](../KVM2_LIVE_PILOT_CHECKLIST.md).  
> **Code Impact:** Zero application or `infra/` files were modified during this audit pass.

---

## 1. Executive Summary — Critical Traps Caught Before Provisioning

| # | Severity | Gate | Live Official Doc Finding | Current ByteQuest Config / Doc | Action Before Provisioning |
| :---: | :---: | :---: | :--- | :--- | :--- |
| **1** | **CRITICAL** | `G1`, `G4` | Supabase **Nano (Free), Micro, Small & Medium** all default to Supavisor **`Default Pool Size = 15`** ([Compute & Disk](https://supabase.com/docs/guides/platform/compute-and-disk)). In Session Mode (`:5432`), opening >15 connections fails with `MaxClientsInSessionMode`. | [backend.prod.env.example:8–10](../../infra/backend.prod.env.example) + [docker-compose.yml:52, 97–98](../../infra/docker-compose.yml) budget **`26` connections** (`2×8` API + `10` worker). | In Supabase Dashboard → Database Settings → Connection Pooling, raise **Pool Size** from `15` to **`30–35`** (out of `60` max DB connections), **or** lower ByteQuest's ceiling to `≤ 14`. |
| **2** | **CRITICAL** | `G1`, `G2` | Supabase Auth limits `/auth/v1/signup`, `/auth/v1/recover`, `/auth/v1/verify` to **`30 req / 5 min` per IP** ([Auth Rate Limits](https://supabase.com/docs/guides/auth/rate-limits), updated Dec 4, 2026), and built-in email to **`2 emails / hour`** on every plan. | 30 students in a campus computer lab share **one NAT public IP**. Simultaneous sign-up/sign-in + 1 retry triggers `429 Too Many Requests`. | Raise Auth IP rate limits in Supabase Dashboard (e.g., `100–150 / 5 min`) **and** configure Custom SMTP ([Auth SMTP](https://supabase.com/docs/guides/auth/auth-smtp)) before Gate `G2`. |
| **3** | **CRITICAL** | `G1`, `G3` | Judge0 `v1.13.1-extra` explicitly requires **Ubuntu 22.04** with `systemd.unified_cgroup_hierarchy=0` in `/etc/default/grub` + reboot ([v1.13.1-extra Release](https://github.com/judge0/judge0/releases/tag/v1.13.1-extra)). | [preflight-host.sh:42–48](../../infra/preflight-host.sh) currently accepts **Ubuntu 24.04** and does **not** check `/proc/cmdline` for `systemd.unified_cgroup_hierarchy=0`. | Provision **plain Ubuntu 22.04 LTS only** (never 24.04 for `v1.13.1-extra`), apply the GRUB flag, reboot, and verify `/proc/cmdline` before `docker compose up`. |
| **4** | **CRITICAL** | `G6` | Gemini API Terms mandate **Paid Services only** for end-user apps; Unpaid Tier allows Google + human reviewers to train on prompts/files ([Gemini Terms](https://aistudio.google.com/docs/terms)). New GCP accounts opened after **Mar 2, 2026** cannot apply the `$300` welcome credit to Gemini API ([Billing](https://aistudio.google.com/docs/billing)). | [KVM2_LIVE_PILOT_CHECKLIST.md:16](../KVM2_LIVE_PILOT_CHECKLIST.md) already calls for a private paid key; [backend.prod.env.example:31–34](../../infra/backend.prod.env.example) uses `gemini-3.5-flash-lite` + `gemini-embedding-2` (768 dim). | Both model IDs are **verified active**. Fund Tier 1 Paid via manual Prepay (`≥ $5`; `$10–$15` covers full pilot), leave auto-reload off, set AI Studio spend cap (noting ~10 min overage latency), and verify `18+` eligibility. |
| **5** | **MEDIUM** | `G1`, `G5` | Supabase Free pauses after **1 week of inactivity**, has **no automatic backups**, and caps file uploads at **`50 MB`** ([Supabase Pricing](https://supabase.com/pricing)). | [Caddyfile:18](../../infra/Caddyfile) allows `52 MiB` (`54,525,952` B) PDF uploads—`2 MiB` above Supabase Free's `50 MB` limit. | Keep instructor PDFs `≤ 45 MB` (or tighten Caddyfile to `50 MB` if staying on Free), run `infra/backup-supabase.sh` + Gate `G5` restore drill, and consider Pro (`$25/mo`) during active pilot weeks to eliminate inactivity pausing. |
| **6** | **MEDIUM** | `G4` | Vercel Hobby includes `100 GB` transfer / `1M` invocations (ample for 30 students), **but** forbids unauthorized load testing under [Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines) and pauses for 30 days with no auto-resume if any limit is exceeded. | Gate `G4` requires a 30-student concurrent load rehearsal. | Target `backend/tests/load_test_pilot.py` strictly at the **KVM 2 API (`https://api.<domain>`)**, never at the Vercel frontend URL. |

---

## 2. Gate-by-Gate Readiness Cross-Check (`G1–G6`)

| Gate | Status vs. Live Vendor Docs | Reference Brief |
| --- | --- | --- |
| **G1. Candidate & Hosted Deployment** | **Verified Safe:** Caddy `2.10.0+` digest enforcement (`preflight-vps.sh:97–108`), Caddy `/data` & `/config` persistence, Hostinger KVM 2 (`2 vCPU / 8 GB RAM / 100 GB NVMe`), Vercel `Root Directory = frontend`.<br>**Fix Before Provisioning:** Trap #1 (Supabase Pool Size `15` → `30–35`), Trap #3 (Ubuntu 22.04 + GRUB cgroup v1 check), Trap #5 (`50 MB` Free upload ceiling). | [judge0-vps-caddy.md](judge0-vps-caddy.md)<br>[supabase-production.md](supabase-production.md)<br>[vercel-frontend.md](vercel-frontend.md) |
| **G2. Role & Privacy Acceptance** | **Verified Safe:** Private Storage bucket + `storage.objects` RLS + signed URLs, exact HTTPS `CORS_ORIGINS` enforcement.<br>**Fix Before Provisioning:** Trap #2 (raise Auth IP rate limit above `30/5 min` for shared lab NAT IP + configure Custom SMTP to replace `2 emails/hr` default). | [supabase-production.md](supabase-production.md)<br>[vercel-frontend.md](vercel-frontend.md) |
| **G3. Grading & Content** | **Verified Safe:** `v1.13.1-extra` patches CVEs `2024-28185/28189/29021`, internal Docker networks (`judge0_api`, `judge0_data`), `ENABLE_NETWORK=false`, `judge0-pruner` 60-day cleanup.<br>**Verify on Live VPS:** `COUNT=1` latency on 2-vCPU KVM 2 with Python/C++/Java. | [judge0-vps-caddy.md](judge0-vps-caddy.md) |
| **G4. Classroom Capacity & Recovery** | **Fix Before Rehearsal:** Trap #1 (Pool Size) + Trap #6 (point `load_test_pilot.py` at KVM 2 API, not Vercel). Confirm `pg_cron` (`bytequest-expire-chat-history`) runs cleanly (`≤ 8` concurrent jobs, `≤ 10 min`). | [supabase-production.md](supabase-production.md)<br>[vercel-frontend.md](vercel-frontend.md) |
| **G5. Backup & Restore** | **Verified Critical on Free:** Supabase Free has **zero automatic backups**. Must execute `infra/backup-supabase.sh` + isolated restore via `infra/restore-supabase-backup.sh` before admitting real students. | [supabase-production.md](supabase-production.md) |
| **G6. Scope, Operations & Launch Approval** | **Verified Safe:** `gemini-3.5-flash-lite` (`$0.30/$2.50` per 1M) & `gemini-embedding-2` (`$0.20` per 1M, 768 dims) are live active IDs; worst-case 30-student AI spend is `~$2.70/day`.<br>**Required:** Paid Tier 1 Prepay key only (Trap #4), `18+` participant verification, and finalized Appendix C consent & institutional approvals. | [gemini-api-quotas-privacy.md](gemini-api-quotas-privacy.md) |

---

## 3. Recommended Pre-Provisioning Order (When Ready to Deploy)

1. **Provision Hostinger KVM 2** with **Ubuntu 22.04 LTS** → apply `systemd.unified_cgroup_hierarchy=0` in `/etc/default/grub` → `sudo update-grub && sudo reboot` → confirm in `/proc/cmdline` → run `vps_bootstrap.sh` + `preflight-host.sh`.
2. **Configure Hosted Supabase** → raise Supavisor **Pool Size** from `15` to `30–35` (Session Mode `:5432`) → raise **Auth IP rate limits** (`100–150 / 5 min`) → configure **Custom SMTP** → set exact HTTPS **Site URL** & **Redirect URLs** → push migrations via `supabase db push --dry-run` then `supabase db push` (without `--include-seed`).
3. **Fund Gemini Paid Tier 1 (if AI enabled)** → link billing & Prepay `$10–$15` (auto-reload off) → set project spend cap → place key only in `infra/backend.prod.env` (`chmod 600`).
4. **Deploy VPS API first** (`preflight-vps.sh` → `docker compose --profile vps up -d --build` → `smoke-vps.sh`) → **then deploy Vercel frontend** (`Root Directory = frontend`, `NEXT_PUBLIC_*` env vars, matching `CORS_ORIGINS`).
5. **Run Gates `G2–G5`** with synthetic accounts (aiming load tests at the KVM 2 API, never Vercel) and complete **Gate `G6`** institutional sign-off before admitting real students.

---

## 4. Primary Sources Retrieved (2026-12-09 via Firecrawl MCP)

- Judge0 `v1.13.1-extra`: https://github.com/judge0/judge0/releases/tag/v1.13.1-extra
- Hostinger VPS Plans: https://www.hostinger.com/ph/vps-hosting
- Caddy Automatic HTTPS & Reverse Proxy: https://caddyserver.com/docs/automatic-https · https://caddyserver.com/docs/caddyfile/directives/reverse_proxy
- Supabase Postgres Connections, Pooler & Compute Limits: https://supabase.com/docs/guides/database/connecting-to-postgres · https://supabase.com/docs/guides/database/connection-management · https://supabase.com/docs/guides/platform/compute-and-disk
- Supabase Auth Rate Limits, Custom SMTP & Redirects: https://supabase.com/docs/guides/auth/rate-limits · https://supabase.com/docs/guides/auth/auth-smtp · https://supabase.com/docs/guides/auth/redirect-urls
- Supabase Pricing, Storage RLS & Cron: https://supabase.com/pricing · https://supabase.com/docs/guides/storage/security/access-control · https://supabase.com/docs/guides/cron
- Vercel Hobby Plan, Fair Use, Monorepos & Env Vars: https://vercel.com/docs/plans/hobby · https://vercel.com/docs/limits/fair-use-guidelines · https://vercel.com/docs/monorepos · https://vercel.com/docs/environment-variables
- Google Gemini Models, Embeddings, Rate Limits, Pricing, Billing & Terms: https://ai.google.dev/gemini-api/docs/models · https://ai.google.dev/gemini-api/docs/embeddings · https://ai.google.dev/gemini-api/docs/rate-limits · https://aistudio.google.com/docs/pricing · https://aistudio.google.com/docs/billing · https://aistudio.google.com/docs/terms
