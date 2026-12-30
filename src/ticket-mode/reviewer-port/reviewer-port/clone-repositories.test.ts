import assert from "node:assert/strict";
import { test } from "node:test";

import { loadReviewerGate } from "../reviewer-port.ts";
import { reviewedRepositoriesOf } from "./clone-repositories.ts";

test("A11-360: the repositories the pool sweeps are the clones' real repositories, so a clone behind an alias key sweeps `.github` and never `a11ign/github`", async () => {
  await loadReviewerGate();
  const remotes: Record<string, string> = { "/c/dotgithub": "https://github.com/a11ign/.github.git", "/c/site": "git@github.com:a11ign/a11ign.github.io.git" };
  const listed = reviewedRepositoriesOf({ lab: "/c/lab", github: "/c/dotgithub", site: "/c/site", gone: "/c/gone" }, (path) => remotes[path]);
  assert.ok(listed.includes("a11ign/.github"), "the alias's clone is swept under its remote's repository");
  assert.ok(listed.includes("a11ign/a11ign.github.io"), "a dotted name behind a plain alias too");
  assert.ok(listed.includes("a11ign/lab"), "a declared key keeps its declared repository");
  assert.deepEqual(listed.filter((repository) => ["a11ign/github", "a11ign/site"].includes(repository)), [], "no repository is made from an alias key whose clone says what it is");
  assert.ok(listed.includes("a11ign/gone"), "a clone whose remote cannot be read is listed under its key, as a repository name");
});
