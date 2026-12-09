# Judge0, Hostinger KVM 2 & Caddy Operational Reference

> **Retrieved via Firecrawl:** December 9, 2026  
> **Scope:** Gate `G1` (VPS/TLS/DNS), Gate `G3` (Grading sandbox), Gate `G4` (30-student burst capacity & recovery)  
> **Cross-checked against:** [docker-compose.yml](../../infra/docker-compose.yml), [Caddyfile](../../infra/Caddyfile), [judge0.conf.example](../../infra/judge0.conf.example), [preflight-host.sh](../../infra/preflight-host.sh), [preflight-vps.sh](../../infra/preflight-vps.sh), [KVM2_LIVE_PILOT_CHECKLIST.md](../KVM2_LIVE_PILOT_CHECKLIST.md)

---

## 1. Hostinger KVM 2 Baseline Specifications

From [Hostinger VPS Hosting](https://www.hostinger.com/ph/vps-hosting) (retrieved 2026-12-09):

| Plan | vCPU | RAM | Storage | Bandwidth | Backups |
| --- | --- | --- | --- | --- | --- |
| **KVM 2 (Pilot Target)** | 2 vCPU cores | 8 GB RAM | 100 GB NVMe | 8 TB | Free weekly backups |
| **KVM 4 (Scale-Up Option)** | 4 vCPU cores | 16 GB RAM | 200 GB NVMe | 16 TB | Free weekly backups |

- **ByteQuest preflight minimums** ([preflight-host.sh:7–9](../../infra/preflight-host.sh)): `≥ 4 GiB RAM`, `≥ 4 GiB swap`, `≥ 1 GiB free root` after swap, `x86_64`. KVM 2's 8 GB RAM + 100 GB NVMe comfortably clears these floors once 4 GiB swap is created by `vps_bootstrap.sh`.

---

## 2. Judge0 Extra CE `v1.13.1-extra` Requirements & Traps

From [Judge0 Extra CE v1.13.1 Release Notes](https://github.com/judge0/judge0/releases/tag/v1.13.1-extra) (released 2024-04-18, retrieved 2026-12-09):

1. **Security baseline:** `v1.13.1-extra` patches three critical vulnerabilities (`CVE-2024-28185`, `CVE-2024-28189`, `CVE-2024-29021`) present in `<= 1.13.0-extra`. Never deploy an older tag.
2. **OS & cgroup v1 requirement (CRITICAL DRIFT):**
   - Official Judge0 docs explicitly recommend **Ubuntu 22.04 LTS** and require disabling cgroup v2 in GRUB:
     1. Edit `/etc/default/grub` and add `systemd.unified_cgroup_hierarchy=0` to `GRUB_CMDLINE_LINUX`.
     2. Run `sudo update-grub` and `sudo reboot`.
   - **Audit finding vs. `infra/preflight-host.sh:42–48`:** `preflight-host.sh` currently accepts **both Ubuntu 22.04 and Ubuntu 24.04** and does **not** verify that `systemd.unified_cgroup_hierarchy=0` is active in `/proc/cmdline`. On Ubuntu 24.04 (systemd 255+), cgroup v1 fallback is removed/unsupported and Judge0's `isolate` sandbox fails. **Provision plain Ubuntu 22.04 LTS only**, apply the GRUB flag, reboot, and confirm `grep -q 'systemd.unified_cgroup_hierarchy=0' /proc/cmdline` before starting Compose.
3. **Telemetry notice:** Judge0 `v1.13.1-extra` notes built-in telemetry (`TELEMETRY.md`). Keep Judge0 containers on internal-only Docker networks (`judge0_api`, `judge0_data` in [docker-compose.yml:213–218](../../infra/docker-compose.yml)) with `ALLOW_ENABLE_NETWORK=false` and `ENABLE_NETWORK=false` ([judge0.conf.example:34–35](../../infra/judge0.conf.example)) so neither student code nor Judge0 workers have outbound internet access.
4. **Concurrency sizing on 2 vCPU (`KVM 2`):**
   - [judge0.conf.example:15–16](../../infra/judge0.conf.example) sets `COUNT=1`, `MAX_QUEUE_SIZE=100`, `CPU_TIME_LIMIT=5`, `WALL_TIME_LIMIT=10`, `MEMORY_LIMIT=256000` (256 MB), `ENABLE_CALLBACKS=false`, `ENABLE_WAIT_RESULT=true`.
   - Keeping `COUNT=1` on KVM 2 (2 vCPU) reserves one core for FastAPI (`UVICORN_WORKERS=2`), `submission-worker`, Caddy, and Judge0's local PostgreSQL/Redis. Rehearse 30 simultaneous submissions on the real KVM 2 before deciding whether KVM 4 (`COUNT=3`) is needed.
5. **Disk hygiene:** [docker-compose.yml:151–172](../../infra/docker-compose.yml) already includes `judge0-pruner` deleting Judge0 submissions older than 60 days every 24 hours, plus `json-file` log rotation (`50m × 3`).

---

## 3. Caddy Reverse Proxy & Automatic HTTPS

From [Caddy Automatic HTTPS](https://caddyserver.com/docs/automatic-https) and [Caddy `reverse_proxy` Directive](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) (retrieved 2026-12-09):

1. **Automatic HTTPS prerequisites:**
   - Domain `A`/`AAAA` DNS records must point to the VPS IP before starting Caddy.
   - Ports `80` and `443` must be open externally and free of conflicting listeners (verified by [preflight-host.sh:80–85](../../infra/preflight-host.sh)).
   - Persist `/data` and `/config` volumes (configured in [docker-compose.yml:31–32](../../infra/docker-compose.yml)) so Let's Encrypt / ZeroSSL certificates survive container restarts and do not hit ACME rate limits.
2. **Version pinning (`Caddy 2.10.0+`):**
   - [Caddyfile:17–26](../../infra/Caddyfile) uses `request_body { max_size ... }`, which requires Caddy `2.10.0+` (enforced by [preflight-vps.sh:97–108](../../infra/preflight-vps.sh)).
3. **Upload ceiling alignment note:**
   - [Caddyfile:18](../../infra/Caddyfile) sets `max_size 54525952` (`52 MiB`) for instructor PDF uploads (`12 MiB` for general requests). Cross-check against **Supabase Free's `50 MB` max file upload size** (see [supabase-production.md](supabase-production.md)) so an instructor PDF between `50 MB` and `52 MiB` is not accepted by Caddy only to be rejected by Supabase Storage.
4. **Reverse-proxy timeouts:**
   - Caddy's `reverse_proxy` transport defaults to no forced response-header timeout unless configured (`response_header_timeout`), which safely accommodates 10–30 second PDF indexing calls to Gemini. ByteQuest's backend enforces its own 20-second per-provider Gemini HTTP timeout.
