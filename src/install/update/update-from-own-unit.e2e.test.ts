// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- each host is a temporary home of real files, and the service manager is a stand-in script in it; no token, key or GitHub call is made
/** HEY-280: an update started from its own unit renames that unit and lives, and one that was killed on the way is finished by the next. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { oldNamedHost, type OldHost } from "./update-cut-short-fixture.ts";
import { assertFinished, leftOn, migrateHere, ON_SYSTEMD, RENAMED } from "./update-cut-short-in-process.test.support.ts";
import type { Finishing } from "./update-from-own-unit.e2e.test.types.ts";

test("HEY-280: an update that runs in agent-org-auto-update.service renames that unit and is not ended by it", ON_SYSTEMD, async () => {
  const host = oldNamedHost();
  const ran = await host.migrate();
  assertFinished(ran);
  assert.equal(ran.stderr, "");
  assert.deepEqual(host.unitFiles(), RENAMED);
  assert.ok(["atomaut-auto-update.timer", "atomaut-watchdog.timer"].every((timer) => host.activeUnits().includes(timer)), host.activeUnits().join(" "));
  assert.equal(host.calls().includes("--user stop agent-org-auto-update.service"), false);
  assert.ok(host.calls().indexOf("--user stop agent-org-auto-update.timer") > host.calls().indexOf("--user restart atomaut-auto-update.timer"), "the old timer stops once the new one runs");
});

test("HEY-280: a run killed after any call to the service manager is finished by the next, always in the same state", { ...ON_SYSTEMD, timeout: 120_000 }, async () => {
  const whole = oldNamedHost();
  assertFinished(await whole.migrate());
  const wanted = leftOn(whole);
  const cuts = whole.calls().map((_call, index) => index + 1);
  assert.ok(cuts.length > 20, `${cuts.length} calls`);
  const here = oldNamedHost();
  assertFinished(await migrateHere(here));
  assert.deepEqual([here.calls(), leftOn(here)], [whole.calls(), wanted], "the stand-in in this process, which finishes the cut runs, is the stand-in script");
  const cutShort = await cutInFourLanes(cuts);
  for (const [calls, host] of cutShort) await assertFinishedAlike({ calls, host, wanted, after: whole.calls()[calls - 1] });
});

/**
 * Each of `cuts` run as a real process on a host of its own and killed after that call, four at a time. The finishing runs come after, one by one, since a run in this process changes its environment.
 * @param cuts the calls to kill after
 */
async function cutInFourLanes(cuts: number[]): Promise<Map<number, OldHost>> {
  const cutShort = new Map<number, OldHost>();
  const lanes = [0, 1, 2, 3].map(async (lane) => {
    const mine = cuts.filter((cut) => cut % 4 === lane);
    for (const calls of mine) cutShort.set(calls, await cutAt(calls));
  });
  await Promise.all(lanes);
  return new Map([...cutShort].toSorted(([a], [b]) => a - b));
}

async function cutAt(calls: number): Promise<OldHost> {
  const host = oldNamedHost();
  host.cutAfter(calls);
  const cut = await host.migrate();
  assert.equal(cut.signal, "SIGKILL", `call ${calls} cuts it`);
  host.cutAfter(null);
  return host;
}

/**
 * The run after the cut leaves what a whole run leaves. The first cut's is a real process, the others run here.
 * @param finishing the cut run and what it must end up as
 * @param finishing.calls the call it was cut after
 * @param finishing.host the host it was cut on
 * @param finishing.wanted what a whole run leaves
 * @param finishing.after that call, in words
 */
async function assertFinishedAlike({ calls, host, wanted, after }: Finishing): Promise<void> {
  assertFinished(calls === 1 ? await host.migrate() : await migrateHere(host));
  assert.deepEqual(leftOn(host), wanted, `cut after call ${calls}: ${after}`);
}
