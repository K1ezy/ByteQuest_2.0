#!/usr/bin/env bash
# Check that a prepared Ubuntu VPS meets ByteQuest's documented minimums.
# This script is read-only and does not start or modify any services.
set -Eeuo pipefail
IFS=$'\n\t'

readonly MIN_MEMORY_BYTES=$((4 * 1024 * 1024 * 1024))
readonly MIN_SWAP_BYTES=$((4 * 1024 * 1024 * 1024))
readonly MIN_ROOT_FREE_BYTES=$((1 * 1024 * 1024 * 1024))
errors=0

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  errors=$((errors + 1))
}

pass() {
  printf 'OK: %s\n' "$*"
}

for command_name in awk df docker ss swapon; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    fail "Required command not found: ${command_name}."
  fi
done

if ((errors > 0)); then
  exit 1
fi

if [[ "$(uname -m)" != "x86_64" ]]; then
  fail "This backend lock and deployment target require x86_64 (found $(uname -m))."
else
  pass "Host architecture is x86_64."
fi

if [[ ! -r /etc/os-release ]]; then
  fail "Cannot read /etc/os-release to verify the host distribution."
else
  # shellcheck disable=SC1091
  source /etc/os-release
  if [[ "${ID:-}" != "ubuntu" ]]; then
    fail "Supported host for Judge0 v1.13.1-extra is Ubuntu 22.04 LTS (found ${PRETTY_NAME:-unknown})."
  elif [[ "${VERSION_ID:-}" == "22.04" ]]; then
    pass "Host is ${PRETTY_NAME}."
  elif [[ "${VERSION_ID:-}" == "24.04" && "${SKIP_CGROUP_CHECK:-0}" == "1" ]]; then
    pass "Host is ${PRETTY_NAME} (SKIP_CGROUP_CHECK=1 override active)."
  else
    fail "Judge0 v1.13.1-extra requires Ubuntu 22.04 LTS with cgroup v1 (found ${PRETTY_NAME:-unknown}). Set SKIP_CGROUP_CHECK=1 only for a verified cgroup-v2 Judge0 release."
  fi
fi

if [[ "${SKIP_CGROUP_CHECK:-0}" == "1" ]]; then
  pass "Skipping Judge0 cgroup v1 kernel flag check (SKIP_CGROUP_CHECK=1)."
elif [[ ! -r /proc/cmdline ]]; then
  fail "Cannot read /proc/cmdline to verify systemd.unified_cgroup_hierarchy=0 for Judge0."
elif grep -qw 'systemd.unified_cgroup_hierarchy=0' /proc/cmdline; then
  pass "Kernel boot flag systemd.unified_cgroup_hierarchy=0 is active for Judge0."
else
  fail "Judge0 v1.13.1-extra requires systemd.unified_cgroup_hierarchy=0 in GRUB_CMDLINE_LINUX (/etc/default/grub), followed by 'sudo update-grub && sudo reboot'. Set SKIP_CGROUP_CHECK=1 only for a verified cgroup-v2 Judge0 release."
fi

memory_bytes=$(awk '/^MemTotal:/ { printf "%.0f", $2 * 1024; exit }' /proc/meminfo)
if [[ ! "$memory_bytes" =~ ^[0-9]+$ ]] || ((memory_bytes < MIN_MEMORY_BYTES)); then
  fail "Host must have at least 4 GiB RAM (detected ${memory_bytes:-unknown} bytes)."
else
  pass "RAM meets the 4 GiB minimum."
fi

swap_bytes=$(swapon --noheadings --show=SIZE --bytes | awk '{ total += $1 } END { printf "%.0f", total }')
if [[ ! "$swap_bytes" =~ ^[0-9]+$ ]] || ((swap_bytes < MIN_SWAP_BYTES)); then
  fail "At least 4 GiB of swap must be active (detected ${swap_bytes:-unknown} bytes)."
else
  pass "At least 4 GiB of swap is active."
fi

root_free_bytes=$(df --output=avail -B1 / | awk 'NR == 2 { print $1 }')
if [[ ! "$root_free_bytes" =~ ^[0-9]+$ ]] || ((root_free_bytes < MIN_ROOT_FREE_BYTES)); then
  fail "Root filesystem must have at least 1 GiB free after swap allocation (detected ${root_free_bytes:-unknown} bytes)."
else
  pass "Root filesystem has at least 1 GiB free after swap allocation."
fi

if ! docker info >/dev/null 2>&1; then
  fail "Docker daemon is unavailable to this user. Start Docker and check group/permissions."
elif ! docker compose version >/dev/null 2>&1; then
  fail "Docker Compose v2 is unavailable. Install or enable the Compose plugin."
else
  pass "Docker daemon and Docker Compose v2 are available."
fi

listeners=$(ss -H -ltn | awk '$4 ~ /:80$/ || $4 ~ /:443$/ { print $4 }')
if [[ -n "$listeners" ]]; then
  fail "TCP ports 80/443 already have listeners; resolve the conflict before the initial Caddy deployment: ${listeners//$'\n'/, }."
else
  pass "TCP ports 80 and 443 have no current listeners."
fi

if ((errors > 0)); then
  printf 'Host preflight failed with %d issue(s). No services were started or changed.\n' "$errors" >&2
  exit 1
fi

printf 'Host preflight passed. This checks local prerequisites only; it does not verify DNS, provider firewall rules, external reachability, or production configuration.\n'
