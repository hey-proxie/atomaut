// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "../host-units-project.ts";
import { hostUnitDrift, rowReviewSkillInstall, rowReviewSkillDrift, rowReviewSkillPath, rowReviewSkillState } from "../../host-units.ts";
import { ROW_REVIEW_SKILL_FILES, ROW_REVIEW_SKILL_SOURCE } from "../../host-units/gh-wrapper-and-notes.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { UnitProblemEntry } from "./index.types.ts";
import type { SkillHomeBody } from "./row-review-skill.types.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";

after(standInForFile(hostProbes));

function inSkillHome(body: SkillHomeBody): void {
  body(temporaryDirectory("row-review-skill-1268-"));
}
const skillHostOf = (home: string) => ({ host: { home } }) as unknown as Parameters<typeof rowReviewSkillPath>[0];
/**
 * Only the skill's own directory is placed; the rest of the host is the fixture's, which `hostUnitDrift` needs whole.
 *
 * @param home the home directory the skill is placed under
 */
const skillPlacedAt = (home: string) => ({ skillDir: join(home, ".codex", "skills", "row-review") });
const skillQuiet = { out: () => {} };

test("the shipped skill is the one the order names: its frontmatter says `row-review`, it has the three axes, and the licence is upstream's MIT", () => {
  const skill = readFileSync(join(ROW_REVIEW_SKILL_SOURCE, "SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: row-review\ndescription: .+\n---\n/);
  for (const heading of ["## Axis 1: Spec", "## Axis 2: Tests and correctness", "## Axis 3: Standards", "## Verdict"]) assert.ok(skill.includes(heading), heading);
  assert.match(readFileSync(join(ROW_REVIEW_SKILL_SOURCE, "LICENSE"), "utf8"), /^MIT License\n\nCopyright \(c\) 2026 Matt Pocock/);
  assert.deepEqual([...ROW_REVIEW_SKILL_FILES], ["SKILL.md", "LICENSE"]);
});

test("the skill is read from where Codex reads it: under the host's home, `.codex/skills/row-review`", () => {
  assert.equal(rowReviewSkillPath({ host: { home: "/home/somebody" } } as never), "/home/somebody/.codex/skills/row-review");
});

test("`host:check`: NOT INSTALLED, then CURRENT after the install, then STALE when a file is edited or one is missing", () => {
  inSkillHome((home) => {
    const dependencies = skillHostOf(home);
    assert.equal(rowReviewSkillState(dependencies).state, "NOT INSTALLED");
    assert.equal(rowReviewSkillDrift(dependencies)[0].problem, "row-review skill NOT INSTALLED");
    assert.match(rowReviewSkillDrift(dependencies)[0].detail, /host:install/);

    const written = rowReviewSkillInstall({ ...dependencies, ...skillQuiet });
    assert.deepEqual(written.map((p) => p.slice(rowReviewSkillPath(dependencies).length + 1)), ["SKILL.md", "LICENSE"]);
    assert.equal(rowReviewSkillState(dependencies).state, "CURRENT");
    assert.deepEqual(rowReviewSkillDrift(dependencies), [], "the one-change control: CURRENT is no finding");
    for (const name of ROW_REVIEW_SKILL_FILES) {
      const installedPath = join(rowReviewSkillPath(dependencies), name);
      assert.equal(readFileSync(installedPath, "utf8"), readFileSync(join(ROW_REVIEW_SKILL_SOURCE, name), "utf8"));
    }

    writeFileSync(join(rowReviewSkillPath(dependencies), "SKILL.md"), "an older skill\n");
    assert.deepEqual([rowReviewSkillState(dependencies).state, rowReviewSkillState(dependencies).differing], ["STALE", ["SKILL.md"]]);
    assert.equal(rowReviewSkillDrift(dependencies)[0].problem, "row-review skill STALE");

    rowReviewSkillInstall({ ...dependencies, ...skillQuiet });
    rmSync(join(rowReviewSkillPath(dependencies), "LICENSE"));
    assert.deepEqual([rowReviewSkillState(dependencies).state, rowReviewSkillState(dependencies).differing], ["STALE", ["LICENSE"]], "a half-installed skill is stale, not not-installed");
  });
});

test("`host:check`: a shipped copy that cannot be read is SOURCE UNREADABLE, never CURRENT and never STALE", () => {
  inSkillHome((home) => {
    const dependencies = { ...skillHostOf(home), source: join(home, "no-such-skill") };
    assert.equal(rowReviewSkillState(dependencies).state, "SOURCE UNREADABLE");
    assert.match(rowReviewSkillDrift(dependencies)[0].detail, /could not be read/);
    assert.throws(() => rowReviewSkillInstall({ ...dependencies, ...skillQuiet }), /cannot install the row-review skill/);
  });
});

test("`host:check` is WIRED to it: hostUnitDrift carries the finding and drops it once installed", () => {
  inSkillHome((home) => {
    const asked = { ...skillPlacedAt(home), systemctl: () => "LANG=C\n", shippedDir: home, installedDir: home };
    const mine = () => (hostUnitDrift(asked as never) as UnitProblemEntry[]).filter((d) => d.unit === rowReviewSkillPath(asked as never));
    assert.deepEqual(mine().map((d) => d.problem), ["row-review skill NOT INSTALLED"]);
    rowReviewSkillInstall({ ...asked, ...skillQuiet });
    assert.deepEqual(mine(), []);
  });
});
