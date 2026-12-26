// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git -- fixture repositories in a temporary folder; no gh or network
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { installedHome } from "../../install/tool-copy/host-tool.test.support.ts";
import { fixtureGit } from "../git/git-fixture.ts";
import { readFacts } from "./tool-version-agreement.ts";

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
