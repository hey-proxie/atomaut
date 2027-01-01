import assert from "node:assert/strict";
import { test } from "node:test";

import type { Finding } from "../competition.types.ts";
import { contractedBy, findingOf, isQuoted } from "./evidence.ts";
import type { Evidence, Facts, Outcome } from "./review.types.ts";

const FULL_WIDTH_AT = "\u{FF20}";
const TASK = "sum adds\n\nThe sum of no numbers   is zero.";
const DIFF = "@@ -1 +1,2 @@\n-export const sum = (a, b) => a + b;\n+export const sum = (...numbers) =>\n+  numbers.reduce((a, b) => a + b);\n";

const claimed = (evidence: Evidence | null, of: Facts = facts()): Promise<Finding> => findingOf({ candidate: "a", summary: "wrong", evidence }, of);

/** Facts where a command ends as `outcomes` says on each tree, and what was run is listed in `ran`. */
function facts(outcomes: Readonly<Record<string, Outcome>> = {}, ran: string[] = []): Facts {
  return {
    task: TASK,
    diffOf: () => DIFF,
    checksOf: () => ({ check: true, lint: false }),
    runs: (candidate) => {
      ran.push(candidate ?? "start");
      return Promise.resolve(outcomes[candidate ?? "start"] ?? "failed");
    },
  };
}
const command: Evidence = { kind: "command", command: "node probe.mjs" };
const contract = (ticketQuote: string, diffQuote: string): Evidence => ({ kind: "contract", ticketQuote, diffQuote });

/** Whether a command with those `outcomes` proves a finding of candidate a, and the trees it ran on. */
async function proof(outcomes: Readonly<Record<string, Outcome>>): Promise<[boolean, string]> {
  const ran: string[] = [];
  const { isProven } = await claimed(command, facts(outcomes, ran));
  return [isProven, ran.join(" ")];
}

test("HEY-641: a finding without evidence is a comment", async () => {
  assert.deepEqual(await claimed(null), { candidate: "a", summary: "wrong", evidence: "none", shown: "no evidence was given", isProven: false });
});

test("HEY-641: a command proves a finding only when it fails on the candidate and passes on the starting tree or the other", async () => {
  assert.deepEqual(await proof({ start: "passed" }), [true, "a start"]);
  assert.deepEqual(await proof({ b: "passed" }), [true, "a start b"]);
  assert.deepEqual(await proof({}), [false, "a start b"]);
  assert.deepEqual(await proof({ a: "passed" }), [false, "a"]);
  assert.deepEqual(await proof({ a: "unknown", start: "passed" }), [false, "a"]);
  assert.deepEqual(await proof({ start: "unknown", b: "unknown" }), [false, "a start b"]);
  const ofB = await findingOf({ candidate: "b", summary: "wrong", evidence: command }, facts({ a: "passed" }));
  assert.deepEqual([ofB.isProven, ofB.shown], [true, "`node probe.mjs` failed on that change and passed on the other"]);
});

test("HEY-641: a check proves a finding only when it is recorded as failed on the candidate", async () => {
  const findings = await Promise.all(["lint", "check", "types", "toString"].map((check) => claimed({ kind: "check", check })));
  const proven = findings.map(({ isProven }) => isProven);
  assert.deepEqual(proven, [true, false, false, false]);
});

test("HEY-641: a contract is quoted word for word from the task and the change, and one reviewer's report of it proves nothing", async () => {
  const good = await claimed(contract("sum of no numbers is zero", "numbers.reduce((a, b) => a + b);"));
  assert.deepEqual([good.quote, good.isProven, good.shown], ["sum of no numbers is zero", false, "both quotes are there word for word"]);
  const acrossLines = await claimed(contract("sum of no numbers is zero", "(...numbers) => numbers.reduce"));
  assert.equal(acrossLines.quote, "sum of no numbers is zero");
  const withMarks = await claimed(contract("sum of no numbers is zero", "-export const sum = (a, b)"));
  assert.equal(withMarks.quote, "sum of no numbers is zero", "a quote may hold the diff's own line marks");
  const wrongTask = await claimed(contract("sum of no numbers is one", "numbers.reduce((a, b) => a + b);"));
  const wrongDiff = await claimed(contract("sum of no numbers is zero", "numbers.reduce((a, b) => a - b);"));
  assert.deepEqual([wrongTask.quote, wrongTask.shown], [undefined, "a quote is not in the task word for word"]);
  assert.deepEqual([wrongDiff.quote, wrongDiff.shown], [undefined, "a quote is not in the change word for word"]);
});

test("HEY-641: a quote too short to name anything is none, and a full-width at sign is read as the reviewer saw it", () => {
  assert.deepEqual([isQuoted("is zero.", TASK), isQuoted("is zero.   ", "it is zero."), isQuoted("has ten  chars", "it has ten\nchars")], [false, false, true]);
  assert.deepEqual([isQuoted("abcdefghij", "abcdefghij"), isQuoted("abcdefghi", "abcdefghi")], [true, false]);
  assert.equal(isQuoted(`${FULL_WIDTH_AT}types/node`, "add @types/node"), true);
});

/** The report of `reviewer` that `candidate` breaks a contract, quoting `quote`. */
const of = (reviewer: number, candidate: "a" | "b", quote?: string) => ({ reviewer, findings: [{ candidate, summary: "x", evidence: "contract" as const, shown: "", isProven: false, quote }] });

test("HEY-641: a contract blocks only when more than half of the reviewers report it of one candidate, in any round", () => {
    assert.deepEqual(contractedBy([of(1, "a", "the words")], 1), ["a"]);
  assert.deepEqual(contractedBy([of(1, "a", "the words")], 2), []);
  assert.deepEqual(contractedBy([of(1, "a", "the words"), of(1, "a", "the words")], 2), []);
  assert.deepEqual(contractedBy([of(1, "a", "the words"), of(2, "b", "the words")], 2), []);
  assert.deepEqual(contractedBy([of(1, "a", "the words"), of(2, "a", "other words")], 2), []);
  assert.deepEqual(contractedBy([of(1, "a"), of(2, "a")], 2), []);
  assert.deepEqual(contractedBy([of(2, "b", "the words"), of(3, "b", "the words")], 3), ["b"]);
});
