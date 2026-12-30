/** The row-file fixture answers `git ls-files -- <prefix>` itself; this holds that answer to real git's. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { listedUnder } from "./row-file-fixture/scratch-project-fixture.ts";

const TRACKED = ["docs/a.md", "src/lib/b.ts", "src/lib/c.ts", "src/library.ts", "top.txt"];
const PREFIXES = ["src/lib", "src/lib/", "src/lib/b.ts", "src", "docs/", "top.txt", "src/li", "nothing", "src//", "docs/adr//"];

const repository = mkdtempSync(join(tmpdir(), "row-file-listing-"));
after(() => rmSync(repository, { recursive: true, force: true }));

test("the fixture's `ls-files -- <prefix>` answer is real git's, for a file, a folder and a prefix naming neither", () => {
  for (const file of TRACKED) {
    mkdirSync(dirname(join(repository, file)), { recursive: true });
    writeFileSync(join(repository, file), "");
  }
  fixtureGit(repository, "init", "-q");
  fixtureGit(repository, "add", "-A");
  for (const prefix of PREFIXES) assert.equal(listedUnder(TRACKED, prefix), fixtureGit(repository, "ls-files", "--", prefix), prefix);
});
