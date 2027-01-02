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

test("HEY-706: two keys for one clone list its repository once, by its origin", async () => {
  await loadReviewerGate();
  const listed = reviewedRepositoriesOf({ "announcement-emulator": "/c/a", foresay: "/c/a" }, () => "https://github.com/a11ign/foresay.git");
  assert.equal(listed.filter((repository) => repository === "a11ign/foresay").length, 1);
  assert.equal(listed.includes("a11ign/announcement-emulator"), false);
  const respelt = reviewedRepositoriesOf({ foresay: "/c/a" }, () => "https://github.com/A11IGN/Agent-Org.git");
  assert.equal(respelt.filter((repository) => repository.toLowerCase() === "a11ign/agent-org").length, 1, "one repository, however its origin spells it");
});
