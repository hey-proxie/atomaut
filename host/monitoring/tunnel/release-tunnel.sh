#!/bin/sh
# Installed on a shipping host by src/monitoring/install.ts, as the forced command of the monitoring tunnel's key. Its holder chooses between two fixed words and nothing else:
#   hold  the tunnel's own session: it records the sshd process that holds the forwarded ports, and lasts as long as it.
#   release  the tunnel's next login: it ends the sessions recorded before. One that went silent (a changed address) keeps the ports, and the next tunnel is refused them until it has ended.
# Any other command, or none, is refused and ends nothing: a person or a program that logs in with this key to look at the host must not take the tunnel down. No text of a command is ever run.
# A record, not the listening socket, says which process it is: after it has changed user, an sshd process does not let its own user see its sockets.
sessions="$(dirname "$0")/tunnel-sessions"

name_of() { cat "/proc/$1/comm" 2>/dev/null; }
# When the process started, so that a record never ends a later process that has its number.
started() { sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | cut -d' ' -f20; }
owner_of() { awk '/^Uid:/ { print $2 }' "/proc/$1/status" 2>/dev/null; }

# Whether the process of the record `$1` is still the one recorded, this user's and an sshd: nothing else is ever ended.
is_recorded_session() {
  case $(name_of "${1##*/}") in sshd*) ;; *) return 1 ;; esac
  [ "$(owner_of "${1##*/}")" = "$(id -u)" ] && [ "$(started "${1##*/}")" = "$(cat "$1")" ]
}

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

if [ "${SSH_ORIGINAL_COMMAND-}" != release ]; then
  echo "atomaut-monitoring: this key opens the monitoring tunnel and runs no command: use another key to log in here" >&2
  exit 1
fi

for record in "$sessions"/*; do
  [ -f "$record" ] || continue
  is_recorded_session "$record" && kill -9 "${record##*/}" 2>/dev/null
  rm -f "${record:?}"
done
echo atomaut-monitoring:hold
exit 0
