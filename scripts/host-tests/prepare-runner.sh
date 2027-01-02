#!/usr/bin/env bash
# Makes a throwaway GitHub runner able to run one group of host tests (HEY-474): `prepare-runner.sh <group>`.
set -euo pipefail

if [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  echo "prepare-runner: refused outside GitHub Actions, since it makes units with the live board's names" >&2
  exit 1
fi
group="${1:?the group: services, memory, alerts, shipping or stores}"

missing() { echo "::error::prepare-runner: this runner lacks $1"; exit 1; }

sudo loginctl enable-linger "$(id -un)"
XDG_RUNTIME_DIR="/run/user/$(id -u)"
DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
export XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS
{ echo "XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR"; echo "DBUS_SESSION_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS"; } >> "$GITHUB_ENV"
for _ in $(seq 1 30); do busctl --user status > /dev/null 2>&1 && break; sleep 1; done
busctl --user status > /dev/null || missing "a user service manager on its bus"

systemctl --version | head -n 1
echo "cgroup controllers of the user manager: $(cat "/sys/fs/cgroup/user.slice/user-$(id -u).slice/user@$(id -u).service/cgroup.controllers")"
cat /proc/pressure/memory || missing "/proc/pressure/memory"
free -m
swapon --show
journalctl --user -n 1 --no-pager || missing "a journal the user can read"

if [ "$group" = "alerts" ] || [ "$group" = "stores" ]; then
  # Docker Hub limits what an address may pull without an account, and a runner shares its address: on 2 January 2027 that failed every test of `alerts` within
  # a second. Docker asks this mirror first and Docker Hub only for what the mirror lacks. The images are pinned by digest, so both give the same bytes.
  settings=/etc/docker/daemon.json
  [ -s "$settings" ] || echo '{}' | sudo tee "$settings" > /dev/null
  jq '."registry-mirrors" = ["https://mirror.gcr.io"]' "$settings" > "$RUNNER_TEMP/daemon.json"
  sudo install -m 644 "$RUNNER_TEMP/daemon.json" "$settings"
  sudo systemctl restart docker
  docker info --format '{{.RegistryConfig.Mirrors}}' | grep -F mirror.gcr.io || missing "the Docker mirror"
fi

if [ "$group" = "memory" ]; then
  # `ramp` asserts these are active and unchanged; `memory-replay` asks the board on 4747.
  for unit in atomaut-herdr atomaut-instance atomaut-ui; do systemd-run --user --quiet --unit="$unit" -- sleep infinity; done
  systemd-run --user --quiet --unit=stand-in-board -- "$(command -v node)" -e 'require("node:http").createServer((_, answer) => answer.end("stand-in board")).listen(4747, "127.0.0.1")'
  curl --silent --show-error --fail --retry 20 --retry-connrefused --retry-delay 1 http://127.0.0.1:4747/ > /dev/null || missing "a stand-in board on 127.0.0.1:4747"
  # Both files refuse to start on a host under pressure, and the install just before leaves the disk busy.
  sync
  node "$(dirname "$0")/wait-for-quiet.ts" /proc/pressure/io 60
fi

if [ "$group" = "shipping" ] || [ "$group" = "stores" ]; then
  # The version and sum `src/monitoring/install-program/vector-release.ts` pins.
  version=0.64.0
  sha256=1f686cb0a3765cf1603e6520805b8101760307a21d0fe5acc503777e8fda57a3
  archive="$RUNNER_TEMP/vector.tar.gz"
  curl --silent --show-error --fail --location --retry 3 --output "$archive" "https://github.com/vectordotdev/vector/releases/download/v$version/vector-$version-x86_64-unknown-linux-musl.tar.gz"
  echo "$sha256  $archive" | sha256sum --check
  tar -xzf "$archive" -C "$RUNNER_TEMP"
  echo "ATOMAUT_VECTOR_BIN=$RUNNER_TEMP/vector-x86_64-unknown-linux-musl/bin/vector" >> "$GITHUB_ENV"
  if [ ! -x /usr/sbin/sshd ] || ! command -v bwrap > /dev/null; then
    sudo apt-get update -q
    sudo apt-get install -q -y openssh-server bubblewrap
  fi
  # `tunnel` runs sshd as this user, which still wants the directory; `vector` hides /sys/class with bwrap, which Ubuntu 24.04 refuses an unprivileged user.
  sudo mkdir -p /run/sshd
  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
fi
