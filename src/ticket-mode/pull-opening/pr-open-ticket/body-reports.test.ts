import assert from "node:assert/strict";
import { test } from "node:test";

import { CI_BODY_REPORTS } from "../../../acceptance-commands/acceptance-report-and-closure.ts";
import { present } from "../../../lib/present.ts";
import { DEFAULT_KEYWORDS } from "../../../plugins/contracts/tracker-records.ts";
import type { NamedReport } from "../pr-open-ticket.types.ts";
import { KEY } from "../pr-open-ticket-fixture.ts";
import { preReviewReport, ticketBodyReports } from "./body-reports.ts";

const SKILL = "a11ign:clean-code-review";

test("A11-86: with tickets.prReview set, the body must record the review in a Pre-PR review line naming that skill, and another skill's line is no record of it", () => {
  assert.equal(preReviewReport(`Refs ${KEY}\n\n- Pre-PR review: ${SKILL} ran on the whole diff; it changed: the test name.\n`, SKILL).ok, true, "POSITIVE CONTROL: the line a worker writes passes");
  assert.equal(preReviewReport(`Refs ${KEY}\n\nPre-PR review: ${SKILL} ran on the whole diff; it changed: nothing.\n`, SKILL).ok, true, "a line at the start, with no list marker");
  const missing = preReviewReport(`Refs ${KEY}\n`, SKILL);
  assert.equal(missing.ok, false);
  assert.match(missing.lines[0], /^PR-REVIEW: MISSING -- .*Nothing was sent to GitHub/);
  assert.equal(preReviewReport(`Refs ${KEY}\n\nPre-PR review: clean-code-review ran; it changed: nothing\n`, SKILL).ok, false, "a line naming the unprefixed skill");
  assert.equal(preReviewReport(`Refs ${KEY}\n\nPre-PR review: ${SKILL}-v2 ran; it changed: nothing\n`, SKILL).ok, false, "a line naming a longer skill, which only starts with this one");
  assert.equal(preReviewReport(`Refs ${KEY}\n\nPre-PR review: ran ${SKILL}.\n`, SKILL).ok, true, "the name ends a sentence, and still names the skill");
  assert.equal(preReviewReport(`Refs ${KEY}\n\n**Pre-PR review:** \`${SKILL}\` ran on the whole diff; it changed: nothing.\n`, SKILL).ok, true, "markdown around the label and the name");
  assert.equal(preReviewReport(`Refs ${KEY}\n\nthe Pre-PR review: ${SKILL} ran\n`, SKILL).ok, false, "a line that does not start with the label is not one");
});

const names = (reports: readonly NamedReport[]): string[] => reports.map(({ name }) => name);

test("A11-86: the body reports are CI's own unless the machine names a pre-PR review skill, and then the review's record is one more, last", () => {
  assert.deepEqual(names(ticketBodyReports(KEY, { prReview: null, keywords: DEFAULT_KEYWORDS })), names(CI_BODY_REPORTS), "absent, the list is CI's, as before");
  assert.deepEqual(names(ticketBodyReports(KEY, { prReview: SKILL, keywords: DEFAULT_KEYWORDS })), [...names(CI_BODY_REPORTS), "pr-review"]);
  const last = present(ticketBodyReports(KEY, { prReview: SKILL, keywords: DEFAULT_KEYWORDS }).at(-1), "the last body report of the ticket");
  assert.equal(last.report({ body: `Refs ${KEY}\n` } as never).ok, false, "the record is checked in the create's body");
});
