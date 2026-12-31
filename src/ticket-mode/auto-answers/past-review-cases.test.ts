import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { PostedAsk } from "./past-cases.types.ts";
import { reviewCasesOf } from "./past-review-cases.ts";
import type { ReviewReads } from "./past-review-cases.types.ts";

const DECISION = "The parser reads only the first line of a file";
const VERDICT = `needs a decision\n> "${DECISION}"\nReading 1 (hold the plan): read one line.\nReading 2 (accept the departure): read every line.\nI recommend Reading 2.`;
const ASKED_AT = Date.parse("2026-12-01T00:00:00Z");

const urlOf = (key: string) => `https://github.com/o/r/pull/${key.slice(4)}`;
const askOn = (ticket: string, at = ASKED_AT): PostedAsk => ({ ticket, url: urlOf(ticket), at, verdict: VERDICT });
const sessionOn = (key: string) => ({ key, ask: `needs a decision on ${urlOf(key)}`, at: ASKED_AT + 2000, result: `accept it on ${key}`, answeredAt: ASKED_AT + 3000 });

test("HEY-622: a reviewer's ask is replayed with its plan's decisions, the person's answer and what stood then, one case for a question asked twice", async () => {
  const { cases, left } = await casesFor([askOn("HEY-1"), askOn("HEY-1", ASKED_AT + 1000)]);
  assert.deepEqual(left, []);
  assert.deepEqual(cases, [{
    kind: "review", ticket: "HEY-1", askedAt: "2026-12-01T00:00:00.000Z", url: urlOf("HEY-1"), verdict: VERDICT, planDecisions: `## Key decisions\n\n- ${DECISION}`, personAnswer: "accept it on HEY-1",
    description: "Do it then.",
    sources: [{ label: "the reviewer's verdict", url: urlOf("HEY-1"), text: VERDICT }, { label: "the pull request's description", url: urlOf("HEY-1"), text: "What it found." }, { label: "the ticket", text: "t" }],
  }]);
});

test("HEY-622: an ask whose plan, ticket, answer or sources cannot be read is left out with why, and the others stay", async () => {
  const { cases, left } = await casesFor(["HEY-1", "HEY-2", "HEY-3", "HEY-4", "HEY-5", "HEY-6"].map((key) => askOn(key)));
  assert.deepEqual(cases.map(({ ticket }) => ticket), ["HEY-1"]);
  const noPlan = "the plan cannot be read: this host holds no readable plan file for the ticket";
  assert.deepEqual(Object.fromEntries(left.map(({ ticket, why }) => [ticket, why])), {
    "HEY-2": noPlan,
    "HEY-3": noPlan,
    "HEY-4": "the ticket cannot be read",
    "HEY-5": "no answer of a person's can be told from the ticket's Decisions or the session's queue",
    "HEY-6": "the parent ticket cannot be read",
  });
});

test("HEY-622: a pull request with a blank description gives no source for it", async () => {
  const { cases } = await casesFor([askOn("HEY-1")], { pullBody: () => ({ body: " \n", edits: [] }) });
  assert.deepEqual(cases[0].sources.map(({ label }) => label), ["the reviewer's verdict", "the ticket"]);
});

test("HEY-622: the pull request's description is the one that stood when the reviewer asked, not the one now", async () => {
  const edits = [{ at: ASKED_AT - 2000, body: "First draft." }, { at: ASKED_AT - 1000, body: "As it read then." }, { at: ASKED_AT + 1000, body: "Rewritten since." }];
  const { cases } = await casesFor([askOn("HEY-1")], { pullBody: () => ({ body: "Rewritten since.", edits }) });
  assert.equal(cases[0].sources[1].text, "As it read then.");
});

/** `reviewCasesOf` over `asks`, with `over` in place of the reads it names, in a state directory of its own that is removed after. */
async function casesFor(asks: readonly PostedAsk[], over: Partial<ReviewReads> = {}) {
  const stateDirectory = mkdtempSync(join(tmpdir(), "past-review-cases-"));
  try {
    return await casesOver(stateDirectory, asks, over);
  } finally {
    rmSync(stateDirectory, { recursive: true, force: true });
  }
}

async function casesOver(stateDirectory: string, asks: readonly PostedAsk[], over: Partial<ReviewReads>) {
  const reads = { ...readsOver(stateDirectory), ...over };
  layPlans(reads);
  return reviewCasesOf(asks, reads);
}

/** The collector's reads over `stateDirectory`: HEY-4 has no ticket, HEY-5 no answer and HEY-6 sources that cannot be read. */
function readsOver(stateDirectory: string): ReviewReads {
  return {
    context: { settings: { stateDir: stateDirectory, plan: "-plan-" } } as PoolContext,
    sessions: ["HEY-1", "HEY-2", "HEY-3", "HEY-4", "HEY-6"].map((key) => sessionOn(key)),
    ticketOf: async (key) => (key === "HEY-4" ? null : ({ key, description: "Do it." } as Ticket)),
    sourcesThen: async ({ ticket }) => (ticket === "HEY-6" ? { left: "the parent ticket cannot be read" } : { description: "Do it then.", sources: [{ label: "the ticket", text: "t" }] }),
    pullBody: () => ({ body: "What it found.", edits: [] }),
  };
}

/** A plan under `context` for each ticket but HEY-2, which has none, and HEY-3, whose plan folder cannot be read. */
function layPlans({ context }: ReviewReads): void {
  const paths = (key: string) => join(ticketDirectory(context.settings, key), "paths");
  for (const key of ["HEY-1", "HEY-4", "HEY-5", "HEY-6"]) {
    mkdirSync(paths(key), { recursive: true });
    writeFileSync(join(paths(key), `${key}-0001-plan-a.md`), `## Key decisions\n\n- ${DECISION}\n`);
  }
  mkdirSync(ticketDirectory(context.settings, "HEY-3"), { recursive: true });
  writeFileSync(paths("HEY-3"), "a file where the plan folder should be");
}
