# Google Gemini API Quotas, Billing & Privacy Reference

> **Retrieved via Firecrawl:** December 9, 2026  
> **Scope:** Gate `G6` (AI scope, privacy compliance, budget caps & institutional consent alignment)  
> **Cross-checked against:** [backend.prod.env.example](../../infra/backend.prod.env.example), [KVM2_LIVE_PILOT_CHECKLIST.md](../KVM2_LIVE_PILOT_CHECKLIST.md)

---

## 1. Verified Active Model IDs & Pricing

From [Gemini API Models](https://ai.google.dev/gemini-api/docs/models), [Embeddings](https://ai.google.dev/gemini-api/docs/embeddings), and [Pricing](https://aistudio.google.com/docs/pricing) (retrieved 2026-12-09):

| ByteQuest Config (`backend.prod.env.example:31–34`) | Live Official Model ID | Status | Paid Tier Price (per 1M tokens, USD) | Used to Improve Google Products? |
| --- | --- | --- | --- | --- |
| `GEMINI_MODEL_ID=gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` | **Active (Current)** — replacement for deprecated `gemini-2.5-flash` | **$0.30** input / **$2.50** output (incl. thinking tokens) | **No** (Paid) / **Yes** (Free) |
| `GEMINI_EMBEDDING_MODEL=gemini-embedding-2` | `gemini-embedding-2` | **Active (Current)** — multimodal RAG embeddings | **$0.20** text input | **No** (Paid) / **Yes** (Free) |
| `GEMINI_EMBEDDING_DIM=768` | `output_dimensionality=768` | **Supported** via Matryoshka truncation (default 3072) | Same as above | Same as above |

- **Embedding best practice from live docs:** For text-only RAG with `gemini-embedding-2`, specify the appropriate task type / task prefix for queries vs. documents to maximize retrieval accuracy.

---

## 2. CRITICAL PRIVACY & LEGAL TERMS (Paid vs. Free + Age Rule)

From [Gemini API Additional Terms of Service](https://aistudio.google.com/docs/terms) (retrieved 2026-12-09):

1. **Paid Services are legally mandatory for student-facing apps:**
   - Google's Terms explicitly state: **"You may use only Paid Services when making API Clients available to users."**
   - Under **Unpaid Services** (Free Tier), Google uses submitted prompts, uploaded files, and responses to improve its products, and **human reviewers may read, annotate, and process API inputs/outputs**.
   - Under **Paid Services**, Google **does not** use your prompts, system instructions, cached content, or uploaded files to improve Google products.
   - **Pilot impact:** Never launch ByteQuest's classroom pilot on a Free-tier Gemini API key—doing so violates both Google's API Terms and student data-privacy expectations (Philippine Data Privacy Act / RA 10173 & Appendix C Informed Consent).
2. **Age requirement (`18+`):**
   - Gemini Developer API Terms restrict API Clients directed toward or used by individuals under 18. Confirm all consenting BSCS college participants meet the age requirement before enabling `GEMINI_ENABLED=true`, or keep `GEMINI_ENABLED=false` for any ineligible cohort (ByteQuest's core practice, quizzes, and Judge0 grading work cleanly without Gemini).

---

## 3. Rate Limits & 30-Student Classroom Cost Estimate

From [Gemini API Rate Limits](https://aistudio.google.com/docs/rate-limits) and [Billing & Spend Caps](https://aistudio.google.com/docs/billing) (retrieved 2026-12-09):

1. **How limits work:**
   - Rate limits are enforced **per project** (not per API key) across **RPM** (requests/min), **TPM** (input tokens/min), and **RPD** (requests/day, resetting at midnight Pacific Time). View exact live numbers for your project in [Google AI Studio Usage](https://aistudio.google.com/usage).
2. **Billing & Spend Cap rules (effective March 2026):**
   - Upgrading from Free to **Tier 1 (Paid)** requires linking a Cloud Billing account and **prepaying at least $5** (Prepay/Postpay billing plans took effect March 23, 2026; tier upgrade reflects within ~10 minutes of payment clearing).
   - **Important trap:** New Google Cloud Billing accounts opened **after March 2, 2026** **cannot** use the `$300` GCP Welcome Credit for Gemini API / AI Studio usage.
   - **Project Spend Caps:** Supported in AI Studio, but flagged as **experimental with ~10 minutes of overage latency**—combine AI Studio spend caps with ByteQuest's built-in per-student cap (`40 chat requests/day`, `350 / 600 / 1,100` max output tokens in [backend.prod.env.example:27–29](../../infra/backend.prod.env.example)) and leave auto-reload **off** (manual Prepay top-ups only).
3. **30-student pilot cost math (Paid Tier 1):**
   - Worst-case full day: `30 students × 40 chats = 1,200 requests/day`. Assuming ~2,500 input tokens and ~600 output tokens per request:
     - Input: `3.0M tokens × $0.30/1M = $0.90`
     - Output: `0.72M tokens × $2.50/1M = $1.80`
     - Total worst-case full-quota day: **~$2.70/day** (typical classroom session of 5–10 prompts/student costs **~$0.35–$0.70/session**).
   - Embedding 20 instructor PDFs (~100k tokens total): `0.1M × $0.20/1M ≈ $0.02`. A **$10–$15 manual Prepay balance** comfortably covers the entire rehearsal and pilot.
