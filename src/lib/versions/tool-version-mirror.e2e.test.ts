// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git -- fixture repositories in a temporary folder; no gh or network
import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { installedHome } from "../../install/tool-copy/host-tool.test.support.ts";
import { fixtureGit } from "../git/git-fixture.ts";
import { temporaryDirectory } from "../temporary-fixture.ts";
import { projectUnitsLine } from "../../host-units.ts";
import { gitIn, toolVersionLine } from "./tool-version.ts";
import { readFacts } from "./tool-version-agreement-program.ts";

test("with `tool` at the installed link, which is no git checkout, the tags are read from the install's mirror (HEY-400)", () => {
  const { home, link } = installedHome();
  const origin = join(home, "origin");
  fixtureGit(home, "init", "--quiet", origin);
  fixtureGit(origin, "commit", "--quiet", "--allow-empty", "-m", "release");
  fixtureGit(origin, "tag", "v0.468.3");
  fixtureGit(home, "clone", "--quiet", "--bare", origin, join(home, ".atomaut", "tool", "repo.git"));
  const facts = readFacts({ tool: link, home, projects: [] }, { installed: link, cycle: () => 1 });
  assert.deepEqual(facts.tags, ["v0.468.3"]);
});

test("a checkout at no release tag is named by its commit: the two questions the unit tests answer in process, put to the real git", () => {
  const checkout = realpathSync(temporaryDirectory("tool-version-untagged-"));
  fixtureGit(checkout, "init", "--quiet");
  fixtureGit(checkout, "commit", "--quiet", "--allow-empty", "-m", "no release");
  const head = fixtureGit(checkout, "rev-parse", "--short", "HEAD").trim();
  assert.equal(toolVersionLine(gitIn(checkout)), `atomaut (at no release tag: ${head})`);
  assert.equal(projectUnitsLine(checkout), `project units read from ${checkout} @ ${head}, 1 files\n`);
});
