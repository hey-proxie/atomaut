The board keeps its own count of `/tmp`'s entries over time (HEY-45). Each read it already makes, once a minute, adds a line to `tmp-entry-readings.jsonl` in the host's state directory: the time and the count, or a null count and why. Lines older than 8 days are dropped. The alert is unchanged.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/tmp-entry-readings.test.ts src/ticket-mode/host-alerts.test.ts
```

Mutation: drop the `state.tmpHistory.keep(...)` line in `readTmp` (`host-alerts.ts`), and the three HEY-45 tests of `host-alerts.test.ts` fail.

After release, over the 7 days that follow it, run this on the host. `<history>` is `tmp-entry-readings.jsonl` in the host file's `stateDir` (`~/.local/state/agent-org` when it names none), and `<first day>` is the first full UTC day after the release, as `YYYY-MM-DD`. It prints each day's counted reads, highest count and failed reads. Pass: the last line is `true` (every day has a count, and none reached 1,000).

```sh
node --input-type=module -e '
import { readFileSync } from "node:fs";
const { tmpHistoryByDay, stayedUnder } = await import(`${process.env.HOME}/.agent-org/tool/current/src/ticket-mode/tmp-entry-readings.ts`);
const days = tmpHistoryByDay(readFileSync(process.argv[1], "utf8").split("\n"), Date.parse(process.argv[2]), 7);
console.table(days);
console.log(stayedUnder(days, 1000));
' <history> <first day>
```

Consumer-declaration: none -- no host file key or contract changes. One more file is written in the state directory.
