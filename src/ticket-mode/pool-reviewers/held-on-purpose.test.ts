/** HEY-561: no reviewer starts by itself for a pull request held on purpose: not from the watch, the sweep, the green-heads pass or a wait on it; the owner's `review` still does. */
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { writeHolds } from "../merge-holds/store.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { appendHeldPull } from "../pull-opening/held-pulls.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { OPENED_FILE } from "../worker-files/worker-files.ts";
import type { HeldAt } from "./held-on-purpose.test.types.ts";

const NAME = herdrName("NBF-1");
const T0 = Date.UTC(2026, 11, 17, 0, 0, 0);
const REPO = "a11ign/nbl-ui-netbox";
const HEAD = "h1";

/** NBF-1 with pull request 1 open and green at its head, held `how`: by the run's file, by the board's record or not at all; after a run whose `ending` is `ready-pr` or a wait on it; then every pass that starts a reviewer by itself. */
async function passed(how: "file" | "record" | "none", ending: "ready-pr" | "waiting") {
  await loadReviewerGate();
  let clock = T0;
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: HEAD, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const made = poolFixture({ now: () => clock, tickets: { reviewer: "atomic", drafts: false } });
  const pool = made.restart({ codeHost: host, reviewer });
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  const directory = ticketDirectory(made.settings, "NBF-1");
  writeFileSync(join(directory, OPENED_FILE), `${JSON.stringify({ repo: REPO, url })}\n`);
  hold(how, { directory, stateDir: made.settings.stateDir, url });
  const file = join(directory, "outcome.json");
  const outcome = ending === "ready-pr" ? { kind: "ready-pr", prs: [{ repo: REPO, url }], reason: "r" } : { kind: "working", reason: "waits", waitingOn: [{ pullRequest: url, until: "merged" }], until: "2026-12-17T03:00:00Z" };
  writeFileSync(file, JSON.stringify(outcome));
  utimesSync(file, new Date(clock), new Date(clock));
  made.status.set(NAME, "idle");
  const pass = async () => {
    clock += 60_000;
    await everyPass(pool);
  };
  await pass();
  await pass();
  await pass();
  return { reviewer, pool, url };
}

/** Hold the pull request at `url` `how`, in the run's `directory` or the record of `stateDir`, or not at all. */
function hold(how: string, { directory, stateDir, url }: HeldAt) {
  const purpose = { reason: "the migration", who: null, at: new Date(T0).toISOString() };
  if (how === "file") appendHeldPull(directory, { url, held: true, ...purpose });
  else if (how === "record") writeHolds(stateDir, { [url]: { key: "NBF-1", since: T0, onPurpose: purpose } });
}

/** Every pass of `pool` that starts a reviewer by itself. */
async function everyPass(pool: ReturnType<ReturnType<typeof poolFixture>["restart"]>) {
  await pool.tick();
  await pool.watchFeedback();
  await pool.reviewNewHeads();
  await pool.startGreenReviewers?.();
  await poolWorkSettled();
}

for (const ending of ["ready-pr", "waiting"] as const) {
  test(`HEY-561: a green pull request of a run that ends ${ending} is reviewed when nothing holds it`, async () => {
    const { reviewer, url } = await passed("none", ending);
    assert.deepEqual(reviewer.started, [{ pr: url, head: HEAD }]);
  });

  test(`HEY-561: a held one, by the run's file alone or by the board's record, gets no reviewer from any pass of a run that ends ${ending}`, async () => {
    const byFile = await passed("file", ending);
    const byRecord = await passed("record", ending);
    assert.deepEqual([byFile.reviewer.started, byRecord.reviewer.started], [[], []]);
  });
}

test("HEY-561: the owner's review still starts one on a held pull request", async () => {
  const { reviewer, pool, url } = await passed("record", "ready-pr");
  await pool.review?.(url, { restart: false });
  await poolWorkSettled();
  assert.deepEqual(reviewer.started, [{ pr: url, head: HEAD }]);
});

test("HEY-561: the board's pool reads a person's hold of the pull request it is asked about", async () => {
  const { pool, url } = await passed("none", "ready-pr");
  assert.equal(await pool.personHold?.(url), "untold", "read and found no events to tell by: an address it was not given would be `unread`");
});
