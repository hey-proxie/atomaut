// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a pure reading of a review state
/** HEY-329: the words `review` and `pr` give for a pull request's checks. */
import assert from "node:assert/strict";
import { testEach } from "../lib/test-each.ts";
import { reviewGateWords } from "./check-verdict.ts";

const check = (name: string, conclusion: string, over: Record<string, unknown> = {}) => ({ name, status: "COMPLETED", conclusion, ...over });

testEach("HEY-329: the reason names what holds the head", [
  { name: "red and running", view: { statusCheckRollup: [check("gate", "FAILURE"), check("lint", "", { status: "IN_PROGRESS" })] }, unrequiredRed: [], said: "gate is red; lint is running" },
  { name: "two red", view: { statusCheckRollup: [check("a", "FAILURE"), check("b", "TIMED_OUT")] }, unrequiredRed: [], said: "a, b are red" },
  { name: "a commit status in error", view: { statusCheckRollup: [{ context: "netlify", state: "ERROR" }] }, unrequiredRed: [], said: "netlify is red" },
  { name: "a pending commit status", view: { statusCheckRollup: [{ context: "netlify", state: "PENDING" }] }, unrequiredRed: [], said: "netlify is running" },
  { name: "cancelled with no other run", view: { statusCheckRollup: [check("gate", "CANCELLED")] }, unrequiredRed: [], said: "gate is cancelled" },
  { name: "cancelled beside a pass", view: { statusCheckRollup: [check("gate", "SUCCESS"), check("gate", "CANCELLED"), check("lint", "FAILURE")] }, unrequiredRed: [], said: "lint is red" },
  { name: "a red check that is not required", view: { statusCheckRollup: [check("e2e", "FAILURE"), check("gate", "", { status: "QUEUED" })] }, unrequiredRed: ["e2e"], said: "gate is running" },
  { name: "only the required ones", view: { requiredChecks: ["gate"], statusCheckRollup: [check("lint", "", { status: "IN_PROGRESS" })] }, unrequiredRed: [], said: "gate has not reported" },
  { name: "no check", view: { statusCheckRollup: [] }, unrequiredRed: [], said: "no check has reported" },
  { name: "a cut list", view: { checksCut: "the check list could not be read whole: HTTP 502", statusCheckRollup: [check("gate", "FAILURE")] }, unrequiredRed: [], said: "the check list could not be read whole: HTTP 502" },
], ({ view, unrequiredRed, said }) => {
  assert.equal(reviewGateWords({ head: "h1", trust: "inside", reviews: [], settled: false, unrequiredRed, view }), `not settled green (${said})`);
});
