// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `work-gate/pacing.ts`, which reads the GraphQL pool through an injected `run`; every probe here is a stub, and nothing is spawned (agent-org#1240)
/**
 * The call sites are pinned by their source text, because the read path itself needs the live pool and the host's declaration.
 * A one-project host has no other repositories to be unread, so only the org-health reads are named.
 * A skipped lane is `null` in the same way a refused one is, so the pacing flag is what tells the two apart.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRAPHQL_FLOOR, GRAPHQL_RESERVE, GRAPHQL_SWEEP_MINUTES, OTHER_SCOPES_MEMORY, PACING_FLAG, orgHealthSkipped, pacedUnread, pacingNow, pacingOn, unpacedNow, primaryUnread, readOtherScopesMemory, rememberOtherScopes, scopesToRead } from "../../work-gate/pacing.ts";
import { defaultRun } from "../../work-gate/reads/read-memo-and-exit.ts";
import { eventGateOf, eventUnreadForTick, otherScopesForTick, otherScopesToRead, primaryDue, primaryLanes, unreadScopes, type GateFacts } from "../../work-gate/reads.ts";
import { type Scope as TickScope } from "../../events/event-queue.ts";
import { type Scope } from "../../work-gate/vocabulary.ts";
import { emptyCanaryState } from "../../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../../org-health.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { MINUTE, NOW } from "./pacing-fixture.ts";
import type { ScratchRun, TickScopesBody, WebhookTickOptions } from "./gate-graphql-pacing.types.ts";

/**
 * A `gh api graphql -i` answer carrying the pool's headers, as `poolFromHeaders` reads them.
 *
 * @param remaining the points left in the pool, written into its header
 */
const answer = (remaining: number) => `HTTP/2.0 200 OK\nX-Ratelimit-Limit: 5000\nX-Ratelimit-Remaining: ${remaining}\nX-Ratelimit-Resource: graphql\nX-Ratelimit-Reset: 1800000000\n\n{"data":{}}`;

/** The gate's pacing state at a pool with `remaining` points left. */
const band = (remaining: number) => pacingNow(probe(remaining).run);

/**
 * A `run` that answers with `remaining` and counts its calls, so "the probe was never made" is itself a checked fact.
 *
 * @param remaining the points the pool reports as left; `null` makes the probe refuse
 */
function probe(remaining: number | null) {
  const calls: string[][] = [];
  const run = (commandArguments: string[]) => {
    calls.push(commandArguments);
    if (remaining === null) throw Object.assign(new Error("refused"), { stdout: "" });
    return answer(remaining);
  };
  return { run, calls };
}

/**
 * A declared other repository: its key, and the code and tracker repositories it names.
 *
 * @param key the key the host declares the repository under
 * @param code the code repository's name, or `null`
 * @param tracker the tracker repository's name, or `null`
 */
const scope = (key: string, code: string | null, tracker: string | null): Scope => ({ key, code: code === null ? null : { repo: code }, tracker: tracker === null ? null : { repo: tracker } });

test("the flag is OFF by default: a canary state with no record for it is OFF, and a state that cannot be read is OFF too", () => {
  assert.equal(pacingOn(() => emptyCanaryState()), false);
  assert.equal(pacingOn(() => withMachineryFlag(emptyCanaryState(), { name: PACING_FLAG, on: false })), false);
  assert.equal(pacingOn(() => withMachineryFlag(emptyCanaryState(), { name: PACING_FLAG, on: true })), true);
  assert.equal(pacingOn(() => { throw new Error("no state directory"); }), false);
  assert.equal(PACING_FLAG, "gate.graphqlPacing");
});

test("flag OFF reads nothing and paces nothing, even on a pool the reserve would refuse", () => {
  assert.deepEqual(unpacedNow(), { paced: false, belowFloor: false, remaining: null });
  assert.match(workGateSource().replaceAll(/\s+/g, " "), /tickPool\.pacing \?\?= pacingOn\(\) \? pacingNow\(defaultRun\) : unpacedNow\(\);/, "the probe is not made with the flag off");
  assert.equal(pacingNow(probe(GRAPHQL_RESERVE - 1).run).paced, true);
});

test("the reserve is a boundary: below it the pool is paced, at it the pool is not", () => {
  assert.equal(GRAPHQL_RESERVE, 1000, "the reserve is named, and the PR says so");
  assert.deepEqual(pacingNow(probe(999).run), { paced: true, belowFloor: false, remaining: 999 });
  assert.deepEqual(pacingNow(probe(1000).run), { paced: false, belowFloor: false, remaining: 1000 });
  assert.notEqual(pacingNow(probe(999).run).paced, false);
});

test("a probe that cannot be read is not paced: the reads then refuse on their own and are reported as they are", () => {
  assert.deepEqual(pacingNow(probe(null).run), { paced: false, belowFloor: false, remaining: null });
  assert.equal(pacingNow(probe(0).run).paced, true);
});

test("a paced tick names what it did not read, and a tick that was not paced names nothing", () => {
  assert.deepEqual(pacedUnread({ paced: true, belowFloor: true, remaining: 10 }, { others: true }), ["the other repositories' lanes", "the org-health reads"]);
  assert.deepEqual(pacedUnread({ paced: true, belowFloor: true, remaining: 10 }, { others: false }), ["the org-health reads"]);
  assert.deepEqual(pacedUnread({ paced: false, belowFloor: false, remaining: 5000 }, { others: true }), []);
  assert.notDeepEqual(pacedUnread({ paced: true, belowFloor: true, remaining: 10 }, { others: false }), []);
});

test("agent-org#1417: above the reserve nothing is paced; between the floor and the reserve only orgHealth is skipped; below the floor the other repositories go too", () => {
  assert.equal(GRAPHQL_FLOOR, 500, "the floor is named, and the PR says so");
  assert.ok(GRAPHQL_FLOOR < GRAPHQL_RESERVE, "the floor sits BELOW the reserve, so the bands are ordered");
  assert.deepEqual(band(GRAPHQL_RESERVE), { paced: false, belowFloor: false, remaining: GRAPHQL_RESERVE });
  assert.deepEqual(band(GRAPHQL_RESERVE - 1), { paced: true, belowFloor: false, remaining: GRAPHQL_RESERVE - 1 });
  assert.deepEqual(band(GRAPHQL_FLOOR), { paced: true, belowFloor: false, remaining: GRAPHQL_FLOOR });
  assert.deepEqual(pacedUnread(band(GRAPHQL_FLOOR + 1), { others: true }), ["the org-health reads"]);
  assert.equal(orgHealthSkipped(band(GRAPHQL_FLOOR + 1), { primaryRead: true }), true);
  assert.deepEqual(band(GRAPHQL_FLOOR - 1), { paced: true, belowFloor: true, remaining: GRAPHQL_FLOOR - 1 });
  assert.deepEqual(pacedUnread(band(GRAPHQL_FLOOR - 1), { others: true }), ["the other repositories' lanes", "the org-health reads"]);
  assert.notDeepEqual(pacedUnread(band(GRAPHQL_RESERVE - 1), { others: true }), ["the other repositories' lanes", "the org-health reads"]);
});

/** A run that is not the gate's own read: it answers nothing, so the tick must not pace it. */
const notAmbient = (_commandArguments: string[]) => "";

test("agent-org#1417: an ambient tick reads the other repositories above the reserve and between the floor and the reserve, and none below the floor", () => {
  const scopes = [scope("a", "org/a-code", "org/a-rows"), scope("b", "org/b-code", null)];
  const named: TickScope[] = [{ repo: "org/a-code", kind: "pr", number: 7 }];
  const above = { belowFloor: false };
  const between = { belowFloor: false };
  const below = { belowFloor: true };
  withScratch((directory) => {
    const due = webhookTick(directory, { named, memory: { a: NOW - 2 * MINUTE, b: NOW - 20 * MINUTE } });
    assert.deepEqual(otherScopesForTick(defaultRun, { scopes, pacing: above, facts: due }).map((s) => s.key), ["a", "b"], "above the reserve: both read");
    assert.deepEqual(otherScopesForTick(defaultRun, { scopes, pacing: between, facts: due }).map((s) => s.key), ["a", "b"],
      "between the floor and the reserve: both still read, so the settled-green pull request in b gets its order (RED CONTROL: keyed on `paced` this is [])");
    assert.deepEqual(otherScopesForTick(defaultRun, { scopes, pacing: below, facts: due }), [], "below the floor: none read");
    assert.deepEqual(eventUnreadForTick(below, { run: defaultRun, scopes, facts: due }), [], "below the floor the paced skip names them, so nothing is reported twice");

    const fresh = webhookTick(directory, { named, memory: { a: NOW - 2 * MINUTE, b: NOW - MINUTE } });
    assert.deepEqual(otherScopesForTick(defaultRun, { scopes, pacing: above, facts: fresh }).map((s) => s.key), ["a"]);
    assert.deepEqual(otherScopesForTick(defaultRun, { scopes, pacing: between, facts: fresh }).map((s) => s.key), ["a"]);
    assert.deepEqual(eventUnreadForTick(between, { run: defaultRun, scopes, facts: fresh }).length, 1, "between: b is reported unread by the event gate");
    assert.match(eventUnreadForTick(between, { run: defaultRun, scopes, facts: fresh })[0], /org\/b-code.*no event named it/);
    assert.deepEqual(otherScopesForTick(defaultRun, { scopes, pacing: below, facts: fresh }), [], "below the floor none are read");
    assert.deepEqual(eventUnreadForTick(below, { run: defaultRun, scopes, facts: fresh }), []);

    const off = webhookTick(directory, { named, memory: { a: NOW - 2 * MINUTE, b: NOW - MINUTE }, on: false });
    assert.deepEqual(otherScopesForTick(defaultRun, { scopes, pacing: above, facts: off }).map((s) => s.key), ["a", "b"], "flag off reads all: with the flag off the pool is never paced (belowFloor false)");
    assert.deepEqual(eventUnreadForTick(above, { run: defaultRun, scopes, facts: off }), []);
  });
  assert.deepEqual(otherScopesForTick(notAmbient, { scopes, pacing: below }).map((s) => s.key), ["a", "b"], "a run that is not the gate's own is never paced");
});

test("agent-org#1417: the call sites decide through the helpers, and orgHealth stays on the reserve", () => {
  const gate = workGateSource().replaceAll(/\s+/g, " ");
  assert.match(gate, /const wanted = otherScopesForTick\(run, \{ scopes, pacing: tickPacing\(\) \}\)/);
  assert.match(gate, /const eventUnread = eventUnreadForTick\(pacing, \{ run: defaultRun, scopes: declaredOthers \}\)/);
  assert.match(gate, /orgHealthSkipped\(tick\.pacing, \{ primaryRead: tick\.primaryRead \}\) \? \[\] : orgHealthTogether/, "orgHealth stays on the reserve");
  assert.doesNotMatch(gate, /tickPacing\(\)\.paced \? \[\]/);
});

test("a repository no event named, read inside the sweep window, is not read", () => {
  const scopes = [scope("a", "org/a-code", "org/a-rows"), scope("b", "org/b-code", null)];
  const fresh = ({ a: NOW - MINUTE, b: NOW - MINUTE });
  assert.deepEqual(scopesToRead({ scopes, named: [], lastReadAt: fresh, nowMs: NOW }), []);
  assert.deepEqual(scopesToRead({ scopes, named: [], lastReadAt: {}, nowMs: NOW }).map((s) => s.key), ["a", "b"]);
});

test("a repository is read when an event names its code or its tracker repository", () => {
  const scopes = [scope("a", "org/a-code", "org/a-rows"), scope("b", "org/b-code", "org/b-rows")];
  const fresh = ({ a: NOW - MINUTE, b: NOW - MINUTE });
  const byCode = scopesToRead({ scopes, named: [{ repo: "org/a-code", kind: "pr", number: 7 }], lastReadAt: fresh, nowMs: NOW });
  assert.deepEqual(byCode.map((s) => s.key), ["a"]);
  const byTracker = scopesToRead({ scopes, named: [{ repo: "org/b-rows", kind: "issue", number: 3 }], lastReadAt: fresh, nowMs: NOW });
  assert.deepEqual(byTracker.map((s) => s.key), ["b"]);
  assert.notEqual(byCode.length, 0);
});

test("the named list NOT KNOWN (null) reads every repository, as a poll tick does", () => {
  const scopes = [scope("a", "org/a-code", null), scope("b", "org/b-code", null)];
  const fresh = ({ a: NOW, b: NOW });
  assert.deepEqual(scopesToRead({ scopes, named: null, lastReadAt: fresh, nowMs: NOW }).map((s) => s.key), ["a", "b"]);
  assert.deepEqual(scopesToRead({ scopes, named: [], lastReadAt: fresh, nowMs: NOW }), []);
});

test("the sweep reads a repository no event named once it is GRAPHQL_SWEEP_MINUTES old, and not one minute before", () => {
  assert.equal(GRAPHQL_SWEEP_MINUTES, 15, "the sweep interval is named, and the PR says so");
  const scopes = [scope("a", "org/a-code", null)];
  const atBoundary = scopesToRead({ scopes, named: [], lastReadAt: { a: NOW - GRAPHQL_SWEEP_MINUTES * MINUTE }, nowMs: NOW });
  assert.deepEqual(atBoundary.map((s) => s.key), ["a"]);
  const justBefore = scopesToRead({ scopes, named: [], lastReadAt: { a: NOW - (GRAPHQL_SWEEP_MINUTES * MINUTE - 1) }, nowMs: NOW });
  assert.deepEqual(justBefore, []);
  assert.notDeepEqual(atBoundary, []);
});

test("a repository never read is due at once, so a host with no memory reads whole", () => {
  const scopes = [scope("new", "org/new-code", null)];
  assert.deepEqual(scopesToRead({ scopes, named: [], lastReadAt: {}, nowMs: NOW }).map((s) => s.key), ["new"]);
});

test("the memory keeps every repository's read time, and a missing or malformed file is empty, so every repository is then due", () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-pacing-"));
  try {
    assertMemoryKeepsReadTimes(join(directory, OTHER_SCOPES_MEMORY));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertMemoryKeepsReadTimes(path: string) {
    assert.deepEqual(readOtherScopesMemory(path), {}, "a missing file is an empty memory");
    rememberOtherScopes({ path, keys: ["a"], nowMs: NOW });
    rememberOtherScopes({ path, keys: ["b"], nowMs: NOW + MINUTE });
    assert.deepEqual(readOtherScopesMemory(path), { a: NOW, b: NOW + MINUTE }, "a write of one repository keeps the others' times");
    assert.equal(readOtherScopesMemory(path).a, NOW);
    writeFileSync(path, "{not json");
    assert.deepEqual(readOtherScopesMemory(path), {}, "a malformed file reads as empty");
    writeFileSync(path, JSON.stringify({ version: 1, readAtMs: { a: "yesterday" } }));
    assert.deepEqual(readOtherScopesMemory(path), {}, "a non-numeric stamp is dropped, not read as a time");
}

/**
 * A WEBHOOK TICK, as the gate reads it: the event queue named `named`, the memory holds `memory` (each key's last whole read), and the flag is `on`.
 * `directory` holds the two files the gate reads from disk, so the tick goes through `readTickScopes` and the memory reader, as it does live.
 *
 * @param directory the scratch directory that holds the two files
 * @param options the event queue, the memory and the flag of one tick
 * @param options.named the repositories the events named
 * @param options.memory each key's last whole read, in milliseconds
 * @param options.on whether the pacing flag is on, true by default
 */
function webhookTick(directory: string, { named, memory, on = true }: WebhookTickOptions): GateFacts {
  const tickScopesPath = join(directory, "tick-scopes.json");
  const memoryPath = join(directory, OTHER_SCOPES_MEMORY);
  writeFileSync(tickScopesPath, JSON.stringify({ version: 1, scopes: named }));
  writeFileSync(memoryPath, JSON.stringify({ version: 1, readAtMs: memory }));
  return { on, webhook: true, tickScopesPath, memoryPath, nowMs: NOW };
}

/**
 * A scratch directory for one test's files, removed when the test ends.
 *
 * @param run the test's body, given the directory
 */
function withScratch(run: ScratchRun): void {
  const directory = mkdtempSync(join(tmpdir(), "gate-webhook-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const HOME = scope("", "org/home-code", "org/home-rows");
const SKIPPED_PRIMARY = { promotableRows: null, chairmanBlocked: null, openRowsRead: null };

test("a webhook tick reads the repository its event named, and REPORTS the one no event named as unread, with its reason", () => {
  withScratch((directory) => {
    const scopes = [scope("a", "org/a-code", "org/a-rows"), scope("b", "org/b-code", null)];
    const tick = webhookTick(directory, { named: [{ repo: "org/a-code", kind: "pr", number: 7 }], memory: { a: NOW - 2 * MINUTE, b: NOW - MINUTE } });
    assert.deepEqual(otherScopesToRead(defaultRun, scopes, tick).map((s) => s.key), ["a"], "only the named repository is read");
    const unread = unreadScopes(defaultRun, scopes, tick);
    assert.equal(unread.length, 1, "the repository the events did not name is reported, not read as clean");
    assert.match(unread[0], /org\/b-code/);
    assert.match(unread[0], /no event named it/, "the report says why");
    const off = webhookTick(directory, { named: [{ repo: "org/a-code", kind: "pr", number: 7 }], memory: { a: NOW - 2 * MINUTE, b: NOW - MINUTE }, on: false });
    assert.deepEqual(otherScopesToRead(defaultRun, scopes, off).map((s) => s.key), ["a", "b"]);
    assert.deepEqual(unreadScopes(defaultRun, scopes, off), []);
  });
});

test("a webhook tick reads a repository no event named once its sweep is due, so it is not reported unread", () => {
  withScratch((directory) => {
    const scopes = [scope("b", "org/b-code", null)];
    const due = webhookTick(directory, { named: [], memory: { b: NOW - GRAPHQL_SWEEP_MINUTES * MINUTE } });
    assert.deepEqual(otherScopesToRead(defaultRun, scopes, due).map((s) => s.key), ["b"]);
    assert.deepEqual(unreadScopes(defaultRun, scopes, due), []);
    const fresh = webhookTick(directory, { named: [], memory: { b: NOW - (GRAPHQL_SWEEP_MINUTES * MINUTE - 1) } });
    assert.deepEqual(otherScopesToRead(defaultRun, scopes, fresh), []);
    assert.equal(unreadScopes(defaultRun, scopes, fresh).length, 1);
  });
});

test("an event-gated tick that named neither the primary nor its sweep skips the primary's tracker lanes and orgHealth, and says so", () => {
  withScratch((directory) => {
    const tick = webhookTick(directory, { named: [{ repo: "org/a-code", kind: "pr", number: 7 }], memory: { "": NOW - MINUTE } });
    let reads = 0;
    const lanes = () => { reads += 1; return { promotableRows: [], chairmanBlocked: [], openRowsRead: [] }; };
    assert.equal(primaryDue(defaultRun, HOME, tick), false);
    assert.deepEqual(primaryLanes(defaultRun, HOME, { read: lanes, skipped: SKIPPED_PRIMARY, facts: tick }), SKIPPED_PRIMARY, "the lanes are refused, as a refused read is");
    assert.equal(reads, 0, "the tracker lanes are not asked");
    assert.equal(orgHealthSkipped({ paced: false, belowFloor: false, remaining: null }, { primaryRead: false }), true, "orgHealth is skipped with them");
    assert.deepEqual(primaryUnread({ paced: false, belowFloor: false, remaining: null }, { primaryRead: false }), ["the primary's tracker lanes (promotable rows, chairman-blocked rows, open rows)", "the org-health reads"]);
    const named = webhookTick(directory, { named: [{ repo: "org/home-rows", kind: "issue", number: 3 }], memory: { "": NOW - MINUTE } });
    assert.equal(primaryDue(defaultRun, HOME, named), true);
    assert.deepEqual(primaryLanes(defaultRun, HOME, { read: lanes, skipped: SKIPPED_PRIMARY, facts: named }), { promotableRows: [], chairmanBlocked: [], openRowsRead: [] });
    assert.equal(reads, 1);
    assert.equal(orgHealthSkipped({ paced: false, belowFloor: false, remaining: null }, { primaryRead: true }), false);
    assert.deepEqual(primaryUnread({ paced: false, belowFloor: false, remaining: null }, { primaryRead: true }), []);
  });
});

test("the primary's sweep is due once it is GRAPHQL_SWEEP_MINUTES old, even when no event named it", () => {
  withScratch((directory) => {
    const stale = webhookTick(directory, { named: [], memory: { "": NOW - GRAPHQL_SWEEP_MINUTES * MINUTE } });
    assert.equal(primaryDue(defaultRun, HOME, stale), true);
    const fresh = webhookTick(directory, { named: [], memory: { "": NOW - (GRAPHQL_SWEEP_MINUTES * MINUTE - 1) } });
    assert.equal(primaryDue(defaultRun, HOME, fresh), false);
  });
});

test("flag OFF, or a named list that cannot be read, drops nothing and reads the primary: the gate is then the one it always was", () => {
  withScratch((directory) => {
    const scopes = [scope("b", "org/b-code", null)];
    const off = webhookTick(directory, { named: [], memory: { "": NOW, b: NOW }, on: false });
    assert.deepEqual(otherScopesToRead(defaultRun, scopes, off).map((s) => s.key), ["b"]);
    assert.deepEqual(unreadScopes(defaultRun, scopes, off), []);
    assert.equal(primaryDue(defaultRun, HOME, off), true);
    const on = webhookTick(directory, { named: [], memory: { "": NOW, b: NOW } });
    assert.deepEqual(otherScopesToRead(defaultRun, scopes, on), []);
    const unreadable: GateFacts = { ...on, tickScopesPath: join(directory, "no-such-file.json") };
    assert.deepEqual(otherScopesToRead(defaultRun, scopes, unreadable).map((s) => s.key), ["b"]);
    assert.deepEqual(unreadScopes(defaultRun, scopes, unreadable), []);
  });
});

test("agent-org#1353: with no facts given, a host that declares webhook applies the event gate with the pacing flag ABSENT, and a polling host does not", () => {
  withScratch((directory) => {
    const path = join(directory, "tick-scopes.json");
    writeFileSync(path, JSON.stringify({ version: 1, scopes: [] }));
    withTickScopesFile(path, () => {
      assert.equal(pacingOn(() => emptyCanaryState()), false, "the flag is absent, as it is on the host");
      const run = defaultRun;
      assert.notEqual(eventGateOf(run, undefined, () => true), null, "a webhook host with an empty feed is event-gated without the flag");
      assert.deepEqual(eventGateOf(run, undefined, () => true)?.named, [], "and the gate carries the feed's empty answer");
      assert.equal(eventGateOf(run, undefined, () => false), null);
    });
  });
});

/**
 * Runs `body` with the environment naming the tick-scopes file, and puts the variable back after.
 * @param path the tick-scopes file the environment names
 * @param body what runs while the variable names it
 */
function withTickScopesFile(path: string, body: TickScopesBody): void {
  const before = pointTickScopesAt(path);
  try {
    body();
  } finally {
    if (before === undefined) delete process.env.A11Y_TICK_SCOPES_FILE;
    else process.env.A11Y_TICK_SCOPES_FILE = before;
  }
}

/** Names `path` in the environment, and returns the value it had before. */
function pointTickScopesAt(path: string): string | undefined {
  const before = process.env.A11Y_TICK_SCOPES_FILE;
  process.env.A11Y_TICK_SCOPES_FILE = path;
  return before;
}

