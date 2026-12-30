On a host that declares a `stateDir`, the messaging ledger, the chairman queue, the messaging plugin's files and the voiceprint are kept in it, an update moves what an earlier release left in the default folder, and the guard of a test run also refuses the declared folder. A host that declares none sees no change.

The block runs the real queue program (`chairman:queue list`) in a temporary home whose host file declares a `stateDir`: the ask laid in the declared folder is listed, and the one laid only in the default folder is not.

Acceptance:
```bash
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
```
