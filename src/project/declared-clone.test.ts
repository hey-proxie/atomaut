import assert from "node:assert/strict";
import { test } from "node:test";

import { cloneOfRepository, repositoryOfClone, repositoryOfRemoteUrl } from "./declared-clone.ts";
import type { DeclaredRepository } from "./declared-clone.types.ts";

const CODE: readonly DeclaredRepository[] = [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }, { key: "github", repo: "a11ign/.github" }];
const noRemote = (): undefined => undefined;

test("A11-360: repositoryOfRemoteUrl reads owner/name from https and ssh remotes, keeping a leading dot, and nothing from another host", () => {
  assert.equal(repositoryOfRemoteUrl("https://github.com/a11ign/.github.git"), "a11ign/.github");
  assert.equal(repositoryOfRemoteUrl("git@github.com:a11ign/.github.git\n"), "a11ign/.github");
  assert.equal(repositoryOfRemoteUrl("https://github.com/a11ign/a11ign.github.io"), "a11ign/a11ign.github.io");
  assert.equal(repositoryOfRemoteUrl("https://gitlab.com/a11ign/x.git"), undefined);
});

test("A11-360: a clone behind an alias key resolves to its real repository, by the declaration or its git remote, and never to a name made from the key", () => {
  assert.equal(repositoryOfClone("github", "/c/github", { code: CODE, remote: noRemote }), "a11ign/.github", "the alias is a declared key, and the declaration names the repository (`a11ign/github` is no repository)");
  assert.equal(repositoryOfClone(".github", "/c/github", { code: CODE, remote: noRemote }), "a11ign/.github", "the repository's own name is found in the declaration too");
  assert.equal(repositoryOfClone("stopgap", "/c/github", { code: CODE, remote: () => "https://github.com/a11ign/.github.git" }), "a11ign/.github", "an undeclared alias is resolved by the clone's remote");
  assert.equal(repositoryOfClone("github", "/c/github", { code: [], remote: () => "git@github.com:a11ign/.github.git" }), "a11ign/.github", "so is the alias of a repository the project does not declare");
  assert.equal(repositoryOfClone("stopgap", "/c/none", { code: CODE, remote: noRemote }), undefined, "no declaration and no remote: the key is not guessed at");
  assert.equal(repositoryOfClone("elsewhere", "/c/x", { code: CODE, remote: () => "https://gitlab.com/o/n.git" }), undefined, "another host's remote names no repository here");
});

const FORESAY = "https://github.com/a11ign/foresay.git";

test("HEY-706: a clone's origin names its repository before the declaration does, and the declaration answers only for an origin that says nothing", () => {
  const code = [{ key: "announcement-emulator", repo: "a11ign/announcement-emulator" }];
  assert.equal(repositoryOfClone("announcement-emulator", "/c/a", { code, remote: () => FORESAY }), "a11ign/foresay");
  assert.equal(repositoryOfClone("announcement-emulator", "/c/a", { code, remote: noRemote }), "a11ign/announcement-emulator");
  assert.equal(repositoryOfClone("announcement-emulator", "/c/a", { code, remote: () => "/srv/mirror.git" }), "a11ign/announcement-emulator", "an origin that is not on GitHub says nothing");
});

test("HEY-706: the clone of a repository is found by origin whatever its key, without regard to case, and of two keys the one that is its name", () => {
  const reads = { code: [], remote: (path: string) => (path === "/c/a" ? FORESAY : undefined), owner: "a11ign" };
  const old = { "announcement-emulator": "/c/a" };
  assert.deepEqual(cloneOfRepository(old, "A11IGN/Foresay", reads), { key: "announcement-emulator", path: "/c/a" });
  assert.deepEqual(cloneOfRepository({ ...old, Foresay: "/c/a" }, "a11ign/foresay", reads), { key: "Foresay", path: "/c/a" });
  assert.deepEqual(cloneOfRepository({ first: "/c/a", second: "/c/a" }, "a11ign/foresay", reads), { key: "first", path: "/c/a" });
  assert.deepEqual(cloneOfRepository({ lab: "/c/lab" }, "a11ign/lab", reads), { key: "lab", path: "/c/lab" }, "an unread clone is its key under the owner");
  assert.equal(cloneOfRepository(old, "a11ign/announcement-emulator", reads), undefined, "the old name is no longer that clone's");
});
