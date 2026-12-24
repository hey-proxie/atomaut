// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, the tracker, the code host and the clock are injected; the one real process is a stub `fleet` script that prints `lease list --json`
/** module: HEY-248 -- a run that waits on a fleet lease, or a free fleet, is read once a minute, prompted once when the lease ends, and never queued behind a ticket */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { poolFixture } from "./pool-fixture.ts";
import { herdrName } from "./pool.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { workingNote } from "../board-view/pull-status-and-notes.ts";
import { clockOf } from "../board-view/update-banner.ts";
import { deadlineOf } from "../board-view/wait-deadline.ts";
import { fleetLeasesVia } from "../wait-on/wait-read.ts";

const NAME = herdrName("NBF-1");
const PANE = "w1:p1";
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 21, 16, 0, 0);
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const lease = (over: Record<string, unknown> = {}) => ({ id: "l-1", holder: "fleet-jobs:fj-9", kind: "capture", boxes: ["a11y-worker-1", "a11y-worker-2"], label: "A11-794", takenAt: "2026-12-21T15:00:00Z", ...over });
const listing = (...leases: object[]): string => JSON.stringify({ at: "2026-12-21T16:00:00Z", leases, queue: [] });

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

test("HEY-248: a lease wait ends when the lease does: one prompt after the second listing, before until, and the run is never queued behind a ticket", async () => {
  let held = true;
  const until = new Date(T0 + 60 * MIN).toISOString();
  const run = await waitingRun([{ fleetLease: "A11-794" }], () => (held ? listing(lease()) : listing()), until);
  await run.passes(3);
  assert.deepEqual(run.prompts(), [], "the lease is held: nothing is sent");
  assert.equal(run.note()?.text, `Waiting on the fleet lease of A11-794 (2 boxes held by A11-794)${run.due()}`);
  assert.equal(run.entry("NBF-1").stoppedForBlocker, undefined);
  assert.notEqual(run.entry("NBF-1").phase, "queued", "a lease wait is not a ticket blocker");
  held = false;
  await run.passes(6);
  assert.equal(run.prompts().length, 1, "exactly one prompt, however many ticks follow");
  assert.match(run.prompts()[0], /^What you waited on has finished: no fleet lease is held by A11-794\. Act on it/);
  assert.equal(run.entry("NBF-1").working?.woke?.why, "finished");
  assert.equal(run.entry("NBF-1").stoppedForBlocker, undefined);
});

test("HEY-248: a lease is matched by its exact holder or its exact label, and another ticket's lease does not hold the wait", async () => {
  const byHolder = await waitingRun([{ fleetLease: "fleet-jobs:fj-9" }], () => listing(lease()));
  await byHolder.passes(3);
  assert.deepEqual(byHolder.prompts(), []);
  const other = await waitingRun([{ fleetLease: "A11-794" }], () => listing(lease({ label: "A11-795", holder: "fleet-jobs:fj-10" }), lease({ label: "A11-7940" })));
  await other.passes(3);
  assert.equal(other.prompts().length, 1, "no lease has that holder or label: the wait is over");
});

test("HEY-248: the fleet being free stays pending under a capture or maintain lease and ends when only read leases are left", async () => {
  let leases = [lease(), lease({ id: "l-2", kind: "read", label: "A11-800", holder: "fleet-jobs:fj-11" })];
  const run = await waitingRun([{ fleet: "free" }], () => listing(...leases));
  await run.passes(3);
  assert.deepEqual(run.prompts(), []);
  assert.equal(run.note()?.text, `Waiting on the fleet to be free (2 boxes held by A11-794)${run.due()}`);
  leases = [lease({ kind: "maintain", boxes: 1 }), leases[1]];
  await run.passes(3);
  assert.deepEqual(run.prompts(), [], "a maintain lease holds the fleet too");
  leases = [lease({ kind: "rebuild" })];
  await run.passes(3);
  assert.deepEqual(run.prompts(), [], "a lease of a kind the board does not know counts as held");
  leases = [lease({ kind: "read" })];
  await run.passes(3);
  assert.equal(run.prompts().length, 1);
  assert.match(run.prompts()[0], /^What you waited on has finished: the fleet is free: no capture or maintain lease is held\./);
});

/**
 * Asserts that a client that cannot answer leaves the wait pending to its deadline, with the card saying why and the one prompt at the deadline naming the lease.
 * @param reply what the client prints, or throws
 * @param why what the card says
 */
async function assertStaysPending(reply: () => string, why: RegExp): Promise<void> {
  const { before, after } = await unreadableRun(reply);
  assert.deepEqual(before.prompts, [], "an unreadable listing is never 'ended'");
  assert.match(before.text, why);
  assert.equal(after.length, 1);
  assert.match(after[0], /^Your wait passed its deadline .* with these still pending: the fleet lease of A11-794: the board could not read it/);
}

/**
 * A wait on A11-794's lease that the client cannot answer, run to ten minutes: what was sent and what the card said before the deadline, and what was sent after it.
 * @param reply what the client prints, or throws
 * @returns the prompts and the card's text before the deadline, and the prompts after it
 */
async function unreadableRun(reply: () => string) {
  const until = new Date(T0 + 10 * MIN).toISOString();
  const run = await waitingRun([{ fleetLease: "A11-794" }], reply, until);
  await run.passes(5);
  const before = { prompts: run.prompts(), text: run.note()?.text ?? "" };
  await run.passes(7);
  return { before, after: run.prompts() };
}

const NOT_JSON = /could not read it: the lease list is not JSON/;

test("HEY-248: a client that fails, or prints no leases list, leaves the wait pending to its deadline and says why", async () => {
  await assertStaysPending(() => { throw new Error("fleet lease list failed: ssh: connection refused"); }, /could not read it: fleet lease list failed: ssh: connection refused/);
  await assertStaysPending(() => "not json at all", NOT_JSON);
  await assertStaysPending(() => JSON.stringify({ at: "x", queue: [] }), NOT_JSON);
  await assertStaysPending(() => JSON.stringify({ leases: [{ holder: "h", kind: "capture" }] }), NOT_JSON);
});

test("HEY-248: the real exec seam: a stub `fleet` runs `lease list --json` through the command prefix, and a failing one is unreadable", async () => {
  const bin = tmpDir("fleet-lease-stub-");
  const script = join(bin, "fleet");
  writeFileSync(script, `#!/bin/sh\n[ "$1 $2 $3 $4" = "--prefix lease list --json" ] || { echo "unexpected: $*" >&2; exit 2; }\n[ -f "${bin}/broken" ] && { echo "control plane unreachable" >&2; exit 1; }\ncat "${bin}/leases.json"\n`);
  chmodSync(script, 0o755);
  writeFileSync(join(bin, "leases.json"), `pnpm banner\n${listing(lease())}`);
  const read = fleetLeasesVia({ command: [script, "--prefix"], timeoutMs: 2000 });
  assert.match(await read(), /"leases"/);
  writeFileSync(join(bin, "broken"), "");
  await assert.rejects(read(), /fleet lease list failed: control plane unreachable/);
  rmSync(join(bin, "broken"));
  const run = await waitingRun([{ fleetLease: "A11-794" }], () => read());
  for (let attempt = 0; attempt < 60 && !/boxes held/.test(run.note()?.text ?? ""); attempt += 1) await pause().then(run.pass);
  assert.equal(run.note()?.text, `Waiting on the fleet lease of A11-794 (2 boxes held by A11-794)${run.due()}`, "a banner before the JSON is tolerated");
});

/**
 * NBF-1 wrote `working` declaring `waitingOn`, and went idle.
 * @param waitingOn the items the outcome declares
 * @param leases what `lease list --json` prints at each read
 * @param until the deadline the outcome gives
 * @returns the pool, its fakes and the clock a test moves
 */
async function waitingRun(waitingOn: unknown, leases: () => string | Promise<string>, until?: string) {
  let clock = T0;
  const made = poolFixture({ now: () => clock });
  const pool = made.restart({ codeHost: createFakeCodeHost(), waitSeams: { fleetLeases: async () => leases() } });
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  const file = join(ticketDir(made.settings, "NBF-1"), "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "working", reason: "waiting for the lease", waitingOn, ...(until === undefined ? {} : { until }) }));
  utimesSync(file, new Date(clock), new Date(clock));
  made.status.set(NAME, "idle");
  await pool.tick();
  await flush();
  const prompts = () => made.herdr.calls.filter((args) => args.includes("prompt") && args.includes(PANE)).map((args) => String(args.at(-1)));
  const pass = async () => { clock += MIN; await pool.tick(); await flush(); };
  const passes = async (count: number) => { for (let i = 0; i < count; i += 1) await pass(); };
  const note = () => workingNote(made.entry("NBF-1"));
  const due = () => `, until ${clockOf(deadlineOf(made.entry("NBF-1").working!))}`;
  return { ...made, pass, passes, prompts, note, due };
}
