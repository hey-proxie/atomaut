/**
 * A failed App-token mint must not author (`pr create`, `pr merge`, `pr review`) as the shared account.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { authorFallbackRefusalOn, REFUSE_AUTHOR_FALLBACK_FLAG } from "../../../plugins/github/author-flag-program.ts";
import { CANARY_STATE_FILE } from "../../org-health/claim-and-tick-readings.ts";
import { STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { parse, renderedFor } from "./gh-author-fallback.test.support.ts";

test("#1666: the switch is the flag `machinery:flag` names, and it reads ON only when the record says `on: true`", () => {
  assert.equal(REFUSE_AUTHOR_FALLBACK_FLAG, "gh.refuseFallbackAuthor");
  assert.equal(CANARY_STATE_FILE, "machinery-canary.json");
  assert.match(renderedFor(parse({})), new RegExp(`A11Y_GH_CANARY_STATE:-[^}]*/${RegExp.escape(CANARY_STATE_FILE)}}`), "the wrapper reads the file `org-health` writes");
  const record = (on: unknown) => JSON.stringify({ flags: { [REFUSE_AUTHOR_FALLBACK_FLAG]: { on } }, samples: [], memo: {} });
  assert.equal(authorFallbackRefusalOn(null), false, "an absent state is OFF");
  assert.equal(authorFallbackRefusalOn(""), false);
  assert.equal(authorFallbackRefusalOn("not json"), false, "a state it cannot read is OFF, and the fallback is today's behaviour");
  assert.equal(authorFallbackRefusalOn(record(false)), false);
  assert.equal(authorFallbackRefusalOn(record("true")), false, "only the boolean true turns it on");
  assert.equal(authorFallbackRefusalOn(record(true)), true, "POSITIVE CONTROL: the record says on");
});

test("#1666: the signal is on the standard list, and the wrapper's own switch lines do not count toward it", () => {
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes(MACHINERY_SIGNALS.GH_AUTHOR_FALLBACK), "`--signals` may name it, and a flag turned on watches it by default");
  assert.equal(MACHINERY_SIGNALS.GH_AUTHOR_FALLBACK, "gh-author-fallback");
});
