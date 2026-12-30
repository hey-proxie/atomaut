/**
 * The modules under test read the project's declaration at import, so run this file with the `--import ./src/test-host/test-host-setup.ts` preload.
 * The project is found through its host file, never by counting directories up from `src`, which is the HOME directory in this repository.
 * The host default is set only when that file exists, since a CI runner has no primary checkout and a missing host path throws at import.
 * The project's CI copies only `src`, so the pull request template is absent there, and the template test skips with a message instead of passing silently.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { ClosesDeclaration } from "../../acceptance-commands/command-classes-and-declarations.ts";
import type { MismatchReport } from "../../closes-mismatch-check.types.ts";
import type { RegionDependencies } from "../../pr-open/region-and-claim-checks.types.ts";

const SRC = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.A11IGN_CHECKOUT ?? "/home/agent/repos/a11y-witness";
const PROJECT_HOST = join(PROJECT, ".agent-org/host.json");
if (!process.env.ATOMAUT_HOST && existsSync(PROJECT_HOST)) {
  process.env.ATOMAUT_HOST = PROJECT_HOST;
}
const { closesMismatchReport } = await import("../../closes-mismatch/mismatch-report.ts");
const { checkRegion } = await import("../../pulls/pr-open.ts");
const { REPO } = await import("../../project/project-identity.ts");
const { extractClosesDeclaration } = await import("../../acceptance-commands/acceptance-report-and-closure.ts");

const TRACKER = "a11ign/a11ign";
const LAYER = "a11ign/agent-org";
const declared = (body: string): ClosesDeclaration => ({ kind: "closes", numbers: body.matchAll(/#(\d+)/g).map((m) => Number(m[1])).toArray(),
  references: body.matchAll(/(?:([\w.-]+\/[\w.-]+))?#(\d+)/g).map((m) => ({ repo: m[1] ?? null, number: Number(m[2]) })).toArray() });

test("the project's tracker is the repository these cases are written against", () => {
  assert.equal(REPO, TRACKER, "every case below names the tracker by this repository; a different project's declaration would make them about something else");
});

test("done-when 1: the pull request template asks for the full form, and a filled one reads as a row of the tracker", (context) => {
  const path = resolve(SRC, "../../../.github/PULL_REQUEST_TEMPLATE.md");
  if (!existsSync(path)) return context.skip("the template is not beside the tool in this tree");
  const template = readFileSync(path, "utf8");
  assert.match(template, /^Closes a11ign\/a11ign#$/m);
  assert.doesNotMatch(template, /^Row:/m, "the old line named no closing keyword, so nothing was ever closed by it");
  const filled = template.replace(/^Closes a11ign\/a11ign#$/m, "Closes a11ign/a11ign#2995");
  const read = extractClosesDeclaration(filled);
  assert.ok(read.kind === "closes");
  assert.deepEqual(read.references, [{ repo: TRACKER, number: 2995 }]);
});

const ROW = "## Region\n\n```\nsrc/x.mjs\n```\n";
const regionDependencies: RegionDependencies = { git: () => "", rowBody: () => ROW, rootFiles: new Set(), code: [{ key: "", repo: TRACKER }, { key: "agent-org", repo: LAYER }] };

test("done-when 1: pr:open refuses the short form in a pull request of another repository, and says what to write", () => {
  const result = checkRegion("Closes #7", ["--repo", LAYER], regionDependencies);
  assert.match(result.refusal ?? "", /REFUSED/);
  assert.match(result.refusal ?? "", /names an issue of a11ign\/agent-org, not a row of a11ign\/a11ign/);
  assert.match(result.refusal ?? "", /Write `Closes a11ign\/a11ign#7`/);
});

test("done-when 1, POSITIVE CONTROL: the full form passes the same check, and the short form is still the tracker's own", () => {
  assert.equal(checkRegion("Closes a11ign/a11ign#7", ["--repo", LAYER], regionDependencies).refusal, null);
  assert.equal(checkRegion("Closes #7", [], regionDependencies).refusal, null, "no --repo: the tracker's own pull request, whose `#7` IS the row");
  assert.equal(checkRegion("Closes #7", ["--repo", TRACKER], regionDependencies).refusal, null);
});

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
