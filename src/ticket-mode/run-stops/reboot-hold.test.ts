// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock and the boot id are injected; nothing is spawned
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { rebootHoldPath, rebootHoldStore } from "../../install/update/reboot-hold.ts";
import { poolFixture } from "../pool/pool-fixture.ts";

const NOW = 1_000_000;
const BOOT = "boot-1";

const phases = (made: ReturnType<typeof poolFixture>) => [made.entry("NBF-1").phase, made.store.get().publish?.phase, made.store.get().writers?.[0]?.phase];
const starts = (made: ReturnType<typeof poolFixture>) => made.herdr.calls.filter((arguments_) => arguments_.includes("agent") && arguments_.includes("start"));

/** A board with a queued ticket run, publish run and new-ticket run, and a hold written in `boot` that ends at `until`. */
function held({ until = NOW + 60_000, boot = BOOT } = {}) {
  const made = poolFixture({ keys: ["NBF-1"], now: () => NOW });
  queueBoardRuns(made);
  rebootHoldStore({ stateDir: () => made.settings.stateDir, bootId: () => boot }).write(NOW - 1000, until);
  return made;
}

/**
 * Queue a publish run and a new-ticket run beside the ticket runs.
 * @param made the board fixture
 */
function queueBoardRuns(made: ReturnType<typeof poolFixture>): void {
  made.store.set({ ...made.store.get(), publish: { id: "p1", keys: [], prs: [], phase: "queued", queuedAt: 1 },
    writers: [{ id: "w1", request: "x", mode: "create", placement: "auto", phase: "queued", queuedAt: 1 }] } as never);
}

test("while the hold stands a pass starts no ticket, publish or writer run, says why, and counts as completed", async () => {
  const made = held();
  await made.pool.tick();
  assert.deepEqual(phases(made), ["queued", "queued", "queued"]);
  assert.equal(starts(made).length, 0);
  const figures = made.pool.figures();
  assert.equal(figures.runs.holding, "the host is draining for a kernel reboot, so no run starts");
  assert.equal(figures.fill.sinceLastCompletedMs, 0, "so the watchdog sees no stall");
});

for (const [what, over] of [["that has run out", { until: NOW }], ["of another boot", { boot: "boot-0" }]] as const) {
  test(`with a hold ${what} the same queue starts`, async () => {
    const made = held(over);
    await made.pool.tick();
    assert.deepEqual(phases(made).filter((phase) => phase === "queued"), [], "so each of the three was held by the hold and by nothing else");
    assert.ok(starts(made).length > 0);
  });
}

test("a hold that cannot be parsed does not hold the board", async () => {
  const made = held();
  writeFileSync(rebootHoldPath(made.settings.stateDir), "{torn");
  await made.pool.tick();
  assert.notEqual(made.entry("NBF-1").phase, "queued");
});

test("a hold written while the preflight is asked for a due deciding round stops the publish and new-ticket runs that follow it", async () => {
  const made = poolFixture({ keys: ["NBF-1"], now: () => NOW, tickets: { preflight: [{ name: "ready", run: "true" }] } });
  queueBoardRuns(made);
  const decider = { review: [], standoff: { stage: "planner" }, blockers: [], blockersReadAt: NOW, paths: [], queuedAt: 0 };
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, ...decider })) } as never);
  const hold = rebootHoldStore({ stateDir: () => made.settings.stateDir, bootId: () => BOOT });
  const pool = made.restart({ preflight: async () => { hold.write(NOW, NOW + 60_000); return { status: 0, timedOut: false, output: "" }; } });
  await pool.tick();
  assert.deepEqual(phases(made), ["queued", "queued", "queued"]);
  assert.equal(starts(made).length, 0);
});

test("a hold written while the first of two chained stacked rounds opens keeps the second queued", async () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], now: () => NOW });
  const round = { review: [{ repo: "a/b", url: "https://github.com/a/b/pull/1" }], stackBase: { key: "NBF-0", repo: "not-cloned", branch: "nbf-0", sha: "a".repeat(40) } };
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, ...round })) } as never);
  const hold = rebootHoldStore({ stateDir: () => made.settings.stateDir, bootId: () => BOOT });
  const pool = made.restart({ herdr: (arguments_: string[]) => { if (arguments_.includes("start")) hold.write(NOW, NOW + 60_000); return made.herdr.run(arguments_); } });
  await pool.tick();
  assert.equal(starts(made).length, 1);
  assert.equal(made.entry("NBF-2").phase, "queued");
});

test("a hold written while a batch's tickets are read keeps the batched planning run queued", async () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], planFirst: ["NBF-1", "NBF-2"], now: () => NOW,
    tickets: { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "plan {keys} into {dir}", state: "Planned" } } });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, batch: "b1" })) } as never);
  const hold = rebootHoldStore({ stateDir: () => made.settings.stateDir, bootId: () => BOOT });
  const source = made.deps({}).source;
  const pool = made.restart({ source: { ...source, read: async (key: string) => { hold.write(NOW, NOW + 60_000); return source.read(key); } } });
  await pool.tick();
  assert.equal(starts(made).length, 0);
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => made.entry(key).phase), ["queued", "queued"]);
});
