// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a fixture git repository in a temp directory and a stand-in tool folder; nothing real is touched (a11ign#5127)
/** What crash recovery does that needs the real thing: git's repair of an emptied object, and the order `ceo` is woken with. Git writes its objects read-only, so the test removes a loose object before it writes the empty file in its place. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { sandboxGitEnv as sandboxGitEnvironment } from "./lib/git-env.ts";
import { emptyGitFiles, repairGit, wakeCeoThrough } from "./crash-recover.ts";
import type { ExitStatusError } from "./crash-recover.types.ts";

const made: string[] = [];
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

const git = (cwd: string, arguments_: string[]) => {
  try { return { ok: true, out: execFileSync("git", arguments_, { cwd, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] }) }; } catch (error) { return { ok: false, out: String(error) }; }
};
const sh = (cwd: string, ...arguments_: string[]) => execFileSync("git", arguments_, { cwd, encoding: "utf8", env: sandboxGitEnvironment({ GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }) });

/** An `origin` and a clone of it, with `project.json` and `notes.md` committed non-empty. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "crash-recover-"));
  made.push(root);
  const origin = join(root, "origin");
  mkdirSync(origin);
  sh(origin, "init", "-q", "-b", "main");
  writeFileSync(join(origin, "project.json"), '{"a":1}\n');
  writeFileSync(join(origin, "notes.md"), "notes\n");
  writeFileSync(join(origin, "empty-by-design.txt"), "");
  sh(origin, "add", "-A");
  sh(origin, "commit", "-q", "-m", "init");
  const clone = join(root, "clone");
  sh(root, "clone", "-q", origin, clone);
  return { root, origin, clone };
}

test("an empty loose object is moved aside and refetched, fsck is clean, and the moved file is kept", () => {
  const { root, clone } = fixture();
  const sha = sh(clone, "rev-parse", "HEAD:notes.md").trim();
  const loose = join(clone, ".git/objects", sha.slice(0, 2), sha.slice(2));
  rmSync(loose);
  writeFileSync(loose, "");
  assert.equal(git(clone, ["cat-file", "-p", sha]).ok, false, "control: the corruption is real before the repair");
  assert.deepEqual(emptyGitFiles(join(clone, ".git")).filter((f) => f === loose), [loose]);
  const repair = repairGit({ checkout: clone, git, aside: join(root, "aside") });
  assert.equal(repair.moved >= 1, true);
  assert.equal(repair.fetched, true);
  assert.equal(repair.fsck, "clean");
  assert.equal(git(clone, ["cat-file", "-p", sha]).out, "notes\n", "the object is back");
  assert.equal(readdirSync(join(root, "aside", "clone")).some((n) => n.includes(sha.slice(2))), true, "moved aside, not deleted");
});

/** A tool folder whose `bin.ts` notes its arguments beside itself and exits with the number its order's text names. */
function toolExitingAsTold(): string {
  const tool = mkdtempSync(join(tmpdir(), "crash-wake-"));
  made.push(tool);
  mkdirSync(join(tool, "src"), { recursive: true });
  writeFileSync(join(tool, "src/bin.ts"), "import { writeFileSync } from \"node:fs\";\nwriteFileSync(new URL(\"args\", import.meta.url), JSON.stringify(process.argv.slice(2)));\nprocess.exit(Number(process.argv[4]));\n");
  return tool;
}

test("HEY-79: waking ceo with an order `prompt:session` queued is no failure, and one it refused is", () => {
  const tool = toolExitingAsTold();
  wakeCeoThrough(tool, tool, "0");
  wakeCeoThrough(tool, tool, "2");
  const recorded = readFileSync(join(tool, "src/args"), "utf8");
  assert.deepEqual(JSON.parse(recorded), ["prompt:session", "ceo", "2", "--needs-decision"]);
  assert.throws(() => wakeCeoThrough(tool, tool, "1"), (error: ExitStatusError) => error.status === 1);
});
