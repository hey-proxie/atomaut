// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are injected; the one real process is a stub fleet client in a temporary directory that is not on PATH, run through tickets.fleetCommand
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { poolFixture } from "../pool-fixture.ts";
import { herdrName } from "../pool.ts";
import type { Release, StderrAct } from "../index.types.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";

const NAME = herdrName("NBF-1");
const PANE = "w1:p1";
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 18, 12, 4, 0);
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
/** Real time for the stub client process to run and for its reading to land: the board reads off the tick. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 120));
const JOB = "fj-20261218T120413Z-3e6598";

/**
 * A stub fleet client that behaves as the documented one does (`pnpm run fleet -- job status <id> --json`): it takes a leading `--client` argument of the command's own, prints a pnpm-style banner, then the job's status, which is
 * running at its first read and done from its second. It lives in a directory that is NOT on PATH.
 */
function stubClient(): string {
  const directory = temporaryDirectory("fleet-client-");
  const script = join(directory, "client.sh");
  writeFileSync(script, `#!/bin/sh
[ "$1" = "--client" ] || { echo "the command's own argument was lost: $*" >&2; exit 2; }
shift
[ "$1 $2 $3 $4" = "job status ${JOB} --json" ] || { echo "unexpected: $*" >&2; exit 2; }
echo "> control@0.0.0 fleet /srv/control"
echo "> node src/fleet-jobs/cli.ts job status ${JOB} --json"
echo
reads=$(cat "${directory}/reads" 2>/dev/null || echo 0)
echo $((reads + 1)) > "${directory}/reads"
if [ "$reads" -ge 1 ]; then echo '{"id":"${JOB}","state":"done","progress":{"done":8,"total":8},"results":"/srv/fleet/jobs/${JOB}"}'; else echo '{"id":"${JOB}","state":"running","progress":{"done":2,"total":8}}'; fi
`);
  chmodSync(script, 0o755);
  return script;
}

/** NBF-1 declared a wait on the fleet job until `untilMinutes` from now and went idle. The board reads the job with `fleetCommand`, through the real exec seam: no seam is injected. */
async function waitingRun(fleetCommand: string[], untilMinutes: number) {
  let clock = T0;
  const made = poolFixture({ now: () => clock, tickets: { fleetCommand } });
  const pool = made.restart({});
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  const file = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "working", reason: "waiting for the smoke job", waitingOn: [{ fleetJob: JOB }], until: new Date(T0 + untilMinutes * MIN).toISOString() }));
  utimesSync(file, new Date(clock), new Date(clock));
  made.status.set(NAME, "idle");
  await pool.tick();
  await flush();
  await settle();
  const prompts = () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(PANE)).map((arguments_) => String(arguments_.at(-1)));
  const pass = async () => { clock += MIN; await pool.tick(); await flush(); await settle(); };
  return { made, prompts, pass, minutes: () => (clock - T0) / MIN, woke: () => made.entry("NBF-1").working?.woke };
}

/** The lines the board writes to its log while `act` runs. */
async function logged(act: StderrAct): Promise<string[]> {
  const written: string[] = [];
  const restore = recordStderr(written);
  try {
    await act();
    return written;
  } finally {
    restore();
  }
}

/** Sends each write to stderr into `written` instead, and gives the function that restores stderr. */
function recordStderr(written: string[]): Release {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("HEY-187: a stub job that finishes early wakes the worker once, long before until", async () => {
  const run = await waitingRun([stubClient(), "--client"], 83);
  assert.deepEqual(run.prompts(), [], "the first reading is the job running: nothing is sent");
  for (let pass = 0; pass < 6 && run.prompts().length === 0; pass += 1) await run.pass();
  assert.equal(run.prompts().length, 1, "woken once the job is done");
  assert.ok(run.minutes() <= 3, `woken within two polls of the job finishing, not at the 83 minutes declared (it took ${run.minutes()})`);
  assert.match(run.prompts()[0], new RegExp(`^What you waited on has finished: fleet job ${JOB} is done; its results are at /srv/fleet/jobs/${JOB}`));
  assert.equal(run.woke()?.why, "finished");
  for (let pass = 0; pass < 4; pass += 1) await run.pass();
  assert.equal(run.prompts().length, 1, "never woken a second time");
});

test("HEY-187: a client the board cannot start is said once, after the third read, naming the setting, and the deadline still wakes the worker", async () => {
  const run = await waitingRun(["/nonexistent/fleet-client"], 8);
  const lines = await logged(async () => {
    for (let pass = 0; pass < 9; pass += 1) await run.pass();
  });
  const said = lines.filter((line) => line.includes("cannot read its wait"));
  assert.equal(said.length, 1, `said once: ${JSON.stringify(said)}`);
  assert.match(said[0], new RegExp(String.raw`NBF-1 cannot read its wait on fleet job ${JOB}: .*ENOENT.*; it will wait to 2026-12-18T12:12:00\.000Z: set tickets\.fleetCommand to the job service's client`));
  assert.equal(run.made.entry("NBF-1").working?.stalled, undefined, "unreadable is not a failure: the run stays waiting");
  assert.equal(run.prompts().length, 1, "the declared time is still the upper bound: one late prompt");
  assert.equal(run.woke()?.why, "late");
});

test("HEY-187: the third unreadable read says so, and not the second", async () => {
  const run = await waitingRun(["/nonexistent/fleet-client"], 83);
  const afterSecond = await logged(() => run.pass());
  assert.deepEqual(afterSecond.filter((line) => line.includes("cannot read its wait")), [], "two reads in a row: not yet said");
  const afterThird = await logged(() => run.pass());
  assert.equal(afterThird.filter((line) => line.includes("cannot read its wait")).length, 1, "the third read says it");
});
