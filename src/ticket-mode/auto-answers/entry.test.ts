import assert from "node:assert/strict";
import { test } from "node:test";

import { AUTOMATIC_RANK as REVIEWER_RANK, DECISION_RULE, PLAN_DECISION_RULE } from "../../../plugins/atomic-reviewer/prompt/decisions.ts";
import type { ReviewBrief } from "../../plugins/contracts/reviewer.types.ts";
import { fakeTicket } from "../../plugins/fakes/tracker.ts";
import { decliningSentence } from "../board-filing/descent/declined.ts";
import { TICKET_DECISIONS } from "../brief-text/brief-decisions.ts";
import { changeApartFromRecords, isSameApartFromRecords } from "../decisions/board-records.ts";
import { decisionsChangeSince, rereviewBrief } from "../pool-reviewers/reviewer-start-attempts/rereview-brief.ts";
import { closeDecisionOf } from "../pull-routes/pull-close-decision.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import { capPlanBriefText } from "../round-limits/cap-brief.ts";
import { cycleBriefText } from "../round-limits/cycle-brief.ts";
import { standoffPlanBriefText } from "../round-limits/standoff-brief.ts";
import { AUTOMATIC_RANK, withoutAutomaticAnswers } from "./entry.ts";

const PERSON = "## Decisions (Ann, 2026-10-20)\n\n* **Decision:** Keep it.";
const AUTOMATIC = "## Decisions (automatic answer, 2026-10-25)\n\n* **Question:** q\n* **Answer:** Close o/r#5.";

test("HEY-52: an automatic answer's section is taken out, and a person's before and after it stays", () => {
  const after = "## Decisions (Bea, 2026-10-26)\n\n* **Decision:** Keep that too.";
  assert.equal(withoutAutomaticAnswers(`Fix it.\n\n${PERSON}\n\n${AUTOMATIC}\n\n${after}`), `Fix it.\n\n${PERSON}\n\n${after}`);
  assert.equal(withoutAutomaticAnswers(`Fix it.\n\n${PERSON}\n`), `Fix it.\n\n${PERSON}\n`, "none: as it is");
  const fenced = `\`\`\`md\n${AUTOMATIC}\n\`\`\``;
  assert.equal(withoutAutomaticAnswers(fenced), fenced, "an example in a fence is no entry");
});

test("HEY-52: an automatic answer closes no pull request, which takes a person's decision", () => {
  const pull = { repository: "o/r", number: 5, url: "https://github.com/o/r/pull/5" };
  assert.equal(closeDecisionOf(AUTOMATIC, pull), null);
  assert.equal(closeDecisionOf("## Decisions (Ann, 2026-10-20)\n\n* **Decision:** Close o/r#5.", pull), "* **Decision:** Close o/r#5.");
});

test("HEY-52: the worker, the planner and the reviewer are told an automatic entry ranks below a person's", () => {
  assert.match(AUTOMATIC_RANK, /binds like a decision of the plan, and any entry of a person outranks it, whichever is newer/);
  assert.equal(REVIEWER_RANK, AUTOMATIC_RANK);
  for (const rule of [TICKET_DECISIONS, DECISION_RULE, PLAN_DECISION_RULE]) assert.ok(rule.includes(AUTOMATIC_RANK));
});

test("HEY-52: an automatic answer is no change of the Decisions: it answers no review, makes no plan stale and starts no round", () => {
  const before = `Fix it.\n\n${PERSON}\n`;
  const after = `Fix it.\n\n${PERSON}\n\n${AUTOMATIC}\n`;
  assert.equal(changeApartFromRecords(before, after, []), null);
  assert.equal(isSameApartFromRecords(before, after, []), true);
  assert.notEqual(changeApartFromRecords(before, `${after}\n## Decisions (Bea, 2026-10-26)\n\n* **Decision:** Keep that too.\n`, []), null, "a person's after it still is");
});

test("HEY-52: the look a re-review compares with sees no answer in an automatic entry", () => {
  const look = { decisions: PERSON } as Look;
  const held = { ticket: { description: `${PERSON}\n\n${AUTOMATIC}` } } as Entry;
  assert.deepEqual(decisionsChangeSince(look, held), []);
});

test("HEY-52: an automatic answer declines no finding", () => {
  const finding = { title: "A flaky test", description: "The flaky tests fail." };
  const declining = "No further ticket is needed for flaky tests.";
  assert.equal(decliningSentence(`## Decisions (automatic answer, 2026-10-25)\n\n* **Answer:** ${declining}`, finding), null);
  assert.notEqual(decliningSentence(`## Decisions (Ann, 2026-10-25)\n\n* **Decision:** ${declining}`, finding), null);
});

test("HEY-52: the deciding agent's three briefs say how an automatic entry ranks", () => {
  const ticket = fakeTicket("NBF-1");
  const folders = { ticket, folder: "/work", ticketDir: "/ticket", planDir: "/ticket/plan", pathsDirectory: "/ticket/paths", planNames: [], prs: [], feedback: "the review" };
  const briefs = [
    standoffPlanBriefText(folders),
    capPlanBriefText({ ...folders, facts: { rounds: [], blockers: [], asked: 1 } }),
    cycleBriefText({ seat: ticket, ticketDir: "/ticket", facts: { sentence: "They wait.", edges: [], tickets: [] } }),
  ];
  for (const brief of briefs) assert.ok(brief.includes(AUTOMATIC_RANK));
});

test("HEY-52: an automatic entry supports no claim that a person decided something", () => {
  const url = "https://linear.app/x/issue/A11-2";
  const claim = { author: "w", url: "u", text: `The chairman decided it: ${url}` };
  const answers = { replies: [claim], changed: [], decided: [], amended: [], session: [], askedDecision: false };
  const unsupportedWith = (description: string) => rereviewBrief({} as ReviewBrief, { ticket: { url, description } } as Entry, answers).rereview?.unsupported;
  assert.deepEqual(unsupportedWith(AUTOMATIC), [claim.text]);
  assert.equal(unsupportedWith(PERSON), undefined, "a person's Decisions support a claim that links the ticket");
});
