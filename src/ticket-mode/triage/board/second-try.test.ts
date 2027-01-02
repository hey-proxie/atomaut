/**
 * HEY-675: an unsure note is looked at once more with what would settle it, and a note put in no group can join a later one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { finding } from "../../board-filing/into-ticket/findings-board.test.support.ts";
import { MERGED_PULL, REPOSITORY, verdictOf } from "../triage.test.support.ts";
import { ACTING, acting, groupOf, HOUR, noted } from "./act.test.support.ts";
import { EVIDENCE_CHARS, evidenceFor } from "./evidence.ts";
import type { EvidenceAsk } from "./evidence.types.ts";

const UNSURE = noted(1, "The count may be off", { verdict: "unsure", settledBy: `the pull request ${MERGED_PULL}` });

/** The faked sessions' folder, keeping in `laid` what was laid out. */
const keeping = (laid: string[]) => async (input: unknown) => {
  laid.push(JSON.stringify(input));
  return { folder: "/laid-out", remove: async () => {} };
};

test("the next run judges an unsure note with the evidence it named, once, and then leaves it to the owner", async () => {
  const laid: string[] = [];
  const { sweep, clock, asked, board, record } = acting({ notes: [UNSURE], fakes: { layOut: keeping(laid) } });
  await sweep();
  clock.now += HOUR;
  await sweep();
  clock.now += 100 * HOUR;
  await sweep();
  assert.equal(asked.judged.length, 2);
  assert.doesNotMatch(laid[0], /"evidence"/);
  assert.match(laid[1], /"evidence":"acme\/app#7 is merged since 2027-01-01T10:00:00Z/);
  assert.deepEqual([board.listed(), record().verdicts.map(({ isRetried }) => isRetried)], [[UNSURE.id], [true]]);
});

test("an unsure note that names nothing the board can fetch gets no second run", async () => {
  const vague = noted(1, "The count may be off", { verdict: "unsure", settledBy: "asking the author" });
  const { sweep, clock, asked, record } = acting({ notes: [vague] });
  await sweep();
  clock.now += HOUR;
  await sweep();
  clock.now += 100 * HOUR;
  await sweep();
  assert.deepEqual([asked.judged.length, record().verdicts.map(({ isRetried }) => isRetried)], [1, [true]]);
});

test("a small note put in no group joins the group of a later run", async () => {
  const small = [1, 2, 3].map((at) => noted(at, `Word ${at} is misspelt`, { verdict: "small", importance: "low" }));
  const group = async () => ({ text: JSON.stringify({ groups: [groupOf("Words are spelt right", small.map(({ id }) => id))] }), usd: 0.5 });
  const verdicts = small.map(({ id, over }) => verdictOf(id, over));
  const { sweep, clock, board, filed } = acting({ notes: small.slice(0, 1), settings: { ...ACTING, whenIdle: true }, fakes: { group, judge: async () => ({ text: JSON.stringify(verdicts), usd: 1 }) } });
  await sweep();
  assert.deepEqual(filed(), []);
  for (const { run, title } of small.slice(1)) board.found(run, finding(title, { severity: "defect" }));
  clock.now += HOUR;
  await sweep();
  assert.deepEqual([filed().length, board.listed()], [1, []]);
});

test("a run with no new note that may become a ticket asks no grouping session over the earlier ones", async () => {
  const small = noted(1, "Word 1 is misspelt", { verdict: "small", importance: "low" });
  const unsure = noted(2, "The count may be off", { verdict: "unsure" });
  const judge = async () => ({ text: JSON.stringify([small, unsure].map(({ id, over }) => verdictOf(id, over))), usd: 1 });
  const { sweep, clock, board, asked } = acting({ notes: [small], fakes: { judge } });
  await sweep();
  board.found(unsure.run, finding(unsure.title, { severity: "defect" }));
  clock.now += HOUR;
  await sweep();
  assert.equal(asked.grouped.length, 1);
});

const ASK: EvidenceAsk = {
  repositories: [REPOSITORY], pullCommit: async () => "the commit",
  readPullMerge: async () => ({ state: "merged", mergedAt: "2027-01-01T10:00:00Z", mergeCommit: null, closedAt: null }),
  readTicket: async (key) => (key === "A11-9" ? { title: "A run", description: "It is red." } : null),
  fileAt: async (_repository, path) => (path === "src/retry.ts" ? "x".repeat(2 * EVIDENCE_CHARS) : null),
};

test("the evidence is the pull request, ticket or file named, from the board's own repositories and tracker only", async () => {
  assert.equal(await evidenceFor(ASK, MERGED_PULL), "acme/app#7 is merged since 2027-01-01T10:00:00Z.\nthe commit");
  assert.equal(await evidenceFor(ASK, "ticket A11-9 would"), "Ticket A11-9: A run\n\nIt is red.");
  const fromFile = await evidenceFor(ASK, "the file app/src/retry.ts");
  assert.equal(fromFile?.length, EVIDENCE_CHARS);
  assert.equal(await evidenceFor(ASK, "other/repo#3"), null);
  assert.equal(await evidenceFor(ASK, "ticket A11-10"), null);
});
