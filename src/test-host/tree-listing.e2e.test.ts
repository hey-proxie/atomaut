/**
 * THE RECORD HELD TO GIT: what `tree-listing.ts` reads of a real repository answers as git does, and an end-to-end file is handed no record.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { present } from "../lib/present.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { recordedListing } from "../region-paths/recorded-listings.ts";
import { listingsOf, recordIn, writeRecord } from "./tree-listing.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "tree-listing-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const REPOSITORY = join(SCRATCH, "repository");

const git = (...arguments_: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...arguments_], { cwd: REPOSITORY, env: sandboxGitEnvironment(), encoding: "utf8", stdio: "pipe" });

function committed(paths: readonly string[]): void {
  for (const path of paths) {
    mkdirSync(dirname(join(REPOSITORY, path)), { recursive: true });
    writeFileSync(join(REPOSITORY, path), "x\n");
  }
  git("init", "--quiet");
  git("add", "-A");
  git("commit", "--quiet", "-m", "one");
}

test("an end-to-end file keeps the real git: the run hands it no record", () => {
  assert.equal(recordedListing(HOME_CHECKOUT, ["ls-files"]), undefined);
  assert.equal(recordedListing(process.cwd(), ["ls-files"]), undefined);
});

test("the record read back answers as git does, for each listing and for a folder", () => {
  committed(["README.md", "docs/a.md", "docs/é.md", "docsite/b.md"]);
  writeRecord(SCRATCH, listingsOf([REPOSITORY]));
  const record = present(recordIn(SCRATCH), "the record in the scratch folder");
  for (const arguments_ of [["ls-files"], ["ls-tree", "HEAD", "--"]]) assert.equal(record(REPOSITORY, arguments_), git(...arguments_), arguments_.join(" "));
  assert.equal(present(record(REPOSITORY, ["ls-files", "--", "docs/"]), "the record answer for the docs folder").trim(), git("ls-files", "--", "docs/").trim());
  assert.throws(() => record(REPOSITORY, ["ls-tree", "origin/main", "--"]), /origin\/main/);
});
