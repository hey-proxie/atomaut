import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { afterEach, test } from "node:test";

import { present } from "../../lib/present.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { hostEffects,INCIDENT_ROW } from "./freshness-effects.ts";
import { home, MINUTE, NOW, recorder, turn, writeStore } from "./freshness-fixture.ts";
import { transcriptRoots } from "./freshness-program/transcript-roots.ts";
import { freshnessRun, PUT_OFF_GRACE_MS, putOffFileFor } from "./freshness-run.ts";

afterEach(() => forgetActivation());

test("the incident's comment is the code host's: it lands on the standing record row of the home tracker, and a refusal is said with the row it was for", async () => {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  const repository = homeProjectDeclaration().tracker[0].repo;
  world.repo = repository;
  world.rows.set(Number(INCIDENT_ROW), fakeRow(world, Number(INCIDENT_ROW), { title: "the standing record" }));
  substituteCodeHost(host);
  const told: string[] = [];
  await hostEffects((line) => { told.push(line); }).comment("the store has stopped");
  const rowAfterComment = present(world.rows.get(Number(INCIDENT_ROW)), "the home tracker row of the incident");
  assert.deepEqual(rowAfterComment.comments.map((comment) => comment.body), ["the store has stopped"]);
  assert.deepEqual(world.reports.trace.inputComments, [{ repo: repository, number: INCIDENT_ROW, body: "the store has stopped" }]);

  world.failures.set("commentOnRowByInput", new Error("HTTP 502: Bad Gateway"));
  const separator = repository.replace("/", String.raw`\/`);
  await assert.rejects(async () => hostEffects((line) => { told.push(line); }).comment("again"), new RegExp(`comment on ${separator}#${INCIDENT_ROW}: HTTP 502: Bad Gateway`));
  const rowAfterRefusal = present(world.rows.get(Number(INCIDENT_ROW)), "the home tracker row of the incident");
  assert.equal(rowAfterRefusal.comments.length, 1, "a refused comment is not on the row: the effect is not recorded as landed");
});

/** A run of the unit over a stale store, with its lease and ingest stubbed, at `at`. */
function putOffRig() {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("t1", NOW - 40 * MINUTE)]);
  const { sent, effects } = recorder();
  const events: string[] = [];
  const at = async (now: number, lease: "given" | "put off", signal: NodeJS.Signals | null = null) => {
    fakeHome.touch(11 * MINUTE, now);
    return freshnessRun({
      storePath: fakeHome.storePath, roots: transcriptRoots(fakeHome.dir), effects, clock: () => now,
      lease: async () => (lease === "put off" ? { putOff: "waits for memory: the host is full" } : { close: () => void events.push("close"), killed: (job) => void events.push(`killed ${job}`) }),
      ingest: () => { events.push("ingest"); return { status: signal === null ? 0 : null, signal }; },
    });
  };
  return { fakeHome, sent, events, at };
}

test("HEY-249: an ingest put off runs nothing, exits clean and raises no incident for 2 hours, then one that says since when and why", async () => {
  const { sent, events, at } = putOffRig();
  const first = await at(NOW, "put off");
  assert.deepEqual([first.failed, first.said, events], [null, `trace freshness: the ingest is put off since ${new Date(NOW).toISOString()}: waits for memory: the host is full`, []]);
  await at(NOW + PUT_OFF_GRACE_MS - 1, "put off");
  assert.deepEqual([sent.comment, sent.order], [[], []]);
  const late = await at(NOW + PUT_OFF_GRACE_MS, "put off");
  assert.equal(late.failed, null);
  const since = `The ingest has been put off since ${new Date(NOW).toISOString()}: waits for memory: the host is full.`;
  assert.ok(sent.comment.length === 1 && sent.comment[0].includes(since), sent.comment[0]);
  assert.ok(sent.order.length === 1 && sent.order[0].includes(since), sent.order[0]);
});

test("HEY-249: a run that ingests clears the deferral, gives its lease back, and says when the kernel killed it", async () => {
  const { fakeHome, events, at } = putOffRig();
  await at(NOW, "put off");
  assert.ok(existsSync(putOffFileFor(fakeHome.storePath)));
  const first = await at(NOW + MINUTE, "given");
  assert.equal(first.failed, null);
  assert.equal(existsSync(putOffFileFor(fakeHome.storePath)), false);
  assert.deepEqual(events, ["ingest", "close"]);
  events.length = 0;
  const killed = await at(NOW + 2 * MINUTE, "given", "SIGKILL");
  assert.equal(killed.failed, "the ingest exited by SIGKILL");
  assert.deepEqual(events, ["ingest", "killed ingest", "close"]);
});
