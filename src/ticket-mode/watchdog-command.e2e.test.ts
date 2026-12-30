/** HEY-605: the `ticket:watchdog` command hands the report this machine's own reads, so a host short of memory is marked as pressed */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { MEMINFO_ENV } from "../host/spawn-memory-floor.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { pressureMarkerPath } from "./host-memory/report.ts";
import { watchdogPath } from "./instance-health/watchdog-record.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { main } from "./watchdog.ts";

/** A port nothing listens on: the probe is refused at once, and one refusal on a fresh record restarts nothing. */
const CLOSED_PORT = 1;

test("HEY-605: the command looks at this machine and marks it as pressed when it is short of memory", { skip: !existsSync("/proc/pressure/memory") }, async (context) => {
  const stateDirectory = temporaryDirectory("watchdog-command-");
  readMemoryFrom(join(stateDirectory, "meminfo"), context);
  const exit = await main([], { readSettings: () => ({ stateDir: stateDirectory, port: CLOSED_PORT }) as TicketSettings });
  const marker = pressureMarkerPath(watchdogPath(stateDirectory));
  assert.deepEqual([exit, existsSync(marker)], [0, true]);
});

/** Have this process read its memory figures from `path`, which says 0.1 GB of 30 is free, until the test of `context` ends. */
function readMemoryFrom(path: string, context: TestContext): void {
  writeFileSync(path, "MemTotal: 32000000 kB\nMemAvailable: 100000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n");
  const before = process.env[MEMINFO_ENV];
  process.env[MEMINFO_ENV] = path;
  context.after(() => {
    if (before === undefined) Reflect.deleteProperty(process.env, MEMINFO_ENV);
    else process.env[MEMINFO_ENV] = before;
  });
}
