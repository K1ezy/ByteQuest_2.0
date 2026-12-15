[CmdletBinding()]
param(
    [ValidatePattern('^\d{1,3}(\.\d{1,3}){3}$')]
    [string]$GuestIp = '172.30.95.2',
    [ValidatePattern('^[a-z_][a-z0-9_-]*$')]
    [string]$SshUser = 'bytequest'
)

$ErrorActionPreference = 'Stop'
$ssh = (Get-Command ssh.exe -ErrorAction Stop).Source

# The operator authorizes setup once. Systemd starts Judge0 on subsequent boots.
$provision = @'
set -euo pipefail
cd "$HOME/judge0-v1.13.1-extra"
test -f docker-compose.yml
docker_bin=$(command -v docker)
project_dir=$(pwd -P)
sudo -v
sudo systemctl enable --now docker.service

# Keep the existing Compose project and named data volumes.
sudo install -d -m 755 /etc/bytequest-judge0
services=$(sudo "$docker_bin" compose -f docker-compose.yml config --services)
test -n "$services"
{
    printf 'services:\n'
    while IFS= read -r service; do
        [[ $service =~ ^[a-zA-Z0-9_.-]+$ ]]
        printf '  %s:\n    restart: unless-stopped\n' "$service"
    done <<< "$services"
    # Docker's automatic bridge overlapped Hyper-V's DHCP network on this host.
    cat <<'NETWORK'
networks:
  default:
    name: bytequest-judge0-private
    ipam:
      config:
        - subnet: 10.251.240.0/24
NETWORK
} | sudo tee /etc/bytequest-judge0/restart.yml >/dev/null

sudo tee /etc/systemd/system/bytequest-judge0.service >/dev/null <<EOF
[Unit]
Description=ByteQuest Judge0 grading sandbox
Requires=docker.service
After=docker.service
StartLimitIntervalSec=600
StartLimitBurst=6

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=$project_dir
ExecStart=$docker_bin compose -f docker-compose.yml -f /etc/bytequest-judge0/restart.yml up -d --no-build --pull never
TimeoutStartSec=120
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable bytequest-judge0.service
sudo systemctl stop bytequest-judge0.service
# Existing containers can retain the old network mode after Compose replaces
# the bridge. Recreate them once during migration and reuse their data volumes.
containers=$(sudo "$docker_bin" compose -f docker-compose.yml -f /etc/bytequest-judge0/restart.yml ps -a -q)
if [ -n "$containers" ] && sudo "$docker_bin" inspect --format '{{.HostConfig.NetworkMode}}' $containers | grep -Fxv 'bytequest-judge0-private'; then
    sudo "$docker_bin" compose -f docker-compose.yml -f /etc/bytequest-judge0/restart.yml up -d --force-recreate --no-build --pull never
fi
sudo systemctl reset-failed bytequest-judge0.service
sudo systemctl restart bytequest-judge0.service
sudo "$docker_bin" compose -f docker-compose.yml -f /etc/bytequest-judge0/restart.yml ps
'@

$encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($provision.Replace("`r`n", "`n")))
Write-Host 'Setting up Judge0 to start with Ubuntu. Enter your existing VM password in this window when prompted.'
& $ssh -tt -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "${SshUser}@${GuestIp}" "bash -c `"`$(printf %s '$encoded' | base64 -d)`""
if ($LASTEXITCODE -ne 0) {
    throw 'Judge0 setup failed. Check the VM output above and rerun this script.'
}
Write-Host 'Judge0 boot service installed. Run START-BYTEQUEST.bat to verify real grading.'
