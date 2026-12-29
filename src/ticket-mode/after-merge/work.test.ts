import assert from "node:assert/strict";
import { test } from "node:test";

import type { CheckRecord, ChecksFile } from "./checks.ts";
import { EVIDENCE_CHARS } from "./checks.ts";
import { awaitingWork, endWorkWithNothingToFile, forgetWorkRequests, openWorkTitles, recordWorkRequest, recordWorkTickets, sendToWork, settleWork, shareWork, unfiledWork, WORK_TITLE_CHARS, workRequest, workTitleOf } from "./work.ts";
import type { WaitingGiven } from "./work.types.ts";

const TITLE = "Record the start page twice";

const check = (id: string, over: Partial<CheckRecord> = {}): CheckRecord =>
  ({ id, key: id.split("#", 1)[0], url: null, line: "Two recordings show no blank frame.", owner: null, runner: "agent", evidence: "the two recordings", listedAt: 1, state: "open", ...over });
const waiting = (id: string, { work = {}, ...over }: WaitingGiven = {}): CheckRecord =>
  check(id, { runner: "ticket", work: { title: TITLE, from: "plan", ...work }, ...over });
const fileOf = (...checks: CheckRecord[]): ChecksFile => ({ checks: Object.fromEntries(checks.map((one) => [one.id, one])) });

test("HEY-470: a work title is one line of at most 80 characters", () => {
  assert.equal(workTitleOf(`  ${TITLE} `), TITLE);
  assert.equal(workTitleOf("x".repeat(WORK_TITLE_CHARS)), "x".repeat(WORK_TITLE_CHARS));
  for (const bad of [undefined, 3, "", "  ", "a\nb", "a\rb", "x".repeat(WORK_TITLE_CHARS + 1)]) assert.equal(workTitleOf(bad), null, JSON.stringify(bad));
});

test("HEY-470: a check sent to work waits on a ticket, keeps its tries and drops what it was parked on", () => {
  const parked = check("A-1#1", { verifier: { run: "c1", tries: 1 }, needs: { capability: "x", why: "y" }, waitingFor: "run" });
  const sent = sendToWork(fileOf(parked), "A-1#1", { title: TITLE, why: "no recording yet", now: 9 }).checks["A-1#1"];
  assert.deepEqual([sent.runner, sent.work, sent.verifier, sent.needs, sent.waitingFor], ["ticket", { title: TITLE, why: "no recording yet", from: "verifier" }, { run: null, tries: 1 }, undefined, undefined]);
  const closed = fileOf(check("A-1#1", { state: "passed" }));
  assert.equal(sendToWork(closed, "A-1#1", { title: TITLE, why: "w", now: 9 }), closed, "a closed check is left as it was");
});

test("HEY-470: a check whose work was done once closes failed instead of asking for more", () => {
  const again = check("A-1#1", { work: { title: TITLE, from: "plan", doneBy: "A-2" } });
  const after = sendToWork(fileOf(again), "A-1#1", { title: "Other", why: "still no recording", now: 9 }).checks["A-1#1"];
  assert.deepEqual([after.state, after.closedBy, after.result, after.closedAt], ["failed", "board", "still needs work after A-2: still no recording", 9]);
});

test("HEY-470: open checks with one title, differing in case, are one group; a later one takes the request and tickets recorded", () => {
  const file = fileOf(waiting("A-1#1"), waiting("B-1#1", { work: { title: TITLE.toUpperCase() } }), waiting("C-1#1", { work: { title: "Other work" } }));
  assert.deepEqual(unfiledWork(file).map((group) => group.map(({ id }) => id)), [["A-1#1", "B-1#1"], ["C-1#1"]]);
  assert.deepEqual(openWorkTitles(file).length, 2);
  const asked = recordWorkRequest(file, ["A-1#1", "B-1#1"], "f1");
  assert.deepEqual(Object.values(asked.checks).map(({ work }) => work?.request), ["f1", "f1", undefined]);
  const filed = recordWorkTickets(asked, new Map([["f1", ["N-1"]]]));
  const joined = shareWork({ checks: { ...filed.checks, "D-1#1": waiting("D-1#1") } });
  assert.deepEqual([joined.checks["D-1#1"].work?.request, joined.checks["D-1#1"].work?.tickets], ["f1", ["N-1"]]);
  assert.equal(joined.checks["C-1#1"].work?.request, undefined, "another title takes nothing");
  assert.deepEqual(unfiledWork(joined).map((group) => group.map(({ id }) => id)), [["C-1#1"]]);
});

test("HEY-470: a check that is closed shares nothing and waits on nothing", () => {
  const closed = waiting("A-1#1", { work: { request: "f1", tickets: ["N-1"] }, state: "superseded" });
  const file = shareWork(fileOf(closed, waiting("B-1#1")));
  assert.equal(file.checks["B-1#1"].work?.request, undefined);
  assert.deepEqual(awaitingWork(file).map(({ id }) => id), ["B-1#1"]);
});

test("HEY-470: a request that left the board with no ticket is forgotten; one with tickets is kept", () => {
  const file = forgetWorkRequests(fileOf(waiting("A-1#1", { work: { request: "f1" } }), waiting("B-1#1", { work: { request: "f2", tickets: ["N-1"] } })), new Set(["f1", "f2"]));
  assert.deepEqual([file.checks["A-1#1"].work, file.checks["B-1#1"].work?.request], [{ title: TITLE, from: "plan" }, "f2"]);
});

const settled = (states: Record<string, string>, tickets: string[] = ["N-1", "N-2"]) =>
  settleWork(fileOf(waiting("A-1#1", { work: { request: "f1", tickets }, verifier: { run: null, tries: 2 } })), new Map(Object.entries(states)), 9).checks["A-1#1"];

test("HEY-470: a ticket still open, or one the tracker does not name, keeps the check waiting", () => {
  assert.equal(settled({ "N-1": "completed", "N-2": "started" }).runner, "ticket");
  assert.equal(settled({ "N-1": "completed" }).runner, "ticket");
});

test("HEY-470: with every ticket ended and one completed, the check goes back to a verifier run with fresh tries", () => {
  const back = settled({ "N-1": "canceled", "N-2": "completed" });
  assert.deepEqual([back.state, back.runner, back.work?.doneBy, back.verifier], ["open", "agent", "N-2", { run: null, tries: 0 }]);
});

test("HEY-470: with every ticket canceled or duplicate the board closes the check superseded, naming them", () => {
  const off = settled({ "N-1": "canceled", "N-2": "duplicate" });
  assert.deepEqual([off.state, off.closedBy, off.result], ["superseded", "board", "the work it needed was called off: N-1, N-2"]);
  assert.equal(settled({}, []).runner, "ticket", "no ticket is no ending");
});

test("HEY-470: the work's request carries each check's line, evidence and what was missing, and is no failure's follow-up", () => {
  const group = awaitingWork(fileOf(waiting("A-1#1"), waiting("B-1#1", { work: { why: "no recording yet", from: "verifier" }, evidence: undefined, line: "Another line." })));
  const text = workRequest(group);
  assert.ok(text.startsWith(`Work an After-merge check needs: ${TITLE}.\n`));
  for (const words of ["Write exactly one ticket.", "- A-1#1: Two recordings show no blank frame.\n  Evidence: the two recordings", "- B-1#1: Another line.\n  What the verifier said was missing: no recording yet", "Related: A-1.", "Related: B-1."]) assert.ok(text.includes(words), words);
  assert.ok(!text.startsWith("Follow-up to"));
});

test("HEY-470: only an open `ticket` check waits on work, and an unknown check is not sent to any", () => {
  const back = check("A-1#1", { runner: "agent", work: { title: TITLE, from: "plan", doneBy: "N-1" } });
  const bare = check("B-1#1", { runner: "ticket" });
  const file = fileOf(back, bare);
  assert.deepEqual(awaitingWork(file), []);
  assert.equal(sendToWork(file, "Z-1#1", { title: TITLE, why: "w", now: 9 }), file);
  const untried = fileOf(check("C-1#1"));
  assert.equal(sendToWork(untried, "C-1#1", { title: TITLE, why: "w", now: 9 }).checks["C-1#1"].verifier?.tries, 0);
});

test("HEY-470: a check that shares or finishes work keeps its title, and the board's close says when and no longer than the record keeps", () => {
  const both = fileOf(waiting("A-1#1", { work: { request: "f1", tickets: ["N-1"] } }), waiting("B-1#1", { listedAt: 2 }));
  const shared = shareWork(both).checks["B-1#1"].work;
  assert.deepEqual([shared?.title, shared?.from, shared?.request, shared?.tickets], [TITLE, "plan", "f1", ["N-1"]]);
  const filed = fileOf(waiting("A-1#1", { work: { tickets: ["N-1"] } }));
  const done = settleWork(filed, new Map([["N-1", "completed"]]), 9).checks["A-1#1"];
  assert.deepEqual([done.work?.title, done.work?.doneBy], [TITLE, "N-1"]);
  assert.equal(settleWork(filed, new Map([["N-1", "canceled"]]), 9).checks["A-1#1"].closedAt, 9);
  const long = sendToWork(fileOf(check("A-1#1", { work: { title: TITLE, from: "plan", doneBy: "A-2" } })), "A-1#1", { title: TITLE, why: "y".repeat(400), now: 9 }).checks["A-1#1"];
  assert.deepEqual([long.state, long.closedAt, long.result?.length], ["failed", 9, EVIDENCE_CHARS]);
});

test("HEY-470: a check with no ticket yet is not settled, and one that filed its own request keeps it", () => {
  const unfiled = fileOf(waiting("A-1#1"));
  assert.equal(settleWork(unfiled, new Map(), 9), unfiled);
  const own = fileOf(waiting("A-1#1", { work: { request: "f1" } }), waiting("B-1#1", { listedAt: 2, work: { request: "f2" } }));
  assert.equal(shareWork(own), own);
});

test("HEY-555: a check follows the tickets a request with nothing to file named, and goes back to a verifier when it named none", () => {
  const file = fileOf(waiting("A-1#1", { work: { request: "w1" } }), waiting("B-1#1", { work: { request: "w2" } }), waiting("C-1#1", { work: { request: "w3" } }), waiting("D-1#1", { work: { request: "w1", tickets: ["N-0"] } }));
  const after = endWorkWithNothingToFile(file, new Map([["w1", { reason: "r", tickets: ["N-1"] }], ["w2", { reason: "nothing to do", tickets: [] }]])).checks;
  assert.deepEqual([after["A-1#1"].runner, after["A-1#1"].work?.tickets], ["ticket", ["N-1"]]);
  assert.deepEqual([after["B-1#1"].runner, after["B-1#1"].work?.nothingToFile, after["B-1#1"].verifier], ["agent", "nothing to do", { run: null, tries: 0 }]);
  assert.deepEqual([after["C-1#1"], after["D-1#1"]], [file.checks["C-1#1"], file.checks["D-1#1"]]);
  const again = sendToWork({ checks: after }, "B-1#1", { title: "Other", why: "still none", now: 9 }).checks["B-1#1"];
  assert.deepEqual([again.state, again.result], ["failed", "still needs work after a request that found nothing to file: still none"]);
});
