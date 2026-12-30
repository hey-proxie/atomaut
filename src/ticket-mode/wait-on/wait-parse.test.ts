import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_WAITS, parseUntil, parseWaits } from "./wait-parse.ts";

const fleetJobItems = (count: number) => Array.from({ length: count }, (_, index) => ({ fleetJob: `j${index}` }));

const PULL = "https://github.com/a11ign/agent-org/pull/1872";

test("A11-245: each of the four kinds is read as the event it names", () => {
  assert.deepEqual(parseWaits([{ fleetJob: "fj-123" }, { ciRun: "a11ign/agent-org#9876" }, { pullRequest: PULL, until: "merged" }, { pullRequest: PULL, until: "reviewed" }, { ticket: "A11-243", until: "done" }]), [
    { kind: "fleetJob", id: "fj-123" }, { kind: "ciRun", repository: "a11ign/agent-org", runId: 9876 },
    { kind: "pullRequest", url: PULL, until: "merged" }, { kind: "pullRequest", url: PULL, until: "reviewed" }, { kind: "ticket", key: "A11-243", until: "done" },
  ]);
});

test("A11-245: a run ID is read exactly, never rounded to another run", () => {
  assert.deepEqual(parseWaits([{ ciRun: "o/r#123456789012345" }]), [{ kind: "ciRun", repository: "o/r", runId: 123_456_789_012_345 }]);
});

test("A11-245: a repeated item is dropped, and the order written is kept", () => {
  assert.deepEqual(parseWaits([{ fleetJob: "b" }, { fleetJob: "a" }, { fleetJob: "b" }]), [{ kind: "fleetJob", id: "b" }, { kind: "fleetJob", id: "a" }]);
});

test("A11-245: a pull request is one item per thing waited for, so merged and reviewed on the same address are two", () => {
  assert.equal((parseWaits([{ pullRequest: PULL, until: "merged" }, { pullRequest: PULL, until: "reviewed" }]) as unknown[]).length, 2);
});

test("A11-245: a list of 1 to 40 items is accepted, and nothing else is", () => {
  assert.equal(typeof parseWaits([]), "string");
  assert.match(parseWaits([]) as string, /at least one/);
  const accepted = parseWaits(fleetJobItems(MAX_WAITS));
  assert.equal(Array.isArray(accepted), true);
  assert.match(parseWaits(fleetJobItems(MAX_WAITS + 1)) as string, /up to 40/);
  assert.equal((parseWaits(Array.from({ length: 32 }, (_, index) => ({ fleetJob: `j${index}` }))) as unknown[]).length, 32, "the jobs of one comparison (HEY-401)");
  assert.match(parseWaits("two capture shells") as string, /needs a list of events.*you wrote "two capture shells"/);
  assert.match(parseWaits({ fleetJob: "a" }) as string, /you wrote an object/);
  assert.match(parseWaits(undefined) as string, /you wrote nothing/);
});

test("A11-245: an item with no subject, two subjects or a stranger's key is refused by name", () => {
  assert.match(parseWaits([{}]) as string, /waitingOn\[0\] needs exactly one of fleetJob, ciRun, pullRequest, ticket, session, fleetLease, fleet, fleetBoxes, file, you wrote no keys/);
  assert.match(parseWaits([{ fleetJob: "a", ciRun: "o/r#1" }]) as string, /you wrote fleetJob and ciRun/);
  assert.match(parseWaits([{ job: "a" }]) as string, /you wrote job/);
  assert.match(parseWaits([{ fleetJob: "ok" }, "fj-1"]) as string, /waitingOn\[1\] needs an object.*you wrote "fj-1"/);
  assert.match(parseWaits([{ fleetJob: "a", reason: "x" }]) as string, /waitingOn\[0\] \(fleetJob\) has reason, which it does not take/);
});

test("A11-245: until is required on a pull request and a ticket, and refused on the other two", () => {
  assert.match(parseWaits([{ pullRequest: PULL }]) as string, /pullRequest needs until: one of merged or reviewed, you wrote nothing/);
  assert.match(parseWaits([{ pullRequest: PULL, until: "closed" }]) as string, /you wrote "closed"/);
  assert.match(parseWaits([{ ticket: "A11-1" }]) as string, /ticket needs until: one of done or opened or merged, you wrote nothing/);
  assert.match(parseWaits([{ ticket: "A11-1", until: "reviewed" }]) as string, /ticket needs until: one of done or opened or merged, you wrote "reviewed"/);
  assert.match(parseWaits([{ fleetJob: "a", until: "done" }]) as string, /has until, which it does not take; until goes only with pullRequest and ticket/);
  assert.match(parseWaits([{ ciRun: "o/r#1", until: "done" }]) as string, /has until, which it does not take/);
});

test("A11-245: a value of the wrong shape for its kind is refused by name", () => {
  for (const [item, pattern] of [
    [{ fleetJob: "" }, /fleetJob needs a job ID/], [{ fleetJob: "has space" }, /fleetJob needs a job ID/], [{ fleetJob: "-h" }, /fleetJob needs a job ID/], [{ fleetJob: "x".repeat(65) }, /fleetJob needs a job ID/], [{ fleetJob: 12 }, /fleetJob needs a string, you wrote a number/],
    [{ ciRun: "a11ign/agent-org" }, /ciRun needs <owner>\/<repo>#<run id>/], [{ ciRun: "9876" }, /ciRun needs/], [{ ciRun: "o/r#abc" }, /ciRun needs/], [{ ciRun: "o/r#1234567890123456" }, /ciRun needs/], [{ ciRun: "o/r#999999999999999999" }, /ciRun needs/], [{ ciRun: "o/r#0" }, /ciRun needs/],
    [{ pullRequest: "https://example.com/o/r/pull/1", until: "merged" }, /pullRequest needs a GitHub pull request address/], [{ pullRequest: "https://github.com/o/r/issues/1", until: "merged" }, /pullRequest needs a GitHub/],
    [{ ticket: "a11", until: "done" }, /ticket needs a ticket key/], [{ ticket: "A11-x", until: "done" }, /ticket needs a ticket key/],
  ] as const) assert.match(parseWaits([item]) as string, pattern, JSON.stringify(item));
});

test("A11-245: a long string a worker wrote is cut in the refusal that names it", () => {
  assert.ok((parseWaits([{ fleetJob: "x ".repeat(200) }]) as string).length < 300);
});

test("A11-245: until is an ISO time, read as UTC when it names no zone", () => {
  assert.equal(parseUntil("2026-10-25T12:00:00Z"), Date.UTC(2026, 9, 25, 12));
  assert.equal(parseUntil("2026-10-25T12:00:00"), Date.UTC(2026, 9, 25, 12));
  assert.equal(parseUntil("2026-10-25T12:00"), Date.UTC(2026, 9, 25, 12));
  assert.equal(parseUntil("2026-10-25T14:00:00+02:00"), Date.UTC(2026, 9, 25, 12));
  assert.equal(parseUntil("2026-10-25T12:00:00.500Z"), Date.UTC(2026, 9, 25, 12, 0, 0, 500));
});

test("A11-245: until that is not a time the board can read is refused by name", () => {
  for (const value of ["tomorrow", "2026-10-25", "in 3 hours", "", 1_800_000_000, null, undefined, "2026-13-45T25:61:00Z", "2026-02-31T10:00:00Z", "2026-04-31T10:00:00", ["2026-10-25T12:00:00Z"]]) {
    assert.match(parseUntil(value) as string, /^until needs an ISO time such as 2026-10-25T12:00:00Z, you wrote /, String(value));
  }
});

test("A11-460: a session item may name the escalation id it needs, trimmed, as a string; no other subject takes one", () => {
  assert.deepEqual(parseWaits([{ session: "run it", escalation: " access " }]), [{ kind: "session", ask: "run it", escalation: "access" }]);
  assert.deepEqual(parseWaits([{ session: "run it" }]), [{ kind: "session", ask: "run it" }], "no id is still read: the Stop hook, not the parse, refuses it");
  assert.equal(parseWaits([{ session: "run it", escalation: 7 }]), "waitingOn[0] session escalation needs the id of an item of the escalation list, a string, you wrote a number");
  assert.equal(parseWaits([{ session: "run it", escalation: "" }]), "waitingOn[0] session escalation needs the id of an item of the escalation list, a string, you wrote an empty string");
  assert.match(parseWaits([{ fleetJob: "fj-1", escalation: "access" }]) as string, /^waitingOn\[0\] \(fleetJob\) has escalation, which it does not take/);
});

test("HEY-404: a session item may say it does not concern the pull request; only false is kept, and a value that is not a boolean is refused by name", () => {
  assert.deepEqual(parseWaits([{ session: "run it", holdsMerge: false }]), [{ kind: "session", ask: "run it", holdsMerge: false }]);
  assert.deepEqual(parseWaits([{ session: "run it", holdsMerge: true, escalation: "access" }]), [{ kind: "session", ask: "run it", escalation: "access" }]);
  assert.equal(parseWaits([{ session: "run it", holdsMerge: "no" }]), "waitingOn[0] session holdsMerge needs true or false, you wrote \"no\"");
});

test("A11-275: a session item is read as the ask it names, trimmed, and an empty, overlong, non-string or until-bearing one is refused by name", () => {
  const ask = "On the person's Mac run `atomaut update`; a pass prints the new version";
  assert.deepEqual(parseWaits([{ session: `  ${ask}\n` }]), [{ kind: "session", ask }]);
  assert.deepEqual(parseWaits([{ session: ask }, { session: ask }]), [{ kind: "session", ask }], "the same ask twice is one item");
  assert.deepEqual(parseWaits([{ session: "x".repeat(1000) }]), [{ kind: "session", ask: "x".repeat(1000) }], "1,000 characters is the longest");
  assert.equal(parseWaits([{ session: "" }]), "waitingOn[0] session needs the exact ask for the person's session, you wrote an empty string");
  assert.equal(parseWaits([{ session: "  \n " }]), "waitingOn[0] session needs the exact ask for the person's session, you wrote an empty string");
  assert.equal(parseWaits([{ session: "x".repeat(1001) }]), "waitingOn[0] session takes an ask of up to 1000 characters, you wrote 1001");
  assert.equal(parseWaits([{ session: 7 }]), "waitingOn[0] session needs a string, you wrote a number");
  assert.match(parseWaits([{ session: ask, until: "done" }]) as string, /^waitingOn\[0\] \(session\) has until, which it does not take; until goes only with pullRequest and ticket$/);
});

test("HEY-248: a fleet lease and a free fleet are read as the events they name", () => {
  assert.deepEqual(parseWaits([{ fleetLease: "A11-794" }, { fleetLease: " fleet-jobs:fj-1 " }, { fleet: "free" }, { fleet: "free" }]), [
    { kind: "fleetLease", name: "A11-794" }, { kind: "fleetLease", name: "fleet-jobs:fj-1" }, { kind: "fleetFree" },
  ]);
});

test("HEY-248: until on a lease item, an empty name, a long name and a fleet that is not free are refused by name", () => {
  assert.match(parseWaits([{ fleetLease: "A11-794", until: "done" }]) as string, /waitingOn\[0\] \(fleetLease\) has until, which it does not take/);
  assert.match(parseWaits([{ fleet: "free", until: "done" }]) as string, /waitingOn\[0\] \(fleet\) has until, which it does not take/);
  assert.match(parseWaits([{ fleetLease: "  " }]) as string, /fleetLease needs the holder or the label of a lease.*you wrote an empty string/);
  assert.match(parseWaits([{ fleetLease: "x".repeat(201) }]) as string, /fleetLease takes a name of up to 200 characters, you wrote 201/);
  assert.match(parseWaits([{ fleet: "busy" }]) as string, /waitingOn\[0\] fleet needs "free", you wrote "busy"/);
  assert.match(parseWaits([{ fleet: 1 }]) as string, /fleet needs a string, you wrote a number/);
});

test("HEY-264: a ciRun item takes a job or an artifact, trimmed, and the two are items of their own", () => {
  const parsed = parseWaits([{ ciRun: "o/r#9" }, { ciRun: "o/r#9", job: " build " }, { ciRun: "o/r#9", artifact: "keep" }, { ciRun: "o/r#9", job: "build" }]);
  assert.deepEqual(parsed, [{ kind: "ciRun", repository: "o/r", runId: 9 }, { kind: "ciRun", repository: "o/r", runId: 9, job: "build" }, { kind: "ciRun", repository: "o/r", runId: 9, artifact: "keep" }]);
});

test("HEY-264: a ciRun item's job or artifact is refused when it is not one name", () => {
  const refusal = (item: Record<string, unknown>) => parseWaits([{ ciRun: "o/r#9", ...item }]);
  assert.equal(refusal({ job: "a", artifact: "b" }), "waitingOn[0] ciRun takes a job or an artifact, not both");
  assert.equal(refusal({ job: "  " }), "waitingOn[0] ciRun job needs a name, you wrote an empty string");
  assert.equal(refusal({ artifact: 3 }), "waitingOn[0] ciRun artifact needs a name, you wrote a number");
  assert.equal(refusal({ artifact: "a".repeat(301) }), "waitingOn[0] ciRun artifact takes a name of up to 300 characters, you wrote 301");
  assert.match(String(parseWaits([{ ticket: "A-1", until: "done", job: "a" }])), /has job, which it does not take/);
});

test("HEY-532: fleetBoxes is a number of boxes or their names, one item in a wait", () => {
  assert.deepEqual(parseWaits([{ fleetBoxes: 1 }]), [{ kind: "fleetFree", boxes: 1 }]);
  assert.deepEqual(parseWaits([{ fleetBoxes: [" a11y-worker-7 ", "a11y-worker-9"] }]), [{ kind: "fleetFree", boxes: ["a11y-worker-7", "a11y-worker-9"] }]);
  assert.deepEqual(parseWaits([{ fleetBoxes: 2 }, { fleetBoxes: 2 }, { fleet: "free" }]), [{ kind: "fleetFree", boxes: 2 }, { kind: "fleetFree" }]);
  for (const value of [0, 1.5, -1, "1", [], null]) assert.match(parseWaits([{ fleetBoxes: value }]) as string, /fleetBoxes needs a whole number of boxes from 1, or a list of box names/, JSON.stringify(value));
  assert.match(parseWaits([{ fleetBoxes: 0 }]) as string, /you wrote 0$/);
  for (const names of [[""], [1], ["x".repeat(201)]]) assert.match(parseWaits([{ fleetBoxes: names }]) as string, /needs box names of 1 to 200 characters/);
  assert.match(parseWaits([{ fleetBoxes: ["a", "a "] }]) as string, /names a box more than once/);
  assert.match(parseWaits([{ fleetBoxes: 1 }, { fleetBoxes: ["a"] }]) as string, /takes one fleetBoxes item/);
  assert.match(parseWaits([{ fleetBoxes: 1, until: "done" }]) as string, /has until, which it does not take/);
});

test("HEY-557: a ticket item waits for the ticket done, or a pull request of it opened or merged", () => {
  assert.deepEqual(parseWaits([{ ticket: "A11-1", until: "opened" }, { ticket: "A11-2", until: "merged" }]), [{ kind: "ticket", key: "A11-1", until: "opened" }, { kind: "ticket", key: "A11-2", until: "merged" }]);
});

test("HEY-557: of two items on one ticket, done wins, then merged, then opened, whatever their order and the key's case", () => {
  for (const [untils, won] of [[["opened", "done"], "done"], [["done", "merged"], "done"], [["opened", "merged"], "merged"], [["merged", "opened"], "merged"]] as const) {
    const waits = parseWaits(untils.map((until, index) => ({ ticket: index === 0 ? "a11-1" : "A11-1", until })));
    assert.deepEqual(typeof waits === "string" ? waits : waits.map((wait) => wait.kind === "ticket" && wait.until), [won], untils.join(", "));
  }
});

test("HEY-557: one ticket written twice for the same event is one item, not none", () => {
  for (const until of ["done", "merged", "opened"]) assert.deepEqual(parseWaits([{ ticket: "A11-1", until }, { ticket: "a11-1", until }]), [{ kind: "ticket", key: "A11-1", until }]);
});
