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
import { GRAPHQL_SWEEP_MINUTES, OTHER_SCOPES_MEMORY, PACING_FLAG, pacedUnread, pacingOn, readOtherScopesMemory, rememberOtherScopes, scopesToRead } from "../../work-gate/pacing.ts";
import { type Scope } from "../../work-gate/vocabulary.ts";
import { emptyCanaryState } from "../../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../../org-health.ts";
import { MINUTE, NOW } from "./pacing-fixture.ts";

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

test("a paced tick names what it did not read, and a tick that was not paced names nothing", () => {
  assert.deepEqual(pacedUnread({ paced: true, belowFloor: true, remaining: 10 }, { others: true }), ["the other repositories' lanes", "the org-health reads"]);
  assert.deepEqual(pacedUnread({ paced: true, belowFloor: true, remaining: 10 }, { others: false }), ["the org-health reads"]);
  assert.deepEqual(pacedUnread({ paced: false, belowFloor: false, remaining: 5000 }, { others: true }), []);
  assert.notDeepEqual(pacedUnread({ paced: true, belowFloor: true, remaining: 10 }, { others: false }), []);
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
