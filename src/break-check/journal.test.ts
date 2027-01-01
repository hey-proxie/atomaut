/** HEY-489: the settled faults a later run takes over */
import assert from "node:assert/strict";
import { appendFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { Fault, Outcome } from "./index.types.ts";
import type { JournalParts } from "./index/journal.types.ts";
import { journalName, openJournal } from "./journal.ts";

const parts: JournalParts = { root: "/r", tree: "t1", folder: "", command: ["x"], selector: null, reportName: null, links: [], memoryBytes: 1 };
const fault = (text: string): Fault => ({ file: "a.py", line: 1, words: "w", start: 0, end: 1, text });
const CAUGHT: Outcome = { kind: "caught", exit: 1 };
const KEPT = { isFresh: false };

/** What a journal of `changed` parts under `directory` holds of the fault `a`. */
async function heldOf(directory: string, changed: Partial<JournalParts> = {}): Promise<Outcome | undefined> {
  const journal = await openJournal(directory, { ...parts, ...changed }, KEPT);
  return journal.outcomeOf(fault("a"));
}

async function keepingA(directory: string): Promise<void> {
  const journal = await openJournal(directory, parts, KEPT);
  journal.keep({ fault: fault("a"), outcome: CAUGHT });
}

test("HEY-489: caught, limit and not-caught faults are kept, by their path, place and text; not-run and partial ones are tried again", async () => {
  const directory = temporaryDirectory("journal-");
  const first = await openJournal(directory, parts, KEPT);
  const outcomes: Outcome[] = [CAUGHT, { kind: "limit", limit: "time", limitMs: 3 }, { kind: "not-caught", isSkipped: false, already: { names: ["a > b"], unnamed: 1 } }, { kind: "not-run", why: "x" }, { kind: "partial", ran: 1, of: 2, isSkipped: false, unverdicted: 0, already: { names: [], unnamed: 0 } }];
  for (const [at, outcome] of outcomes.entries()) first.keep({ fault: fault(String(at)), outcome });
  const second = await openJournal(directory, parts, KEPT);
  assert.deepEqual(outcomes.map((_, at) => second.outcomeOf({ ...fault(String(at)), words: "renamed" })), [...outcomes.slice(0, 3), undefined, undefined]);
  assert.equal(second.outcomeOf({ ...fault("0"), start: 1 }), undefined);
});

test("HEY-489: a torn last line is ignored, and what is kept after it can be read", async () => {
  const directory = temporaryDirectory("journal-");
  await keepingA(directory);
  appendFileSync(join(directory, journalName(parts)), '{"fault":"torn');
  const second = await openJournal(directory, parts, KEPT);
  second.keep({ fault: fault("b"), outcome: CAUGHT });
  const third = await openJournal(directory, parts, KEPT);
  assert.deepEqual([fault("a"), fault("b")].map(third.outcomeOf), [CAUGHT, CAUGHT]);
});

test("HEY-489: a changed tree, command or folder starts afresh, as `--fresh` does; a journal a week old is removed", async () => {
  const directory = temporaryDirectory("journal-");
  await keepingA(directory);
  for (const changed of [{ tree: "t2" }, { command: ["y"] }, { folder: "f" }, { reportName: "R" }, { links: ["v"] }, { memoryBytes: 2 }, { selector: "s" }, { root: "/s" }]) {
    assert.equal(await heldOf(directory, changed), undefined, JSON.stringify(changed));
  }
  assert.deepEqual(await heldOf(directory), CAUGHT);
  await openJournal(directory, parts, { isFresh: true });
  assert.equal(await heldOf(directory), undefined, "what --fresh removed stays removed");
  const old = join(directory, "old.jsonl");
  writeFileSync(old, "");
  utimesSync(old, new Date(0), new Date(0));
  await openJournal(directory, parts, KEPT);
  assert.ok(!readdirSync(directory).includes("old.jsonl"));
});

/** The line of a journal that has `outcome` for the fault of `text`. */
const line = (text: string, outcome: object): string => `${JSON.stringify({ fault: JSON.stringify(["a.py", 0, 1, text]), outcome })}\n`;

test("HEY-671: a not-caught line that does not say what was skipped is tried again, and an older caught one is taken over", async () => {
  const directory = temporaryDirectory("journal-");
  writeFileSync(join(directory, journalName(parts)), line("old", { kind: "not-caught", isSkipped: false }) + line("a", CAUGHT));
  const journal = await openJournal(directory, parts, KEPT);
  assert.deepEqual([fault("old"), fault("a")].map(journal.outcomeOf), [undefined, CAUGHT]);
});
