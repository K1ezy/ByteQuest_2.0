# Vercel Frontend Deployment Reference

> **Retrieved via Firecrawl:** December 9, 2026  
> **Scope:** Gate `G1` (Frontend build, domain, CORS & env alignment), Gate `G2` (Student/instructor browser flows)  
> **Cross-checked against:** [KVM2_LIVE_PILOT_CHECKLIST.md](../KVM2_LIVE_PILOT_CHECKLIST.md), [backend.prod.env.example](../../infra/backend.prod.env.example)

---

## 1. Hobby vs. Pro Plan Limits & Fair Use

From [Vercel Hobby Plan](https://vercel.com/docs/plans/hobby) and [Vercel Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines) (updated Nov 12, 2026; retrieved 2026-12-09):

| Resource | Hobby Included (Free) | Pro Plan | Pilot Assessment (30 Students) |
| --- | --- | --- | --- |
| **Fast Data Transfer** | 100 GB / month | Flat Rate CDN / usage-based | Ample for 30–60 learners on Next.js static + CSR UI. |
| **Function Invocations** | 1,000,000 / month | Usage-based ($0.60 / 1M) | Ample; ByteQuest calls FastAPI on KVM 2 for API/grading work. |
| **Fast Origin Transfer** | 10 GB / month | Usage-based | Ample. |
| **Active CPU / Memory** | 4 hrs / 360 GB-hrs | Usage-based | Ample. |
| **Image Transformations** | 5,000 / month | Usage-based | Ample (3 workshop covers + small avatars). |
| **Domains per project** | 50 | Unlimited | Supports custom thesis domain cleanly. |

### Two Operational Guardrails on Vercel Hobby
1. **No automatic unpausing if a limit is hit:** Per [Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines), if a Hobby team exceeds an included monthly limit, Vercel can pause the team for up to 30 days and it does **not** automatically resume. Monitor Usage in the Vercel Dashboard during rehearsal.
2. **Never run automated load tests against Vercel:** Vercel explicitly lists **"Load Testing without authorization"** under *"Never fair use"*. Run ByteQuest's 30-student synthetic load test (`backend/tests/load_test_pilot.py`) directly against your **Hostinger KVM 2 API (`https://api.<your-domain>`)**, never against the Vercel frontend origin.

---

## 2. Monorepo & Environment Variable Configuration

From [Vercel Monorepos](https://vercel.com/docs/monorepos) and [Vercel Environment Variables](https://vercel.com/docs/environment-variables) (retrieved 2026-12-09):

1. **Root Directory:** Set the Vercel project **Root Directory** to `frontend` so Vercel builds `frontend/package.json` (`next build`) cleanly without scanning `backend/` or `ml_pipeline/`.
2. **Required Production Environment Variables (from `frontend/.env.production.example`):**
   - `NEXT_PUBLIC_API_BASE_URL` (or exact API URL variable ending in `/api/v1`, pointing to `https://api.<your-domain>/api/v1`)
   - `NEXT_PUBLIC_SUPABASE_URL` (hosted Supabase project URL)
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (browser-safe publishable/anon key — **never** `SUPABASE_SERVICE_ROLE_KEY`)
3. **Important Next.js / Vercel rule:** `NEXT_PUBLIC_*` variables are **inlined at build time**. Changing any `NEXT_PUBLIC_*` variable in Vercel requires triggering a **redeploy** for the change to take effect.
4. **Origin & CORS lockstep:**
   - The exact Vercel production HTTPS origin (`https://<your-domain>`) must match:
     - `CORS_ORIGINS=["https://<your-domain>"]` in `infra/backend.prod.env` (wildcard `*` and `http://` are rejected by ByteQuest production validation), and
     - Supabase Auth **Site URL** and **Redirect URLs** (so password reset returns to the exact production frontend).
   - Deploy the VPS API first, verify `/api/v1/chat/status` and `/readyz`, then deploy the matching Vercel frontend commit. Roll back both together if smoke checks fail.
