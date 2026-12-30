/** HEY-605: the `ticket:watchdog` command hands the report this machine's own reads, so a host short of memory is marked as pressed */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { MEMINFO_ENV } from "../host/spawn-memory-floor.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { pressureMarkerPath } from "./host-memory/report.ts";
import { watchdogPath } from "./instance-health/watchdog-record.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { main } from "./watchdog.ts";

/** A port nothing listens on: the probe is refused at once, and one refusal on a fresh record restarts nothing. */
const CLOSED_PORT = 1;

test("HEY-605: the command looks at this machine and marks it as pressed when it is short of memory", { skip: !existsSync("/proc/pressure/memory") }, async () => {
  const stateDirectory = temporaryDirectory("watchdog-command-");
  const meminfo = join(stateDirectory, "meminfo");
  writeFileSync(meminfo, "MemTotal: 32000000 kB\nMemAvailable: 100000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n");
  const before = process.env[MEMINFO_ENV];
  process.env[MEMINFO_ENV] = meminfo;
  try {
    assert.equal(await main([], { readSettings: () => ({ stateDir: stateDirectory, port: CLOSED_PORT }) as TicketSettings }), 0);
  } finally {
    if (before === undefined) delete process.env[MEMINFO_ENV];
    else process.env[MEMINFO_ENV] = before;
  }
  assert.ok(existsSync(pressureMarkerPath(watchdogPath(stateDirectory))));
});
