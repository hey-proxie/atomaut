// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake, the writer queue is the real pure one in memory, the tracker is a stub and the state directory is temporary
import { createCallLedger } from "../../outside-calls/call-outcomes.ts";
import { RepeatedReads } from "../../repeated-reads/repeated-reads.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { type Ticket } from "../../ticket-source/source.ts";
import { dependencyUpdateSweep } from "../sweep.ts";
import { board, REPO, DEPENDENCY_EPIC } from "./board-fixture.ts";

test("A11-255: a state file that cannot be read asks for nothing, and a code host that cannot list the bot's pull requests, or a repository it cannot read, is said", async () => {
  const bad = board();
  bad.major();
  writeFileSync(bad.statePath, "{ not json");
  await bad.sweep();
  assert.equal(bad.writers().length, 0);
  assert.ok(bad.logs.some((line) => /cannot be read .*so no ticket is asked for/.test(line)));

  const unseen = board();
  unseen.host.seedPull("o/other", 1);
  const without = { ...unseen.host, openDependencyPulls: undefined };
  const sweep = dependencyUpdateSweep({ codeHost: without, source: { read: () => Promise.resolve(null) }, store: unseen.store, statePath: unseen.statePath, repositories: () => [REPO], clones: {}, dependencyEpic: DEPENDENCY_EPIC, toolRepository: null, writer: () => ({ model: "opus", effort: "high" }),
    runChoice: () => ({ model: "opus", effort: "high" }), queueTickets: () => {}, wake: () => {}, now: () => 1, log: (line) => { unseen.logs.push(line); }, reads: new RepeatedReads({ now: () => 1, calls: createCallLedger(() => 1), log: () => {} }) });
  await sweep();
  assert.ok(unseen.logs.some((line) => /cannot list the dependency bot's pull requests/.test(line)));

  const cut = board();
  const gone = dependencyUpdateSweep({ codeHost: cut.host, source: { read: (key) => Promise.resolve(key === DEPENDENCY_EPIC ? ({ key, title: key, team: "A11" } as Ticket) : null) }, store: cut.store, statePath: cut.statePath, repositories: () => ["o/never-given"], clones: {}, dependencyEpic: DEPENDENCY_EPIC, toolRepository: null, writer: () => ({ model: "opus", effort: "high" }),
    runChoice: () => ({ model: "opus", effort: "high" }), queueTickets: () => {}, wake: () => {}, now: () => 1, log: (line) => { cut.logs.push(line); }, reads: new RepeatedReads({ now: () => 1, calls: createCallLedger(() => 1), log: (line) => { cut.logs.push(line); } }) });
  await gone();
  assert.ok(cut.logs.some((line) => /o\/never-given's pull requests could not be listed/.test(line)));
});

async function assertStateRefused(what: string, content: unknown): Promise<void> {
  const rig = board();
  rig.major();
  rig.red({ url: rig.group().url });
  writeFileSync(rig.statePath, JSON.stringify(content));
  await rig.sweep();
  assert.equal(rig.writers().length, 0, `${what}: nothing is asked for`);
  assert.equal(rig.host.checksAndClaims.reruns.length, 0, `${what}: nothing is rerun`);
  assert.ok(rig.logs.some((line) => /cannot be read .*so no ticket is asked for/.test(line)), `${what}: it is said`);
  assert.equal(readFileSync(rig.statePath, "utf8"), JSON.stringify(content), `${what}: the file is left as it was`);
}

test("A11-255: a state file whose reruns, tickets or entries are malformed is unreadable, not empty: nothing is rerun and nothing is asked for", async () => {
  const mutilated: readonly [string, unknown][] = [
    ["reruns is a string", { tickets: {}, reruns: "head-7" }],
    ["reruns is null", { tickets: {}, reruns: null }],
    ["reruns is a list", { tickets: {}, reruns: [] }],
    ["reruns is missing", { tickets: {} }],
    ["a rerun head is not text", { tickets: {}, reruns: { "o/r#7": 7 } }],
    ["tickets is a list", { tickets: [], reruns: {} }],
    ["an entry has no known state", { tickets: { "o/r:@x/y@2": { state: "done" } }, reruns: {} }],
    ["an entry is text", { tickets: { "o/r:@x/y@2": "filed" }, reruns: {} }],
    ["a refusal is not text", { tickets: { "o/r:@x/y@2": { state: "filed", ticket: "A11-300", queue: false, queued: false, refusal: 7 } }, reruns: {} }],
    ["a release is not text", { tickets: { "o/r:@x/y@2": { state: "failed", attempts: 3, at: 1, reason: "x", release: 7 } }, reruns: {} }],
    ["a re-ask is not true or false", { tickets: { "o/r:@x/y@2": { state: "filed", ticket: "A11-300", queue: false, queued: false, refusal: "x", reasked: "yes" } }, reruns: {} }],
  ];
  for (const [what, content] of mutilated) await assertStateRefused(what, content);
});

test("A11-498: a state file written before A11-498, with neither refusal nor reasked, reads as before: its filed entries are not asked again", async () => {
  const rig = board();
  rig.major();
  const before = { tickets: { "o/r:@x/y@2": { state: "filed", ticket: "A11-300", queue: false, queued: false } }, reruns: {} };
  writeFileSync(rig.statePath, JSON.stringify(before));
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.writers().length, 0, "nothing is asked for");
  assert.ok(rig.logs.every((line) => !/cannot be read/.test(line)), "the file is read");
  assert.deepEqual(rig.state(), before, "and left as it was");
});

test("A11-255: a state file the sweep wrote is read back whole: the rerun it recorded is not forgotten and nothing is asked for twice", async () => {
  const rig = board();
  rig.major();
  rig.red({ url: rig.group().url });
  await rig.sweep();
  const written = rig.state();
  assert.deepEqual([Object.keys(written.tickets), Object.keys(written.reruns)], [["o/r:@x/y@2"], ["o/r#7"]]);
  const restarted = rig.again();
  await restarted();
  await restarted();
  assert.deepEqual([rig.writers().length, rig.host.checksAndClaims.reruns.length], [2, 1], "the major once, the red group once after its one rerun");
});
