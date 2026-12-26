/**
 * RULE: DOES THIS ROW'S BODY STATE ALL THREE REQUIRED TEMPLATE FIELDS? -- #707. See
 * `packages/agent-org/src/row-claim/template-fields-rule.ts` for the full account: `.github/ISSUE_TEMPLATE/backlog-row.yml`
 * marks Region, Acceptance and Open-check `required`, but that is a GitHub issue FORM and applies only in
 * the web UI -- every row here is filed with `gh issue create --body`, which bypasses it entirely.
 * Measured 2026-09-09: 39 of ~65 open rows had no Open-check.
 *
 * No test here calls `gh`: both functions tested are pure over a string and `REQUIRED_FIELDS`.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { declareWalkScope } from "../../lib/walk-scope.ts";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  REQUIRED_FIELDS, missingTemplateFields, templateFieldsReason,
} from "../../row-claim/template-fields-rule.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";

/** A `git` that lists two tracked files: the real listing is asked in `region-paths-checkout.e2e.test.ts`. */
const listingGit = standInForFile(({ file }) => (file === "git" ? { stdout: "src/a.ts\npackages/a.ts\n" } : undefined));
after(listingGit);

/**
 * The files this guard reads: a diff outside them need not run it, and an undeclared guard runs on every pull request.
 * `declareWalkScope` fails this file if it reads anything outside this list, so a scope that is too narrow is loud.
 * `.agent-org` is in it because importing `repo-identity.mjs` reads `.agent-org/project.json`, so a change to that file reaches this file.
 */
export const WALK_SCOPE = ["packages/agent-org", ".agent-org"];
await declareWalkScope(import.meta.url);

test("#707's own shape: a body with no Open-check reports exactly that field missing", () => {
  const body = "## Region\n\npackages/lab/src/packaging/foo.ts\n\n## Acceptance\n\n```\nnpx tsx --test x\n```\n";
  assert.deepEqual(missingTemplateFields(body), ["Open-check"]);
});

test("MUTATION TARGET: a completely bare body is missing all three, named", () => {
  assert.deepEqual(missingTemplateFields("just some prose, no headings at all"), REQUIRED_FIELDS);
});

test("a body stating all three fields, real-world heading style, is complete", () => {
  const body = "## Region\n\npackages/lab/src/packaging/foo.ts\n\n"
    + "## Acceptance\n\n```\nnpx tsx --test x\n```\n\n"
    + "## Open-check -- the command that shows this row is still open\n\n```\ngh issue view 707 --json state\n```\n";
  assert.deepEqual(missingTemplateFields(body), []);
});

test("a heading present but with NOTHING under it before the next heading is still missing -- naming "
  + "the field is not stating it, the same rule #603's owned-path sign-off already enforces", () => {
  const body = "## Region\n\n## Acceptance\n\n```\nnpx tsx --test x\n```\n\n## Open-check\n\n```\ncmd\n```\n";
  assert.deepEqual(missingTemplateFields(body), ["Region"]);
});

test("an inline `Field:` line (no heading) also counts as stated -- the same two shapes region-paths.ts "
  + "already accepts for Region", () => {
  const body = "Region: packages/lab/src/packaging/foo.ts\n"
    + "Acceptance: npx tsx --test x\n"
    + "Open-check: gh issue view 707 --json state\n";
  assert.deepEqual(missingTemplateFields(body), []);
});

test("templateFieldsReason names each missing field, and the issue number", () => {
  const reason = templateFieldsReason("prose, no headings", 707);
  assert.ok(reason);
  assert.match(reason as string, /#707/);
  assert.match(reason as string, /Region/);
  assert.match(reason as string, /Acceptance/);
  assert.match(reason as string, /Open-check/);
});

test("templateFieldsReason is silent once every field is stated", () => {
  const body = "## Region\n\nfoo\n\n## Acceptance\n\nbar\n\n## Open-check\n\nbaz\n";
  assert.equal(templateFieldsReason(body, 707), null);
});
