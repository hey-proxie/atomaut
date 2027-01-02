import assert from "node:assert/strict";
import { test } from "node:test";

import { barredQuestion, barredText } from "./never.ts";

const AGAINST = { ticket: "Fix the toast.", sources: [] };
const barred = (text: string) => barredText(text, { what: "the question", against: AGAINST });

test("HEY-52: each group of words parks a question, and says what it is about", () => {
  const cases: readonly [string, string][] = [
    ["May we spend $5 on it?", "money or a price"],
    ["Which price does the plan show?", "money or a price"],
    ["Should I announce it in the channel?", "publishing, releasing or announcing"],
    ["Is a release due first?", "publishing, releasing or announcing"],
    ["May I drop the table?", "deleting or discarding"],
    ["Should I close the pull request?", "deleting or discarding"],
    ["Do I sign in with the bot?", "signing in, credentials or access"],
    ["Where is the token kept?", "signing in, credentials or access"],
    ["May the host have access to the other?", "signing in, credentials or access"],
    ["Which license applies?", "a licence"],
    ["Is Node pinned at 22?", "a pinned version"],
    ["Does the fleet run it?", "the fleet or its workers"],
    ["May the screenreader-worker take it?", "the fleet or its workers"],
    ["Should we move to VoiceOver?", "a screen reader stack"],
  ];
  for (const [question, about] of cases) assert.equal(barred(question), `the question is about ${about}, which a person answers`, question);
});

test("HEY-52: a contract number another ticket took, and a version alone, are no hit", () => {
  assert.equal(barred("The plan says contract version 14, which another ticket has taken. May I use 15?"), null);
  assert.equal(barred("Which repository does this change belong in?"), null);
});

test("HEY-52: a quote of a chairman's decision in any source is barred, and of an automatic entry is not", () => {
  const line = "The chairman decided the list stays sorted by name.";
  const marked = { ticket: "Fix the toast.", sources: [{ label: "the parent ticket A-1", text: `Text.\n${line}` }] };
  assert.equal(barredText(`Should it follow this: ${line}`, { what: "the answer", against: marked }), "the answer quotes a decision of a person");
  const automatic = "## Decisions (automatic answer, 2026-10-25)\n\n* **Answer:** The change belongs in agent-org for certain.";
  assert.equal(barredText("The change belongs in agent-org for certain.", { what: "the answer", against: { ticket: automatic, sources: [] } }), null);
});

test("HEY-52: an item of the escalation list bars the question before its words are read", () => {
  assert.equal(barredQuestion({ ...AGAINST, question: "Which name?", escalation: "reserved" }), "it names reserved, which always reaches a person");
  assert.equal(barredQuestion({ ...AGAINST, question: "Which name?" }), null);
});

test("HEY-52: a quote of one sentence of a long decision line is barred", () => {
  const ticket = "## Decisions (Ann, 2026-10-20)\n\n* **Decision:** Scope, as of today. The list keeps the order the tracker gives it. Nothing else changes.";
  assert.equal(barredText("May I depart from this: The list keeps the order the tracker gives it.", { what: "the question", against: { ticket, sources: [] } }), "the question quotes a decision of a person");
});

test("HEY-708: a quote of a decision as the prompt showed it, its tag made inert, is still barred", () => {
  const line = "The chairman decided the <source> element stays in the page.";
  const against = { ticket: "Fix the toast.", sources: [{ label: "the parent ticket A-1", text: line }] };
  assert.equal(barredText(line.replace("<", "&lt;"), { what: "the answer", against }), "the answer quotes a decision of a person");
});
