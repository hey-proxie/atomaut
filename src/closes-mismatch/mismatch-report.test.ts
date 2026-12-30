/** Tests of `mismatch-report.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ClosesDeclaration } from "../acceptance-commands/command-classes-and-declarations.ts";
import { CLOSES } from "../packaging/closes-declaration/closes-mismatch-check.test.support.ts";
import { closesMismatchReport,findClosingPhrase } from "./mismatch-report.ts";

const NONE: ClosesDeclaration = { kind: "none", reason: "docs-only change" };

test("findClosingPhrase: finds a real `closes #N` line, case-insensitively, and names the line number", () => {
  const body = "Some prose.\n\nThe wiring PR (#530) closes #494 once it lands.\n\nMore prose.";
  const found = findClosingPhrase(body, 494);
  assert.ok(found);
  assert.equal(found?.line, 3);
  assert.match(found?.text ?? "", /closes #494/);
});

test("findClosingPhrase: the exact #545/#537 shape -- a closing verb mid-sentence, not at line start", () => {
  const body = "A closed row whose acceptance now says it closes #492, which needs a look.";
  const found = findClosingPhrase(body, 492);
  assert.ok(found, "the exact incident shape must be locatable");
});

test("findClosingPhrase: null when the number never appears with a closing keyword", () => {
  const body = "This PR references #487 in passing, with no closing verb nearby.";
  assert.equal(findClosingPhrase(body, 487), null);
});

test("findClosingPhrase: a bare mention with no closing keyword at all is not found", () => {
  const body = "See #510 for background.";
  assert.equal(findClosingPhrase(body, 510), null);
});

function assertReasonsNameBothNumbers(reasons: string[]): void {
  assert.equal(reasons.length, 2);
  assert.ok(reasons.some((r) => r.includes("#492")));
  assert.ok(reasons.some((r) => r.includes("#494")));
  assert.ok(reasons.some((r) => /line \d+/.test(r)),
    "at least one reason must point at the actual line, not just the number");
}

test("#549 FIXTURE 1: declared none + resolved [492,494] -> REFUSED, naming both", () => {
  const body = "Closes: none — cleanup only.\n\nThe wiring PR (#530) closes #494.\n"
    + "A closed row whose acceptance now says it closes #492.";
  const report = closesMismatchReport(NONE, [492, 494], { body: body });
  assert.equal(report.ok, false);
  if (report.ok === false) assertReasonsNameBothNumbers(report.reasons);
});

function assertSoleReasonNamesUnresolvable(reasons: string[]): void {
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /#487/);
  assert.match(reasons[0], /will NOT close it/);
}

test("#549 FIXTURE 2: declared [487] + resolved [] -> REFUSED, naming 487 as declared-but-unresolvable", () => {
  const report = closesMismatchReport(CLOSES([487]), [], { body: "Closes #487\n\nSome description." });
  assert.equal(report.ok, false);
  if (report.ok === false) assertSoleReasonNamesUnresolvable(report.reasons);
});

test("#549 FIXTURE 3: declared [510,497] + resolved [510,497] -> allowed", () => {
  const report = closesMismatchReport(CLOSES([510, 497]), [510, 497], { body: "Closes #510, #497" });
  assert.deepEqual(report, { ok: true });
});

test("#549 FIXTURE 4: declared none + resolved [] -> allowed", () => {
  const report = closesMismatchReport(NONE, [], { body: "Closes: none — docs only." });
  assert.deepEqual(report, { ok: true });
});

test("resolved order is irrelevant -- this is a SET comparison, not a sequence one", () => {
  const report = closesMismatchReport(CLOSES([497, 510]), [510, 497], { body: "Closes #497, #510" });
  assert.deepEqual(report, { ok: true });
});

test("resolved: null (the lookup failed) is CANNOT ASK, never treated as a clean/empty match", () => {
  const report = closesMismatchReport(NONE, null, { body: "Closes: none — reason" });
  assert.equal(report.ok, null);
  if (report.ok === null) {
    assert.match(report.reason, /closingIssuesReferences/);
  }
});

test("a MISSING declaration is treated as declaring nothing, for this comparison only", () => {
  const report = closesMismatchReport({ kind: "missing" }, [], { body: "no closes line at all" });
  assert.deepEqual(report, { ok: true });
});

test("a MISSING declaration with a real resolved closure is still reported, same as `none`", () => {
  const report = closesMismatchReport({ kind: "missing" }, [494], { body: "the wiring PR closes #494" });
  assert.equal(report.ok, false);
});

test("a MALFORMED declaration is treated as declaring nothing, for this comparison only", () => {
  const report = closesMismatchReport({ kind: "malformed", detail: "no #<number>" }, [], { body: "Closes: something" });
  assert.deepEqual(report, { ok: true });
});

test("#549 MUTATION TARGET: an accidental closure with NO declared numbers at all is still caught -- not "
  + "only when some numbers were declared", () => {
  const report = closesMismatchReport(CLOSES([]), [999], { body: "no closing phrase written deliberately" });
  assert.equal(report.ok, false);
});

test("#549 MUTATION TARGET: extra undeclared closures alongside correctly-declared ones are still named", () => {
  const report = closesMismatchReport(CLOSES([510]), [510, 999], { body: "Closes #510" });
  assert.equal(report.ok, false);
  if (report.ok !== false) {
    return;
  }

  assert.equal(report.reasons.length, 1);
  assert.match(report.reasons[0], /#999/);
});

test("#549 MUTATION TARGET: a genuinely clean PR (declared matches resolved, several numbers, any order) "
  + "is never refused -- this is the failure mode that stops the pipeline, not just one row", () => {
  const clean = [
    [CLOSES([510, 497]), [510, 497]],
    [CLOSES([497, 510]), [510, 497]],
    [NONE, []],
    [CLOSES([1]), [1]],
  ] as const;
  for (const [declaration, resolved] of clean) {
    const report = closesMismatchReport(declaration, [...resolved], { body: "irrelevant body for this check" });
    assert.deepEqual(report, { ok: true },
      `expected a clean match to be allowed: declared ${JSON.stringify(declaration)}, resolved ${JSON.stringify(resolved)}`);
  }
});
