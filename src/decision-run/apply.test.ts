// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the port is a recording stub and the lease lives in a temporary directory; nothing here spawns a process or reaches a tracker.
import { after, test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LEASE_MS, applyDecision, leaseItem, leasePath, didReleaseItem } from "./apply.ts";
import type { ApplyInput } from "./apply.types.ts";
import type { ItemEvent, ItemRef, StateChange, TicketItem, TicketPort } from "../ticket-port/port.types.ts";
import assert from "node:assert/strict";

const noUnsubscribe = (): void => {};

const leaseRunId = (directory: string): string => JSON.parse(readFileSync(leasePath(directory, REF), "utf8")).runId;

const made: string[] = [];
after(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true });
});
function leaseDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "lease-"));
  made.push(directory);
  return directory;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const REF: ItemRef = { tracker: "github", scope: "a11ign/agent-org", id: 901 };
const SINCE = "2026-10-11T10:00:00Z";

function assertStaleAndUnwritten(events: readonly ItemEvent[]): void {
  const tracker = stub(events);
  const result = applyDecision(tracker.port, input());
  assert.equal(result.outcome, "stale");
  assert.deepEqual(tracker.writes, []);
}

function stub(events: readonly ItemEvent[] | null) {
  const writes: string[] = [];
  const posted: unknown[] = [];
  const changed: StateChange[] = [];
  const port: TicketPort = {
    readItem: () =>
      events === null
        ? null
        : ({ ref: REF, title: "t", body: "", state: "ready", flags: [], relations: { blockedBy: [], parent: null, children: [], linkedChanges: [], notBefore: null, waitingFor: [] }, events } satisfies TicketItem),
    postDecision: (_ref, decision) => {
      writes.push("postDecision");
      posted.push(decision);
      return "comment-1";
    },
    changeState: (_ref, change) => {
      writes.push("changeState");
      changed.push(change);
      return true;
    },
    subscribe: () => noUnsubscribe,
  };
  return { port, writes, posted, changed };
}

const input = (over: Partial<ApplyInput> = {}): ApplyInput => ({
  ref: REF, sinceAt: SINCE, allowed: ["park", "go"], decision: { answer: "park", text: "parked: nothing to do", kind: "triage" },
  role: "product-manager", runId: "run-1", actions: { state: "parked", addFlags: ["hold"], removeFlags: ["priority"] }, ...over,
});

const OLD: ItemEvent = { at: "2026-10-11T09:00:00Z", actor: "a", kind: "flag-added" };
const NEW: ItemEvent = { at: "2026-10-11T10:00:01Z", actor: "b", kind: "state-changed" };

test("POSITIVE CONTROL: an unchanged item is posted to once with the role and run id, and changed once with the declared actions", () => {
  const tracker = stub([OLD]);
  const result = applyDecision(tracker.port, input());
  assert.equal(result.outcome, "applied");
  assert.deepEqual(tracker.writes, ["postDecision", "changeState"]);
  assert.deepEqual(tracker.posted, [{ role: "product-manager", runId: "run-1", kind: "triage", text: "parked: nothing to do" }]);
  assert.deepEqual(tracker.changed, [{ state: "parked", addFlags: ["hold"], removeFlags: ["priority"] }]);
});

test("an event exactly at sinceAt is the brief's own and is not a change", () => {
  const tracker = stub([{ ...OLD, at: SINCE }]);
  assert.equal(applyDecision(tracker.port, input()).outcome, "applied");
});

test("NEGATIVE CONTROL: an event newer than sinceAt is stale and writes nothing, wherever it sits in the tail", () => {
  for (const events of [[OLD, NEW], [NEW, OLD]]) assertStaleAndUnwritten(events);
});

test("NEGATIVE CONTROL: an event time that cannot be read is stale, never written through", () => {
  const tracker = stub([{ ...OLD, at: "not a time" }]);
  assert.equal(applyDecision(tracker.port, input()).outcome, "stale");
  assert.deepEqual(tracker.writes, []);
});

test("NEGATIVE CONTROL: an item the port could not read is unreadable and writes nothing", () => {
  const tracker = stub(null);
  assert.equal(applyDecision(tracker.port, input()).outcome, "unreadable");
  assert.deepEqual(tracker.writes, []);
});

test("NEGATIVE CONTROL: an answer outside allowed is refused and writes nothing", () => {
  const tracker = stub([OLD]);
  const result = applyDecision(tracker.port, input({ decision: { answer: "close", text: "x", kind: "triage" } }));
  assert.equal(result.outcome, "refused");
  assert.deepEqual(tracker.writes, []);
});

test("empty actions post the decision and do not call changeState", () => {
  const tracker = stub([OLD]);
  const result = applyDecision(tracker.port, input({ actions: {} }));
  assert.deepEqual(tracker.writes, ["postDecision"]);
  assert.equal(result.outcome === "applied" && result.changed, false);
});

test("NEGATIVE CONTROL: a live lease for another run is held and names the holder; the lease file is the holder's", () => {
  const directory = leaseDirectory();
  const now = Date.parse(SINCE);
  assert.deepEqual(leaseItem(directory, REF, { runId: "run-1", nowMs: now }), { held: false, leaseId: "run-1" });
  assert.deepEqual(leaseItem(directory, REF, { runId: "run-2", nowMs: now + LEASE_MS - 1 }), { held: true, by: "run-1" });
  assert.equal(leaseRunId(directory), "run-1");
});

test("a lease older than LEASE_MS is stale and is taken; an unreadable lease file is taken too", () => {
  const directory = leaseDirectory();
  const now = Date.parse(SINCE);
  leaseItem(directory, REF, { runId: "run-1", nowMs: now });
  assert.deepEqual(leaseItem(directory, REF, { runId: "run-2", nowMs: now + LEASE_MS }), { held: false, leaseId: "run-2" });
  assert.equal(leaseRunId(directory), "run-2");
  writeBroken(leasePath(directory, REF));
  assert.deepEqual(leaseItem(directory, REF, { runId: "run-3", nowMs: now }), { held: false, leaseId: "run-3" });
});

function writeBroken(path: string): void {
  writeFileSync(path, "{half");
}

test("NEGATIVE CONTROL: a stale lease being taken by another run (its lock is held) is not also taken; a finished take leaves no lock", () => {
  const directory = leaseDirectory();
  const now = Date.parse(SINCE);
  leaseItem(directory, REF, { runId: "run-1", nowMs: now });
  const lock = `${leasePath(directory, REF)}.lock`;
  writeFileSync(lock, String(now + LEASE_MS));
  const lease = leaseItem(directory, REF, { runId: "run-2", nowMs: now + LEASE_MS });
  assert.equal(lease.held, true);
  assert.equal(leaseRunId(directory), "run-1");
  rmSync(lock);
  assert.deepEqual(leaseItem(directory, REF, { runId: "run-2", nowMs: now + LEASE_MS }), { held: false, leaseId: "run-2" });
  assert.equal(existsSync(lock), false);
  assert.deepEqual(leaseItem(directory, REF, { runId: "run-3", nowMs: now + LEASE_MS }), { held: true, by: "run-2" });
});

test("NEGATIVE CONTROL: didReleaseItem while a takeover holds the lock removes nothing, and leaves no lock of its own", () => {
  const directory = leaseDirectory();
  leaseItem(directory, REF, { runId: "run-1", nowMs: Date.now() });
  const lock = `${leasePath(directory, REF)}.lock`;
  writeFileSync(lock, String(Date.now()));
  assert.equal(didReleaseItem(directory, REF, "run-1"), false);
  assert.equal(existsSync(leasePath(directory, REF)), true);
  rmSync(lock);
  assert.equal(didReleaseItem(directory, REF, "run-1"), true);
  assert.equal(existsSync(lock), false);
});

test("didReleaseItem by a run that does not hold the lease removes nothing; by the holder removes it", () => {
  const directory = leaseDirectory();
  leaseItem(directory, REF, { runId: "run-1", nowMs: 1_000 });
  assert.equal(didReleaseItem(directory, REF, "run-2"), false);
  assert.equal(existsSync(leasePath(directory, REF)), true);
  assert.equal(didReleaseItem(directory, REF, "run-1"), true);
  assert.equal(existsSync(leasePath(directory, REF)), false);
  assert.equal(didReleaseItem(directory, REF, "run-1"), false);
});

/**
 * What makes a module reach a tracker by itself: an import of the adapter, or of a process-spawning module.
 * @param source the text of a module to check
 */
function reachesOutside(source: string): string[] {
  const found: string[] = [];
  if (/from\s+["'][^"']*github-adapter(\.ts)?["']/.test(source)) found.push("github-adapter import");
  if (/from\s+["'](node:)?child_process["']/.test(source)) found.push("child_process import");
  if (/\b(execFileSync|execSync|spawnSync|spawn|execFile)\s*\(/.test(source)) found.push("spawn call");
  return found;
}

test("apply.ts imports no adapter and spawns nothing, and the check sees a fixture that does", () => {
  const source = readFileSync(join(HERE, "apply.ts"), "utf8");
  assert.deepEqual(reachesOutside(source), []);
  const bad = `import { x } from "../ticket-port/github-adapter.ts";\nimport { execFileSync } from "node:child_process";\nexecFileSync("gh", []);`;
  assert.deepEqual(reachesOutside(bad), ["github-adapter import", "child_process import", "spawn call"]);
});
