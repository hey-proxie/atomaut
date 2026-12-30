/** Tests of `mismatch-report.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ClosesDeclaration } from "../acceptance-commands/command-classes-and-declarations.ts";
import type { MismatchReport } from "../closes-mismatch-check.types.ts";
import { LAYER,TRACKER } from "../packaging/closed-row/close-rows-full-form.test.support.ts";
import { closesMismatchReport } from "./mismatch-report.ts";

const declared = (body: string): ClosesDeclaration => ({ kind: "closes", numbers: body.matchAll(/#(\d+)/g).map((m) => Number(m[1])).toArray(),
  references: body.matchAll(/(?:([\w.-]+\/[\w.-]+))?#(\d+)/g).map((m) => ({ repo: m[1] ?? null, number: Number(m[2]) })).toArray() });

const OK = { ok: true };

const refused = (report: MismatchReport) => { assert.ok(report.ok === false); return report.reasons.join("\n"); };

test("done-when 2: a declared full form that GitHub resolved is OK", () => {
  const body = "Closes a11ign/a11ign#7";
  assert.deepEqual(closesMismatchReport(declared(body), [{ repo: TRACKER, number: 7 }], { body: body, prRepo: LAYER }), OK);
});

test("done-when 2: a declared full form GitHub did not resolve is refused and named", () => {
  const body = "Closes a11ign/a11ign#7";
  const text = refused(closesMismatchReport(declared(body), [], { body: body, prRepo: LAYER }));
  assert.match(text, /you declared a11ign\/a11ign#7, but GitHub will NOT close it/);
});

test("done-when 2: a row GitHub resolved that the body did not declare is refused and named, with its repository", () => {
  const body = "Closes a11ign/a11ign#7\nCloses a11ign/a11ign#8";
  const text = refused(closesMismatchReport(declared("Closes a11ign/a11ign#7"), [{ repo: TRACKER, number: 7 }, { repo: TRACKER, number: 8 }], { body: body, prRepo: LAYER }));
  assert.match(text, /GitHub will close a11ign\/a11ign#8 anyway -- the phrase "Closes a11ign\/a11ign#8" on line 2/);
});

test("done-when 2: the SAME NUMBER in another repository is a different row -- it matches nothing", () => {
  const body = "Closes a11ign/a11ign#7";
  const text = refused(closesMismatchReport(declared(body), [{ repo: LAYER, number: 7 }], { body: body, prRepo: LAYER }));
  assert.match(text, /will NOT close it/, "the declared row was not the one resolved");
  assert.match(text, /will close #7 anyway/, "and the one resolved is the layer's own #7, which was never declared");
});

test("done-when 2, POSITIVE CONTROL: the short form in a pull request of another repository is refused, even when GitHub resolved it", () => {
  const body = "Closes #7";
  const text = refused(closesMismatchReport(declared(body), [{ repo: LAYER, number: 7 }], { body: body, prRepo: LAYER }));
  assert.match(text, /you wrote `Closes #7`, which names issue 7 of a11ign\/agent-org, not a row of a11ign\/a11ign/);
  assert.match(text, /write `Closes a11ign\/a11ign#7`/);
  assert.deepEqual(closesMismatchReport(declared(body), [7], { body: body }), OK, "the control: the same body in a tracker pull request, as before");
});
