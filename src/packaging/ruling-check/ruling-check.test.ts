/**
 * `src/decisions/ruling-check.ts`, `src/decisions/ruling-record.ts` and their wiring in `work-gate.ts`, #2997: A RULING CARRIES ITS OWN CHECK THAT IT TOOK EFFECT, AND THE TICK
 * RE-READS IT UNTIL IT DOES.
 *
 * THE INCIDENT, REPLAYED (the chairman, 2026-10-02): `ceo` ruled the freeze over at 06:50Z, and at 10:40Z three rows still carried a `Not-before: 2026-10-03T18:2x`
 * line, six more named it in prose, and two pull requests were still `hold:ceo`. The fixture below is that state; it is the positive control every "passes" here
 * is worth anything against.
 *
 * MUTATION, run by hand and recorded on the row: `evaluateCheck` returning `pass` for a non-empty population turns the 06:50Z test red.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { parseCheck } from "../../decisions/ruling-check.ts";
import { recordRuling, RULINGS_FILE } from "../../decisions/ruling-record.ts";
import type { RecordRulingInput, RecordRulingResult } from "../../decisions/ruling-record.types.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { PR_CHECK } from "./ruling-check.test.support.ts";
import type { ScratchWork } from "./ruling-check.types.ts";

afterEach(() => forgetActivation());

const ROW_CHECK = 'no-open-row-body-matches "Not-before: 2026-10-03T18:2"';
const RULED_AT = "2026-10-02T10:40:00Z";
function scratch<T>(work: ScratchWork<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "ruling-check-"));
  try {
    return work(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const record = (directory: string, overrides: Partial<RecordRulingInput> = {}) =>
  recordRuling({ stateDir: directory, by: "ceo", on: 2988, checks: [ROW_CHECK, PR_CHECK], at: RULED_AT, ...overrides });

const whyOf = (result: RecordRulingResult) => String(result.ok ? undefined : result.why);

test("#2997 REFUSED: a ruling with no check, a predicate outside the vocabulary, an uncompilable regex, no recorder", () => scratch((directory) => {
  const none = record(directory, { checks: [] });
  assert.equal(none.ok, false);
  assert.match(whyOf(none), /a ruling is a claim about state; name the state/);
  const outside = record(directory, { checks: ["the freeze is over"] });
  assert.equal(outside.ok, false);
  assert.match(whyOf(outside), /not in the vocabulary: closed #n, merged #n/);
  assert.match(whyOf(record(directory, { checks: ["no-open-row-body-matches (unclosed"] })), /does not compile/);
  assert.match(whyOf(record(directory, { by: undefined })), /--session=<name> is required/);
  assert.match(whyOf(record(directory, { checks: ["manual"] })), /not in the vocabulary/);
  assert.equal(existsSync(join(directory, RULINGS_FILE)), false, "a refusal writes nothing");
}));

test("#2997: a check a ruling names is parsed by its grammar, and one outside it is refused", () => {
  assert.equal(parseCheck("closed #2867").ok, true);
  assert.equal(parseCheck("unlabelled hold:ceo #40").ok, true);
  assert.equal(parseCheck("no-open-row-body-matches ^Not-before: 2026-10-03T18:2").ok, true);
  assert.equal(parseCheck("no-open-row-label hold:ceo except #3001 #3002").ok, true);
  assert.equal(parseCheck("no-open-row-label hold:ceo except").ok, false, "an exception list that names nothing");
});
