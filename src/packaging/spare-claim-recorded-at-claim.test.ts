// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH; nothing imported reaches the real one
/**
 * #4387: A SPARE'S CLAIM IS RECORDED WHEN IT IS MADE (#2407). `worker-4069` claimed #4069, released it ninety seconds later and
 * claimed #4274 two minutes after that, and `oneRowReason` did not refuse the second claim: `instanceNow` reads the registry and the
 * open `session:<name>` labels, the registry was written only by a tick, and a row released before the tick left neither.
 *
 * Driven as THE COMMAND (`runCommand`, past `main`'s guards), in this process: an injected `instance` is exactly what a deleted `recordHeldRow` goes around.
 * The code host is the fake one, stateful, so a claim LANDS here (the label it writes is the label the next read sees) and a release is the label going away,
 * which is all `instanceNow` can see of one. The same command as a child process is in `row-claim-command.e2e.test.ts`.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync, chmodSync, readFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { openClaimHome, runRowClaim } from "../row-claim/command-in-process.test.support.ts";
import { recordHeldRow } from "../row-claim/claim-instance-state.ts";
import { REPO } from "../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import type { FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";

const FIRST = 4069;
const SECOND = 4274;
const REFUSAL = /NOT CLAIMED: one instance, one row: worker-9 holds or has held #4069/;

afterEach(() => forgetActivation());

type Fixture = { world: FakeRowsWorld; registry: string; close: () => void };

/** One home for the whole life of an instance: the registry and the labels outlive each command, as they do on the host. */
function makeFixture(): Fixture {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  for (const row of [FIRST, FIRST + 1, SECOND]) world.rows.set(row, fakeRow(world, row, { title: "A row", labels: ["ready"] }));
  failTheTemplateReads(world);
  substituteCodeHost(host);
  const home = openClaimHome();
  mkdirSync(dirname(home.registry), { recursive: true });
  return { world, registry: home.registry, close: home.close };
}

/**
 * No body and no `blockedBy`, as this fixture's `gh` always answered: those checks fail OPEN, so the one rule under test is reached.
 * @param world the fake rows
 */
function failTheTemplateReads(world: FakeRowsWorld): void {
  for (const read of ["bodyAndLabelsOf", "blockedByOf"]) world.failures.set(read, new Error("simulated: this fixture answers no body and no blockedBy"));
}

const teardown = (fixture: Fixture) => fixture.close();

function assertIncidentRefused(fixture: Fixture) {
  writeFileSync(fixture.registry, `${JSON.stringify({ "worker-9": { spawnedAt: 1, rows: [] } })}\n`);
  const first = claim({ fixture, session: "worker-9", row: FIRST });
  assert.doesNotMatch(first.stdout, /NOT CLAIMED/, `the first claim lands; stdout ${first.stdout} stderr ${first.stderr}`);
  release(fixture, "worker-9", FIRST);
  const second = claim({ fixture, session: "worker-9", row: SECOND });
  assert.match(second.stdout, REFUSAL, `stdout ${second.stdout} stderr ${second.stderr}`);
  assert.equal(second.status, 1);
  assert.deepEqual(registered(fixture)["worker-9"].rows, [FIRST], "the refused claim wrote nothing to the registry");
}

function assertResumedClaimRecordedOnce(fixture: Fixture) {
  writeFileSync(fixture.registry, `${JSON.stringify({ "worker-9": { spawnedAt: 1, rows: [] } })}\n`);
  const first = claim({ fixture, session: "worker-9", row: FIRST });
  assert.doesNotMatch(first.stdout, /NOT CLAIMED/, `no earlier row: nothing to refuse; stdout ${first.stdout} stderr ${first.stderr}`);
  assert.deepEqual(registered(fixture)["worker-9"], { spawnedAt: 1, rows: [FIRST] }, "the claim is on the registry from the first second, spawnedAt untouched");
  const again = claim({ fixture, session: "worker-9", row: FIRST });
  assert.doesNotMatch(again.stdout, /NOT CLAIMED: one instance/, `resuming its own row is not a second one; stdout ${again.stdout}`);
  assert.deepEqual(registered(fixture)["worker-9"].rows, [FIRST], "a row is recorded once");
}

function assertUnregisteredSpareAndStandingEngineer(fixture: Fixture) {
  claim({ fixture, session: "worker-9", row: FIRST });
  assert.deepEqual(registered(fixture)["worker-9"].rows, [FIRST], "a registry with no line for the instance gets one");
  const standing = claim({ fixture, session: "worker-tooling", row: SECOND });
  assert.doesNotMatch(standing.stdout, /NOT CLAIMED/, `stdout ${standing.stdout} stderr ${standing.stderr}`);
  release(fixture, "worker-tooling", SECOND);
  const next = claim({ fixture, session: "worker-tooling", row: FIRST + 1 });
  assert.doesNotMatch(next.stdout, /NOT CLAIMED: one instance/, "the standing three claim by hand: the roster's spare mark decides");
  assert.equal(registered(fixture)["worker-tooling"], undefined, "a standing engineer is not a registry line");
}

function assertUnreadableRegistryNamed(fixture: Fixture) {
  writeFileSync(fixture.registry, "not json\n");
  const unreadable = claim({ fixture, session: "worker-9", row: FIRST });
  assert.doesNotMatch(unreadable.stdout, /NOT CLAIMED/, `stdout ${unreadable.stdout} stderr ${unreadable.stderr}`);
  assert.match(unreadable.stderr, new RegExp(`could not record #${FIRST} as a row worker-9 holds`), "an unreadable registry is named");
  assert.equal(readFileSync(fixture.registry, "utf8"), "not json\n", "and left as it was found");
}

function assertUnwritableRegistryNamed(fixture: Fixture) {
  rmSync(fixture.registry);
  release(fixture, "worker-9", FIRST);
  chmodSync(dirname(fixture.registry), 0o555);
  const unwritable = claim({ fixture, session: "worker-9", row: SECOND });
  chmodSync(dirname(fixture.registry), 0o755);
  assert.doesNotMatch(unwritable.stdout, /NOT CLAIMED/, `stdout ${unwritable.stdout} stderr ${unwritable.stderr}`);
  assert.match(unwritable.stderr, new RegExp(`could not record #${SECOND} as a row worker-9 holds`), "an unwritable one is named");
  assert.equal(existsSync(fixture.registry), false, "nothing was half-written");
}

function assertDispatchIsNotAClaim(fixture: Fixture) {
  writeFileSync(fixture.registry, `${JSON.stringify({ "worker-9": { spawnedAt: 1, rows: [] } })}\n`);
  const dispatched = claim({ fixture, session: "worker-9", row: FIRST, command: "dispatch" });
  assert.match(dispatched.stdout, /DISPATCHED/, `the dispatch lands; stdout ${dispatched.stdout} stderr ${dispatched.stderr}`);
  assert.deepEqual(registered(fixture)["worker-9"].rows, [], "an offer the worker has not taken is not a row it holds");
  release(fixture, "worker-9", FIRST);
  const later = claim({ fixture, session: "worker-9", row: SECOND });
  assert.doesNotMatch(later.stdout, /NOT CLAIMED/, `stdout ${later.stdout} stderr ${later.stderr}`);
  assert.deepEqual(registered(fixture)["worker-9"].rows, [SECOND]);
}

function claim({ session, row, command = "claim" }: { fixture: Fixture; session: string; row: number; command?: string }) {
  return runRowClaim([command, String(row), `--session=${session}`]);
}

/**
 * The label going away is the whole of a release as far as `instanceNow` can see; the registry is not touched by one.
 * Without the label going away, the labels alone refuse the second row, and the registry is what this case is about.
 * @param fixture the fake world a claim runs in
 * @param session the session that held the row
 * @param row the row the session releases
 */
function release(fixture: Fixture, session: string, row: number) {
  const held = fixture.world.rows.get(row)!;
  assert.ok(held.labels.includes(`session:${session}`), `${session} held #${row} before the release, so the release is of a real claim`);
  held.labels = ["ready"];
}

const registered = (fixture: Fixture) => JSON.parse(readFileSync(fixture.registry, "utf8")) as Record<string, { rows: number[] }>;

test("#4387 THE INCIDENT: a spare claims A, releases A and claims B before any tick -- B is refused, naming A", () => {
  const fixture = makeFixture();
  try {
    assertIncidentRefused(fixture);
  } finally {
    teardown(fixture);
  }
});

test("#4387 POSITIVE CONTROLS: a spare with no earlier row claims, and one RESUMING its row claims again without recording it twice", () => {
  const fixture = makeFixture();
  try {
    assertResumedClaimRecordedOnce(fixture);
  } finally {
    teardown(fixture);
  }
});

test("#4387 POSITIVE CONTROL: a spare no tick has registered yet is recorded too, and a standing engineer is never recorded or refused", () => {
  const fixture = makeFixture();
  try {
    assertUnregisteredSpareAndStandingEngineer(fixture);
  } finally {
    teardown(fixture);
  }
});

test("#4387: a registry that cannot be read or written does not stop the claim, and stderr says so", () => {
  const fixture = makeFixture();
  try {
    assertUnreadableRegistryNamed(fixture);
    assertUnwritableRegistryNamed(fixture);
  } finally {
    chmodSync(dirname(fixture.registry), 0o755);
    teardown(fixture);
  }
});

test("#4387: a DISPATCH is not a claim -- dispatch, decline, then a later claim by the same spare is not refused", () => {
  const fixture = makeFixture();
  try {
    assertDispatchIsNotAClaim(fixture);
  } finally {
    teardown(fixture);
  }
});

test("a row recorded for a spare is added to the rows already on its line: none is dropped", () => {
  const fixture = makeFixture();
  try {
    assertRowAddedToLine(fixture);
  } finally {
    teardown(fixture);
  }
});

function assertRowAddedToLine(fixture: Fixture) {
  writeFileSync(fixture.registry, `${JSON.stringify({ "worker-9": { spawnedAt: 1, rows: [FIRST] } })}\n`);
  recordHeldRow("worker-9", SECOND);
  assert.deepEqual(registered(fixture)["worker-9"], { spawnedAt: 1, rows: [FIRST, SECOND] });
}
