// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/** The reading of the CHANGELOG.md a release wrote. The releases themselves run `changeset version` in `changelog-from-changesets.e2e.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { CHANGESET_BIN, LAST_TAG_SECTION, NEXT_VERSION, PACKAGE_NAME, REPO, changelogProblems, changesetSummaries } from "./changelog-reading-fixture.ts";

test("the repository's own `@changesets/cli` is installed, so the run below is the release's and not a stand-in", () => {
  assert.ok(existsSync(CHANGESET_BIN), `${CHANGESET_BIN} is missing: run pnpm install`);
});

/** The CHANGELOG.md a release writes for the section `lines`, with `older` (the last tag's section) kept below it. */
const changelog = (lines: string[], older = LAST_TAG_SECTION) => `# ${PACKAGE_NAME}\n\n## ${NEXT_VERSION}\n\n### Patch Changes\n\n${lines.join("\n")}\n\n${older}`;

test("CONTROL: the reading refuses a section that drops a change, lists one twice, or loses the last tag's section", () => {
  const summaries = changesetSummaries();
  const entries = summaries.map((summary) => `- abc1234: ${summary}`);
  const missingOne = entries.slice(1);

  assert.deepEqual(changelogProblems(changelog(entries), summaries), [], "the well-formed section is refused");
  assert.notDeepEqual(changelogProblems(changelog(missingOne), summaries), [], "a section missing one change");
  assert.notDeepEqual(changelogProblems(changelog([...missingOne, entries[1]!]), summaries), [], "a section listing one change twice and dropping another");
  assert.notDeepEqual(changelogProblems(changelog(entries, ""), summaries), [], "a changelog that lost the last tag's section");
});

test("main's CHANGELOG.md says that a release's section is in the CHANGELOG.md of its tag and in its GitHub Release, because main's copy is never written", () => {
  const changelog = readFileSync(`${REPO}CHANGELOG.md`, "utf8");
  const firstSection = changelog.search(/^## /m);
  assert.ok(firstSection > 0, "main's CHANGELOG.md has no version section, so nothing here is a preamble");
  const preamble = changelog.slice(0, firstSection);
  assert.match(preamble, /git show v<version>:CHANGELOG\.md/);
  assert.match(preamble, /github\.com\/a11ign\/agent-org\/releases/);
});
