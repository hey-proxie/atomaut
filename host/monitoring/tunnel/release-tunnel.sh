#!/bin/sh
# Installed on a shipping host by src/monitoring/install.ts, as the forced command of the monitoring tunnel's key. Its holder chooses between two fixed actions and nothing else:
#   hold  the tunnel's own session: it records the sshd process that holds the forwarded ports, and lasts as long as it.
#   any other command: it ends the sessions recorded before. One that went silent (a changed address) keeps the ports, and the next tunnel is refused them.
# A record, not the listening socket, says which process it is: after it has changed user, an sshd process does not let its own user see its sockets.
sessions="$(dirname "$0")/tunnel-sessions"

name_of() { cat "/proc/$1/comm" 2>/dev/null; }
# When the process started, so that a record never ends a later process that has its number.
started() { sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | cut -d' ' -f20; }

sshd_above() {
  pid=$$
  while [ "${pid:-0}" -gt 1 ]; do
    pid=$(awk '/^PPid:/ { print $2 }' "/proc/$pid/status")
    case $(name_of "$pid") in sshd*) echo "$pid"; return ;; esac
  done
}

if [ "${SSH_ORIGINAL_COMMAND-}" = hold ]; then
  sshd=$(sshd_above)
  [ -n "$sshd" ] || exit 1
  mkdir -p "$sessions"
  started "$sshd" > "$sessions/$sshd"
  while [ -e "/proc/$sshd" ]; do sleep 5; done
  rm -f "${sessions:?}/${sshd:?}"
  exit 0
fi

for record in "$sessions"/*; do
  [ -f "$record" ] || continue
  pid=${record##*/}
  case $(name_of "$pid") in
    sshd*) [ "$(started "$pid")" = "$(cat "$record")" ] && kill -9 "$pid" 2>/dev/null ;;
  esac
  rm -f "${record:?}"
done
echo atomaut-monitoring:hold
exit 0
