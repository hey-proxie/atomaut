import assert from "node:assert/strict";
import { test } from "node:test";

import { isInPickScope } from "../ticket-picking/pick-scope.ts";
import { MAX_CREATED, parseWriterOutcome } from "./writer.ts";
import * as limits from "./writer-limits.ts";

test("A11-135: a created outcome names the keys it made, and a run that made none cannot end created", () => {
  assert.deepEqual(parseWriterOutcome('{ "kind": "created", "created": ["A11-140", "A11-141"] }'), { kind: "created", created: ["A11-140", "A11-141"] });
  assert.match(parseWriterOutcome('{ "kind": "created", "created": [] }') as string, /names no ticket/);
  assert.match(parseWriterOutcome('{ "kind": "created" }') as string, /names no ticket/);
});

test("A11-135: a key that is not a ticket key is refused by name, and an outcome of any other kind is refused", () => {
  assert.match(parseWriterOutcome('{ "kind": "created", "created": ["not a key"] }') as string, /"not a key", which is not a ticket key/);
  assert.match(parseWriterOutcome('{ "kind": "created", "created": "A11-140" }') as string, /is not a list of ticket keys/);
  assert.match(parseWriterOutcome('{ "kind": "drafted" }') as string, /cannot end on/);
  assert.match(parseWriterOutcome("not json") as string, /not valid JSON/);
  assert.match(parseWriterOutcome('{ "reason": "x" }') as string, /names no kind/);
});

test("A11-135: a needs-human outcome gives its reason, and keeps any ticket it made before it stopped", () => {
  assert.deepEqual(parseWriterOutcome('{ "kind": "needs-human", "reason": "no team", "created": ["A11-140"] }'),
    { kind: "needs-human", reason: "no team", created: ["A11-140"] });
  assert.deepEqual(parseWriterOutcome('{ "kind": "needs-human", "reason": "no team" }'), { kind: "needs-human", reason: "no team", created: [] });
  assert.match(parseWriterOutcome('{ "kind": "needs-human", "reason": " " }') as string, /gives no reason/);
});

test("A11-135: Pick lists a created ticket when it is assigned, in the team or project Pick names, and not otherwise", () => {
  const ticket = { team: "NBF", project: "Board" };
  assert.equal(isInPickScope("assigned", { team: "OTHER", project: null }), true);
  assert.equal(isInPickScope({ team: "NBF" }, ticket), true);
  assert.equal(isInPickScope({ team: "A11" }, ticket), false);
  assert.equal(isInPickScope({ project: "Board" }, ticket), true);
  assert.equal(isInPickScope({ project: "Other" }, ticket), false);
});

test("A11-134: a decided outcome names the ticket it answered, and one that names no ticket key is refused", () => {
  assert.deepEqual(parseWriterOutcome('{ "kind": "decided", "ticket": "NBF-7" }'), { kind: "decided", ticket: "NBF-7", created: [] });
  assert.match(parseWriterOutcome('{ "kind": "decided", "ticket": "seven" }') as string, /names no ticket key, such as A11-12/);
});

test("A11-199: the limits are defined once, in a module free of Node, and the writer re-exports the run's", () => {
  assert.deepEqual([limits.WRITER_REQUEST_CHARS, limits.MAX_CREATED], [8000, 25]);
  assert.equal(MAX_CREATED, limits.MAX_CREATED);
});

test("A11-302: a verifier run's and a migration pass's outcomes are read by their mode, and a new-ticket run's kinds are not theirs", () => {
  assert.deepEqual(parseWriterOutcome('{ "kind": "failed", "evidence": "still 0.4.1" }', "verify"), { kind: "verified", verdict: { kind: "failed", evidence: "still 0.4.1" }, created: [] });
  assert.match(parseWriterOutcome('{ "kind": "created", "created": ["A11-1"] }', "verify") as string, /a verifier run ends on/);
  assert.deepEqual(parseWriterOutcome('{ "kind": "needs-human", "reason": "no host" }', "verify"), { kind: "needs-human", reason: "no host", created: [] });
  const migrated = parseWriterOutcome('{ "kind": "migrated", "checks": [{ "id": "A11-1#1", "runner": "agent", "evidence": "x" }] }', "migrate");
  assert.ok(typeof migrated === "object" && migrated.kind === "migrated" && migrated.entries.length === 1);
  assert.match(parseWriterOutcome('{ "kind": "migrated", "checks": [] }', "migrate") as string, /lists its checks/);
  assert.match(parseWriterOutcome('{ "kind": "migrated", "checks": [{ "id": "A11-1#1" }] }', "quick") as string, /which a new-ticket run cannot end on/);
  assert.match(parseWriterOutcome('{ "kind": "passed", "evidence": "x" }') as string, /which a new-ticket run cannot end on/);
});

test("HEY-555: a nothing-to-file outcome gives its reason, cut, and the existing tickets it names once each", () => {
  assert.deepEqual(parseWriterOutcome('{ "kind": "nothing-to-file", "reason": "fixed by HEY-416" }'), { kind: "nothing-to-file", reason: "fixed by HEY-416", tickets: [], created: [] });
  assert.deepEqual(parseWriterOutcome('{ "kind": "nothing-to-file", "reason": "r", "tickets": ["HEY-416", "HEY-416"] }', "grill"), { kind: "nothing-to-file", reason: "r", tickets: ["HEY-416"], created: [] });
  const long = JSON.stringify({ kind: "nothing-to-file", reason: "x".repeat(2001) });
  assert.deepEqual(parseWriterOutcome(long), { kind: "nothing-to-file", reason: "x".repeat(2000), tickets: [], created: [] });
});

/** Why a nothing-to-file outcome with `outcome` over a good one is refused, in `mode`. */
function refusedNothing(outcome: Record<string, unknown>, mode?: "verify" | "migrate"): string {
  const text = JSON.stringify({ kind: "nothing-to-file", reason: "r", ...outcome });
  return parseWriterOutcome(text, mode) as string;
}

test("HEY-555: a nothing-to-file outcome is read strictly", () => {
  assert.match(refusedNothing({ reason: " " }), /gives no reason/);
  assert.match(refusedNothing({ reason: undefined }), /gives no reason/);
  assert.match(refusedNothing({ tickets: ["nope"] }), /tickets are not a list of ticket keys/);
  assert.match(refusedNothing({ tickets: "HEY-416" }), /tickets are not a list of ticket keys/);
  assert.match(refusedNothing({ tickets: [416] }), /tickets are not a list of ticket keys/);
  assert.match(refusedNothing({ created: ["HEY-1"] }), /names tickets it created/);
  assert.match(refusedNothing({}, "verify"), /a verifier run ends on/);
  assert.match(refusedNothing({}, "migrate"), /a migration pass ends on "migrated"/);
});
