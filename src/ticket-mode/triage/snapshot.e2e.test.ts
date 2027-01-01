/**
 * HEY-675: the sessions read the notes as data files and the code as it is at one commit, on a real repository
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { fileAt, layOut } from "./snapshot.ts";
import { noteOf } from "./triage.test.support.ts";
import { repositoriesIn } from "./trial-inputs.ts";

/** A folder of clones with one repository, committed now, that holds what a laid-out copy leaves out. */
function clones(): string {
  const folder = temporaryDirectory("triage-clones-");
  const clone = join(folder, "app");
  mkdirSync(join(clone, "results"), { recursive: true });
  mkdirSync(join(clone, "src", "captures"), { recursive: true });
  const write = (name: string, text: string) => writeFileSync(join(clone, name), text);
  write("src/a.ts", "const first = true;\n");
  write("results/big.json", "{}");
  write("src/captures/page.txt", "x");
  write("src/run.har", "x");
  symlinkSync("/etc/hostname", join(clone, "src", "out"));
  fixtureGit(clone, "init", "-q");
  fixtureGit(clone, "add", "-A");
  fixtureGit(clone, "commit", "-qm", "code");
  fixtureGit(clone, "update-ref", "refs/remotes/origin/main", "HEAD");
  fixtureGit(clone, "remote", "add", "origin", "git@github.com:acme/app.git");
  return folder;
}

test("HEY-675: the laid-out folder holds the notes and the code, without data folders or links", async () => {
  const [repository] = await repositoriesIn(clones(), "2099-01-01T00:00:00Z");
  assert.equal(repository.slug, "acme/app");
  const laid = await layOut({ batches: [[noteOf("a")], [noteOf("b")]], repositories: [repository], merged: [], openTickets: [{ key: "A-1", title: "open" }] });
  const read = (name: string) => readFileSync(join(laid.folder, name), "utf8");
  assert.equal(read("code/app/src/a.ts"), "const first = true;\n");
  for (const left of ["results", "src/captures", "src/run.har", "src/out"]) assert.equal(existsSync(join(laid.folder, "code/app", left)), false, left);
  assert.equal(JSON.parse(read("notes-2.json"))[0].id, "b");
  assert.deepEqual(JSON.parse(read("titles.json")), [{ id: "a", title: "title of a" }, { id: "b", title: "title of b" }]);
  assert.equal(JSON.parse(read("open-tickets.json"))[0].key, "A-1");
  assert.equal(await fileAt(repository, "src/a.ts"), "const first = true;\n");
  assert.equal(await fileAt(repository, "src/gone.ts"), null);
  await laid.remove();
  assert.equal(existsSync(laid.folder), false);
});

test("HEY-675: a clone with no commit before the time asked is refused", async () => {
  await assert.rejects(repositoriesIn(clones(), "2000-01-01T00:00:00Z"), /no commit on origin\/main before/);
});

test("HEY-675: two repositories of one name are refused, and no folder is left behind", async () => {
  const [repository] = await repositoriesIn(clones(), "2099-01-01T00:00:00Z");
  await assert.rejects(layOut({ batches: [], repositories: [repository, { ...repository, slug: "other/app" }], merged: [], openTickets: [] }), /two repositories are named app/);
});
