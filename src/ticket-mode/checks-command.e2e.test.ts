// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the files are in a temporary directory; the one real process is `node` running `bin.ts ticket:checks`, which reads them
/** HEY-42: a run without the board key reads how a ticket's After-merge checks stand, `atomaut ticket:checks <KEY>`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { loopMinutesPath } from "./instance-health/loop-minutes.ts";
import { pageDrawsPath } from "./page-reports/page-draws-file.ts";
import { toolVerdict } from "./hook.ts";
import type { CheckRecord } from "./after-merge/checks.ts";
import type { LoopReadings } from "./after-merge/loop-hour.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));
const EVIDENCE = "13:40Z to 14:40Z; loop passed: highest 1-hour event-loop p99 62 ms at 14:04Z";

const closed: CheckRecord = { id: "A11-282#1", key: "A11-282", url: null, line: "a line", owner: null, runner: "board", listedAt: 1, state: "passed", result: EVIDENCE, closedBy: "board", closedAt: 2 };

const lines = (values: readonly unknown[]): string => values.map((value) => `${JSON.stringify(value)}\n`).join("");

/** A host whose state directory holds `records` and `readings`, and no board key. */
function instance(records: readonly CheckRecord[] = [], readings: LoopReadings = { minutes: [], draws: [] }): Readonly<{ host: string; state: string }> {
  const dir = tmpDir("ticket-checks-");
  const state = join(dir, "state");
  mkdirSync(join(state, "tickets"), { recursive: true });
  writeFileSync(join(state, "tickets", "after-merge-checks.json"), JSON.stringify({ checks: Object.fromEntries(records.map((check) => [check.id, check])) }));
  writeFileSync(loopMinutesPath(state), lines(readings.minutes));
  writeFileSync(pageDrawsPath(state), lines(readings.draws));
  const host = join(dir, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { atomaut: dir }, stateDir: state }));
  return { host, state };
}

test("`atomaut ticket:checks` runs, and a worker's and a verifier run's hook let it through", () => {
  const { host } = instance([closed]);
  const ran = spawnSync(process.execPath, [BIN, "ticket:checks", "A11-282"], { encoding: "utf8", env: { ...process.env, ATOMAUT_TICKET_HOST: host } });
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [0, `A11-282#1: passed, run by board\nclosed by board: ${EVIDENCE}\n`, ""]);
  for (const options of [{}, { writer: true }]) assert.equal(toolVerdict("Bash", { command: "atomaut ticket:checks A11-282 --json" }, options).code, 0);
});
