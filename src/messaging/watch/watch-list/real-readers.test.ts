import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { COMPLETION_FILE, writeCompletion } from "../../../lib/state-files/tick-completion.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { parsePlaceholders, readPlaceholders } from "../../placeholders.ts";
import { scratch,TRACKER } from "../watch-list.test.support.ts";
import type { PlaceholderReading } from "../watch-list.types.ts";
import { hostFiles } from "./host-files.ts";
import { createWatchReaders } from "./real-readers.ts";
import type { WatchReadersOptions } from "./real-readers.types.ts";

describe("(#3646) the listener's readers name the fleet-watch files and the gate record, so a Verify over them can be read", () => {
  const MINUTE = 60_000;
  const NOW = Date.parse("2026-10-05T09:00:00Z");
  const FACTS = "{{fleet.workers-up}} | {{fleet.workers-down}} | {{gate.last-tick.age}}";

  function fleetFiles() {
    const directory = temporaryDirectory("fleet-", scratch);
    const wroteAt = NOW - 10 * MINUTE;
    const statePath = join(directory, "fleet-watch-state.json");
    const capturesPath = join(directory, "fleet-captures-state.json");
    writeFileSync(statePath, JSON.stringify({ "worker-b  host-z.example:8765": NOW - 30 * MINUTE }));
    const stamp = (behind: number) => ({ captures: 0, seenAt: wroteAt - behind, lastRoseAt: null, rises: [] });
    writeFileSync(capturesPath, JSON.stringify({ since: 1, workers: { "worker-a": stamp(0), "worker-b": stamp(0), "worker-c": stamp(0), "worker-d": stamp(60 * MINUTE) } }));
    for (const path of [statePath, capturesPath]) utimesSync(path, wroteAt / 1000, wroteAt / 1000);
    return { statePath, capturesPath };
  }

  async function read(files: WatchReadersOptions["files"]): Promise<PlaceholderReading> {
    return readPlaceholders(parsePlaceholders(FACTS).placeholders, { readers: createWatchReaders(TRACKER, { now: () => NOW, files }), now: () => NOW });
  }

  function gateRecord(): string {
    const path = join(temporaryDirectory("gate-", scratch), COMPLETION_FILE);
    writeCompletion(path, { at: NOW - 4 * MINUTE, exit: 0 });
    return path;
  }

  test("(1) given the two fleet files it reads who is up and who is down, with the poll's age; (4) a worker the fixture names down reads as down", async () => {
    const { values, failures } = await read({ fleet: fleetFiles() });
    assert.equal(values.get("{{fleet.workers-up}}"), "worker-a, worker-c (fleet-watch poll 10m ago)");
    assert.equal(values.get("{{fleet.workers-down}}"), "worker-b, worker-d (fleet-watch poll 10m ago)");
    assert.deepEqual(failures.map(({ placeholder }) => placeholder), ["{{gate.last-tick.age}}"], "no gate record was named, so only the gate refuses");
  });

  test("(2) given a gate record it reads how long ago the gate last completed a tick", async () => {
    const { values, failures } = await read({ gateRecordPath: gateRecord() });
    assert.equal(values.get("{{gate.last-tick.age}}"), "4m");
    assert.deepEqual(failures.map(({ placeholder }) => placeholder), ["{{fleet.workers-up}}", "{{fleet.workers-down}}"]);
  });

  test("(3) POSITIVE CONTROL: with neither path the same call fails closed and says so, so (1) and (2) are the paths' doing", async () => {
    const { values, failures } = await read(undefined);
    assert.equal(values.size, 0);
    assert.deepEqual(failures.map(({ placeholder }) => placeholder), ["{{fleet.workers-up}}", "{{fleet.workers-down}}", "{{gate.last-tick.age}}"]);
    assert.match(failures[0].reason, /named no fleet-watch state files/);
    assert.match(failures[2].reason, /named no work-tick completion record/);
  });

  test("a fleet whose watcher stopped is refused and not read as 'everything is down' or 'nothing is'", async () => {
    const readers = createWatchReaders(TRACKER, { now: () => NOW + 3 * 60 * MINUTE, files: { fleet: fleetFiles() } });
    await assert.rejects(() => readers.fleet(), /that is not a reading of the fleet/);
  });

  test("hostFiles names fleet-watch's two files under the project's runs/ and the completion record beside the wake ledger", async () => {
    const files = await hostFiles({ root: "/checkout", err: (line) => assert.fail(line) });
    assert.deepEqual(files.fleet, { statePath: "/checkout/runs/fleet-watch-state.json", capturesPath: "/checkout/runs/fleet-captures-state.json" });
    assert.match(String(files.gateRecordPath), new RegExp(`/${COMPLETION_FILE}$`));
  });
});
