/**
 * The order path is `decide`, as in `pr-owner-routing.test.ts`: the withholding is its last step.
 * A queue ejection follows an approval, since REVIEW_REQUIRED would read as AWAITING_REVIEW before EJECTED in `stallReasonOf`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { UNQUEUED_MINUTES, machineryValues } from "../../org-health.ts";
import { STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { QUIET_CANARY_FACTS } from "../../org-health.test.support.ts";

test("the signal is a standard machinery signal, named as the row names it", () => {
  assert.equal(MACHINERY_SIGNALS.OWNERLESS_PR_UNREACHED, "ownerless-pr-unreached");
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes("ownerless-pr-unreached"));
});

/**
 * The facts a machinery read takes, with only the ownerless pull requests varying.
 * @param ownerless the numbers of the ownerless pull requests, or null when the pull requests are unread
 */
const facts = (ownerless: number[] | null) => ({ ...QUIET_CANARY_FACTS, ownerless });

test("CLOCK: the signal counts a pull request unreached at 15 minutes and not at 14", () => {
  const T0 = Date.parse("2026-10-16T17:00:00Z");
  const first = machineryValues({ facts: facts([1639]), since: T0 - 60_000, now: T0, memo: {} });
  assert.equal(first.values[MACHINERY_SIGNALS.OWNERLESS_PR_UNREACHED], 0, "a first sighting has no age");
  const beforeLimit = machineryValues({ facts: facts([1639]), since: T0, now: T0 + (UNQUEUED_MINUTES - 1) * 60_000, memo: first.memo });
  assert.equal(beforeLimit.values[MACHINERY_SIGNALS.OWNERLESS_PR_UNREACHED], 0, "at 14 minutes it does not trip");
  const atLimit = machineryValues({ facts: facts([1639]), since: T0 + 14 * 60_000, now: T0 + UNQUEUED_MINUTES * 60_000, memo: first.memo });
  assert.equal(atLimit.values[MACHINERY_SIGNALS.OWNERLESS_PR_UNREACHED], 1, "at 15 minutes it trips");
});

test("CLOCK: an unread list is null, and the clock is kept rather than restarted", () => {
  const T0 = Date.parse("2026-10-16T17:00:00Z");
  const seen = machineryValues({ facts: { ...QUIET_CANARY_FACTS, ownerless: [1639] }, since: T0 - 60_000, now: T0, memo: {} });
  const unread = machineryValues({ facts: { ...QUIET_CANARY_FACTS, ownerless: null }, since: T0, now: T0 + UNQUEUED_MINUTES * 60_000, memo: seen.memo });
  assert.equal(unread.values[MACHINERY_SIGNALS.OWNERLESS_PR_UNREACHED], null, "unread is null, not zero");
  assert.equal(unread.memo["ownerless:1639"], T0, "the first sighting survives an unread tick");
});
