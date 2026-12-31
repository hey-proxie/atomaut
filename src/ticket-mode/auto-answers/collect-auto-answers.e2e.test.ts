/** The collector of the replay's set, as a process on a host of stand-ins: what only running it shows, that each read it hands the module is the right one. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ReviewCase } from "../decisions/auto-answer-replay.types.ts";
import { collectedSet, DECISION, PULL, VERDICT } from "./collect-auto-answers.test.support.ts";

test("HEY-622: the collector writes a reviewer's ask with its plan's decisions, the session's answer, and the ticket, description and docs as they stood that day", () => {
  const review = collectedSet().find((each) => each.kind === "review") as ReviewCase | undefined;
  assert.ok(review !== undefined, "the ask is in the set");
  const { ticket, url, verdict, personAnswer, planDecisions, description, sources } = review;
  assert.deepEqual({ ticket, url, verdict, personAnswer, planDecisions, description }, { ticket: "HEY-1", url: PULL, verdict: VERDICT, personAnswer: "Accept it.", planDecisions: `## Key decisions\n\n- ${DECISION}`, description: "Do it." });
  assert.deepEqual(sources.map(({ label, text }) => [label, text.trim()]), [
    ["the reviewer's verdict", VERDICT],
    ["the pull request's description", "As it read then."],
    ["the ticket HEY-1", "Do it."],
    ["demo's AGENTS.md", "Read every line."],
  ]);
});
