/** HEY-487: the board's 5 s look reaches the scan of the forced saves, and `/api/host` reads what the scan saw */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PressureFigures } from "../board-routes/host-route.types.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { ForcedSaves } from "../host-pressure/pressure-watch/forced-saves.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import { closedAfter, socketStateDirectory } from "../jobserver/desk.test.support.ts";
import { MemoryLimits } from "../memory-folder/limits.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { pressureReaderOf } from "./instance.ts";
import { afterLook, pressureGuardOf } from "./pressure-guard.ts";
import type { BoardRead, LookedOn, PressureGuardGiven } from "./pressure-guard.types.ts";

const nothing = async (): Promise<void> => {};

test("a look is handed to the scan, which the rest of the look does not wait for", async () => {
  const seen: unknown[] = [];
  const later: unknown[] = [];
  const parts = {
    load: { noteSetAside: () => {} }, relief: { onSample: nothing }, stalled: { onSample: () => {} },
    watch: { onSample: async () => void later.push("watch") },
    forcedSaves: { onSample: async (sample: unknown) => { seen.push(sample); await new Promise(() => {}); } },
  } as unknown as LookedOn;
  const sample = hostSample();
  await afterLook(parts, sample, null);
  assert.deepEqual([seen, later], [[sample], ["watch"]]);
});

test("HEY-610: a look is handed to what ends the cut-off sandboxes", async () => {
  const seen: unknown[] = [];
  const parts = {
    load: { noteSetAside: () => {} }, relief: { onSample: nothing }, stalled: { onSample: () => {} }, watch: { onSample: nothing }, forcedSaves: { onSample: nothing },
    cutOff: async (sample: unknown) => void seen.push(sample),
  } as unknown as LookedOn;
  const sample = hostSample();
  await afterLook(parts, sample, null);
  assert.deepEqual(seen, [sample]);
});

test("the pressure the board serves holds what the scan saw, and nothing of it on a calm disk", () => {
  const view = { sample: hostSample(), state: { state: "calm", why: "", quiet: 0 }, ledger: [], peaks: {}, runs: 0 };
  const saves = { waiting: 0, programs: [] };
  let read: typeof saves | undefined = saves;
  const pressure = pressureReaderOf(
    { jobserver: { hostView: () => view as never }, relief: { frozen: () => [] }, forcedSaves: { read: () => read } },
    { load: { view: () => ({ share: null }) } as never, board: () => ({ pool: {} }) as never },
  );
  assert.deepEqual((pressure() as PressureFigures).forcedSaves, saves);
  read = undefined;
  assert.equal("forcedSaves" in pressure(), false);
});

/** Notes each scanner a look is handed to, in place of its scan, until the test ends. */
function scannersLookedAt(): ForcedSaves[] {
  const scanners: ForcedSaves[] = [];
  const scan = ForcedSaves.prototype.onSample;
  ForcedSaves.prototype.onSample = async function note(this: ForcedSaves) {
    scanners.push(this);
  };
  closedAfter(async () => {
    ForcedSaves.prototype.onSample = scan;
  });
  return scanners;
}

test("a look of the guard's jobserver reaches the scan the guard hands out", async () => {
  process.env[RUNS_CGROUP_ENV] = temporaryDirectory("forced-saves-slice-");
  const scanners = scannersLookedAt();
  const load = { look: async () => [], noteSetAside: () => {} } as unknown as PressureGuardGiven["load"];
  const board = (() => ({ pool: {} })) as unknown as BoardRead;
  const guard = pressureGuardOf(socketStateDirectory(), board, { keys: () => ({ queue: emptyQueue(1), clones: [], plans: false }), fleetCommand: () => [], load });
  closedAfter(() => guard.jobserver.close());
  await guard.jobserver.tick();
  assert.deepEqual(scanners, [guard.forcedSaves]);
});

test("HEY-487: a look is handed to the memory folders' limits, and the guard makes them only for a host that has the folders", async () => {
  process.env[RUNS_CGROUP_ENV] = temporaryDirectory("memory-limits-slice-");
  scannersLookedAt();
  let looks = 0;
  const onSample = MemoryLimits.prototype.onSample;
  MemoryLimits.prototype.onSample = async () => void (looks += 1);
  closedAfter(async () => { MemoryLimits.prototype.onSample = onSample; });
  const load = { look: async () => [], noteSetAside: () => {} } as unknown as PressureGuardGiven["load"];
  const board = (() => ({ pool: {} })) as unknown as BoardRead;
  const given = { keys: () => ({ queue: emptyQueue(1), clones: [], plans: false }), fleetCommand: () => [], load };
  const lookedWith = async (memoryBase: string | undefined): Promise<number> => {
    const guard = pressureGuardOf(socketStateDirectory(), board, { ...given, memoryBase });
    closedAfter(() => guard.jobserver.close());
    await guard.jobserver.tick();
    return looks;
  };
  assert.equal(await lookedWith(undefined), 0);
  assert.equal(await lookedWith(temporaryDirectory("memory-base-")), 1);
});
