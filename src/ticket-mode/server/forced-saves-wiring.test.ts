/** HEY-487: the board's 5 s look reaches the scan of the forced saves, and `/api/host` reads what the scan saw */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PressureFigures } from "../board-routes/host-route.types.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import { pressureReaderOf } from "./instance.ts";
import { afterLook } from "./pressure-guard.ts";
import type { LookedOn } from "./pressure-guard.types.ts";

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
