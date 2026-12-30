import assert from "node:assert/strict";
import { test } from "node:test";

import { SOURCES } from "./answer-fixture.ts";
import { decide, replyOf } from "./reply.ts";

/**
 * A reply as the answerer writes it: the answer, its confidence and the labels of the sources it cites, as one JSON object.
 * @param confidence how sure the answerer is
 * @param sources the labels of the sources it cites
 */
const replyText = (confidence: number, sources: readonly string[]): string => JSON.stringify({ answer: "agent-org", confidence, sources, never: null });

test("A11-438: a reply is read from a JSON object, with a fence or words around it; anything else is no reply", () => {
  assert.deepEqual(replyOf("```json\n{\"answer\": \" agent-org \", \"confidence\": 0.95, \"sources\": [\"the ticket A11-2\"], \"never\": null}\n```"), { answer: "agent-org", confidence: 0.95, sources: ["the ticket A11-2"], never: null });
  for (const bad of ["agent-org", "{\"answer\": \"\", \"confidence\": 1, \"sources\": []}", "{\"answer\": \"a\", \"confidence\": 1.5, \"sources\": []}", "{\"answer\": \"a\", \"confidence\": 1, \"sources\": \"x\"}", "{nope}", "{\"answer\": \"a\", \"confidence\": 1, \"sources\": []}", "{\"answer\": \"a\", \"confidence\": 1, \"sources\": [], \"never\": false}"]) {
    assert.equal(replyOf(bad), null, bad);
  }
});

test("A11-438: an answer at the threshold that cites a given source is answered, with that source's address; under it, or citing none, it is parked and says why", () => {
  assert.deepEqual(decide(replyText(0.9, ["the ticket A11-2", "made up"]), SOURCES, 0.9), { answered: { answer: "agent-org", confidence: 0.9, sources: [{ label: "the ticket A11-2", url: "https://linear.app/x/A11-2" }] } });
  assert.deepEqual(decide(replyText(0.95, ["agent-org's AGENTS.md"]), SOURCES, 0.9), { answered: { answer: "agent-org", confidence: 0.95, sources: [{ label: "agent-org's AGENTS.md" }] } });
  assert.deepEqual(decide(replyText(0.89, ["the ticket A11-2"]), SOURCES, 0.9), { parked: "the answerer was 89% sure, under the 90% it needs" });
  assert.deepEqual(decide(replyText(0.99, ["made up"]), SOURCES, 0.9), { parked: "the answerer cited none of the sources it was given" });
  assert.deepEqual(decide(JSON.stringify({ answer: "yes", confidence: 1, sources: ["the ticket A11-2"], never: "outward" }), SOURCES, 0.9), { parked: "the answerer says it falls on `outward`, which a person answers" });
  assert.deepEqual(decide("no idea", SOURCES, 0.9), { parked: "the answerer's reply could not be read" });
});
