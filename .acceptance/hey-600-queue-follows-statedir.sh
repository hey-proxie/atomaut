# The `Acceptance:` block of HEY-600: the real queue program, in a temporary home whose host file declares a stateDir.
set -euo pipefail
home="$(mktemp -d)"
trap 'rm -rf "${home:?}"' EXIT
printf '{"clones":{"app":"/tmp/app"},"tickets":{},"stateDir":"%s/declared"}\n' "$home" > "$home/host.json"
for where in declared .local/state/atomaut; do
  mkdir -p -m 700 "$home/$where/messaging"
  printf '{"id":"q-%s","askedAt":"2026-12-30T00:00:00.000Z","approvedByMessage":"1","what":"w","why":"y","resultWanted":"r"}\n' "${where##*/}" > "$home/$where/messaging/chairman-session-queue.jsonl"
done
listed="$(HOME="$home" ATOMAUT_HOST="$home/host.json" node src/messaging/session-queue.ts list)"
echo "$listed"
grep -q '^q-declared' <<<"$listed"
test "$(grep -c '^q-atomaut' <<<"$listed")" = 0
