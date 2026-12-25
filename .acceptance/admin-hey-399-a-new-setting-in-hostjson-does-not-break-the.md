# HEY-399 step 1: a version ignores the host-file settings it does not know

`ticket:*` and `pr:*` commands and the board ignore a setting under `tickets` that their version does not know, and say it once on stderr. A known setting with a wrong value is still
refused, and `config` set stays strict. `doctor` has a row per unknown setting. `config` names the live runs whose version does not know the key it sets.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/settings/unknown-settings.test.ts src/ticket-mode/settings/settings-unknown.test.ts \
  src/install/doctor/rows/unknown-setting-rows.test.ts src/install/tool-copy/version-settings.test.ts src/ticket-mode/settings-view/run-knowledge.test.ts \
  src/ticket-mode/settings-view/settings-key-route.test.ts src/mcp/config-tools.test.ts
work="$(mktemp -d)"
printf '{"clones":{"demo":"%s"},"stateDir":"%s","tickets":{"providers":{"reviewer":{"provider":"atomic","newSetting":1}}}}' "$work" "$work/state" > "$work/host.json"
ATOMAUT_HOST="$work/host.json" ATOMAUT_TICKET_HOST="$work/host.json" node src/bin.ts ticket:checks DEMO-1 2> "$work/stderr"
status=$?
cat "$work/stderr"
grep -q 'tickets.providers.reviewer.newSetting` in the host file is not a setting' "$work/stderr" && test "$status" -eq 0
```
