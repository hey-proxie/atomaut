import assert from "node:assert/strict";
import { test } from "node:test";

import { leftIn, NO_SANDBOX, processesWith, SETTINGS, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";
import type { StageHost } from "./stage.types.ts";

/** Calls `act` once a builder's process with `marker` is there. */
function once(marker: string, act: VoidFunction): void {
  const timer = setInterval(() => {
    if (processesWith(marker).length === 0) return;
    clearInterval(timer);
    act();
  }, 50);
}

for (const [name, stop, kind] of [["the ticket's removal", "removal", "cancelled"], ["the switch turned off", "switch", "ordinary"]] as const) {
  test(`HEY-641: ${name} stops the builders that run and leaves no process or folder`, { skip: NO_SANDBOX, timeout: 60_000 }, async () => {
    const world = stageWorld();
    const marker = `sleep 3${process.pid}${stop.length}`;
    const removal = new AbortController();
    let isOn = true;
    const host: StageHost = stageHost(world, { fake: marker, cancelled: removal.signal, settings: () => ({ ...SETTINGS, enabled: isOn }) });
    once(marker, () => (stop === "removal" ? removal.abort() : (isOn = false)));
    const result = await runStage(world.request, host);
    assert.equal(result.kind, kind);
    assert.deepEqual(processesWith(marker), []);
    assert.deepEqual(leftIn(world), []);
  });
}
