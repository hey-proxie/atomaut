/**
 * PORTED from a11ign/a11ign `packages/lab/src/packaging/` at 95cb57e33 (a11ign/a11ign#3106), where the tool's source was one slice of a
 * whole-tree walk and stopped being walked once the tool left. It now walks this tool's `src/` (source AND tests, off disk: see
 * `tool-source.ts`) and classifies against this tool's two helpers. Its first run here found two real unscrubbed spawns, in
 * `close-rows-full-form.test.ts` and `release-safety.test.ts`, both fixed in the same change; the rest of this header is the original.
 *
 * EVERY place in this repo that spawns `git` must scrub `GIT_*` from its environment, or be discovered
 * and refused — not just the eleven tests that left evidence when this went wrong.
 *
 * git EXPORTS `GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE` into every hook environment. On 2026-09-06 the
 * pre-push hook started running `npm test` with `GIT_DIR` set — because the audit row "nothing installs
 * the git hooks" had just been CLOSED — and a test that spawned git with `cwd` alone and an inherited
 * `env` operated on the REAL repository instead of its own throwaway one: `core.bare` flipped twice,
 * stray commits landed on real refs, and a test's own `git config user.name` was written into the real
 * repo and reused as author on 15 commits, six of them real work already on `origin/main`. **A closed
 * row created the exposure.**
 *
 * ## IT CAUGHT TWO AUTHORS IN ONE HOUR, 2026-09-07, AND THE TWO CASES ARE DIFFERENT
 *
 * A guard that catches two independent authors in an hour has earned the sentence, and the second case is
 * not the one it looks like.
 *
 * The FIRST is the case this test was written for: a new `gitCommonDirectory()` spawn (#201) that simply did not
 * route through the helper. Caught, fixed by routing it, done.
 *
 * The SECOND (#204) was not a careless author. `sandboxGitEnvironment` HAD been written on all three of that
 * change's spawns and verified by a green full suite — **it never reached the commit.** `git add` had run
 * before those edits, and `git commit` with no path arguments commits the INDEX, so the older staged
 * version went in while the working tree's fixes stayed behind. **This test caught a commit that did not
 * contain the fix its author had already written and verified.**
 *
 * ## The diagnostic rule underneath it, which generalises well past this test
 *
 * **A green local suite and a red CI on the same "commit" is the signal that the thing tested and the
 * thing committed are not the same object.** `npm test` reads the WORKING TREE; CI reads the COMMIT. When
 * those two disagree about what is supposedly identical code, the OBJECT is what differs — and nothing in
 * either output says so. The natural reading is "the guard found something I missed", and on #204 that
 * reading was wrong and cost a round trip.
 *
 * CLAUDE.md records the mirror image — *"`git commit -- <paths>` commits from the WORKING TREE — a staged
 * path not listed is silently dropped"*. This is the other door: **stage, then edit, then commit without
 * paths, and the edit is dropped instead.** Both are the index and the working tree disagreeing while every
 * tool reports success about the half it happens to read. It belongs beside that line in CLAUDE.md and is
 * recorded here meanwhile, because that file is behind the authority ruling with four other units.
 *
 * Three test files (`pre-commit-hook`, `promotion-refuses-dirty`, `lab-reset-removal`) were where the
 * corruption left evidence, because they write. But eleven git-shelling tests existed, and read-only
 * ones are not exempt: a redirected `git status`/`git ls-files`/`git branch --list` does not corrupt
 * anything, it silently examines the WRONG repository and reports on it as though it were this one. And
 * the class is bigger than tests -- production code shells to git too (`code-drift.mjs`'s
 * `workerSourceDirty`, read via a redirected `git status`, would report a dirty worker checkout as
 * CLEAN). THREE is the instance; the population this test discovers is the class.
 *
 * DISCOVERED, never hand-listed: a hand-maintained "the files that spawn git" list is exactly the kind
 * of list a new call site slips past -- this repo's own recorded shape (CLAUDE.md, "A FACT STATED
 * TWICE"). Every `.ts`/`.mjs` file tracked in git is scanned, comments stripped first (the same reason
 * `exit-code-contract.test.ts`/`cli-flags.test.ts`/`rules-gate-export-divergence.test.ts` strip them: a
 * file that only MENTIONS spawning git in prose has not done it), for a call shaped
 * `<identifier>("git", ...)` -- broad enough to catch an indirected call site (`install-git-hooks.mjs`
 * calls `run("git", ...)` through an injected seam, not `execFileSync` directly) without being a list of
 * function names that a new wrapper could slip past.
 *
 * CLASSIFICATION, not a bare pass/fail: a discovered file is SAFE only if it imports one of the three
 * canonical scrubbing helpers (`packages/guards/src/git-env.ts`, `scripts/test-support/git-sandbox.ts`, or
 * `packages/worker-fleet/src/git-safe-env.mjs` -- the last one a DELIBERATE, disclosed duplicate forced
 * by worker-fleet's publish boundary, see that file's own header) AND actually calls it, not merely
 * imports it unused. A twelfth git-shelling file that imports nothing fails this test by name until
 * somebody classifies it -- which is the whole point: this walk is a census, and a classification is
 * only as good as the population it can actually see (a sibling lesson: `evidence-fields.test.ts`
 * reads a capture's fields at the top level and cannot see one wrapped in `.capture`, so 29 real records
 * were invisible to a working guard -- the same failure mode, a reader examining less than it believes,
 * one level along).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { stripComments } from "@hey-proxie/toolchain/lib/source-text";

import { trackedSourceFiles, unscrubbedCommands, usesCanonicalHelper } from "./spawn-census.ts";
import { COMMAND_IS_NOT_GIT, COMMAND_SUPPLIED_BY_OPERATOR, GIT_IS_DATA_NOT_A_SPAWN, GIT_IS_INJECTED_SEAM } from "./spawn-census/exemptions.ts";
import { CHILD_PROCESS_IMPORT, SPAWNS_GIT_THROUGH_EXPRESSION, spawnsGit } from "./spawn-census/population.ts";
import { spawnCommands } from "./spawn-census/spawn-commands.ts";

test("the discovery finds a non-trivial population -- vacuity guard for the walk itself", () => {
  const files = trackedSourceFiles();
  assert.ok(files.length > 200, `only found ${files.length} .ts/.mjs files in the tool -- the walk is broken`);
  const spawningGit = files.filter((f) => spawnsGit(stripComments(f.text)));
  assert.ok(spawningGit.length >= 60,
    `only found ${spawningGit.length} git-spawning file(s), fewer than the 78 measured at the port -- the `
    + `discovery pattern itself is probably broken, not the population shrinking`);
});

test("every GIT_IS_DATA_NOT_A_SPAWN entry names a real file that genuinely CANNOT spawn -- the exemption "
  + "is not a bypass", () => {
  const tracked = new Map(trackedSourceFiles().map((f) => [f.path, f.text]));
  for (const [file, reason] of Object.entries(GIT_IS_DATA_NOT_A_SPAWN)) assertDataNotASpawn(file, reason, tracked);
});

function assertDataNotASpawn(file: string, reason: string, tracked: Map<string, string>): void {
  assert.ok(tracked.has(file),
    `${file} is exempted but is not a tracked source file -- a stale exemption hides the next real one`);
  const executable = stripComments(tracked.get(file) ?? "");
  assert.ok(spawnsGit(executable),
    `${file} is exempted from a rule it no longer trips -- delete the entry rather than carrying it`);
  assert.ok(!CHILD_PROCESS_IMPORT.test(executable),
    `${file} DOES import node:child_process, so "the literal is data" is false and this exemption is `
    + "hiding a real unscrubbed spawn -- the exact failure this whole test exists to prevent");
  assert.ok(reason.trim().length > 40,
    `${file}'s exemption needs a reason a reader can check, not a placeholder`);
}

test("every GIT_IS_INJECTED_SEAM entry spawns no git itself -- its git goes through the injected seam, and the seam's default scrubs", () => {
  const tracked = new Map(trackedSourceFiles().map((f) => [f.path, f.text]));
  for (const [file, reason] of Object.entries(GIT_IS_INJECTED_SEAM)) assertInjectedSeamSpawnsNoGit(file, reason, tracked);
});

function assertInjectedSeamSpawnsNoGit(file: string, reason: string, tracked: Map<string, string>): void {
  assert.ok(tracked.has(file), `${file} is exempted but is not a tracked source file -- a stale exemption hides the next real one`);
  const executable = stripComments(tracked.get(file) ?? "");
  assert.ok(!/\b(?:execFileSync|execFile|spawnSync|spawn|execSync)\(\s*["']git["']/.test(executable),
    `${file} spawns git directly, so the injected seam is not what runs it -- the exemption is hiding a real unscrubbed spawn`);
  assert.ok(reason.trim().length > 40, `${file}'s exemption needs a reason a reader can check, not a placeholder`);
}

test("every git-spawning file imports and USES a canonical GIT_* scrubbing helper", () => {
  const unclassified: string[] = [];
  for (const { path: file, text } of trackedSourceFiles()) {
    if (isUnscrubbedGitSpawner(file, text)) unclassified.push(file);
  }
  assert.deepEqual(unclassified, [],
    `${unclassified.length} file(s) spawn git without scrubbing GIT_* through a canonical helper -- this `
    + "is the exact shape that let a leaked GIT_DIR redirect a spawned git call onto the real repository "
    + `on 2026-09-06 (docs/backlog.md, 'a closed row created the exposure'):\n`
    + unclassified.map((f) => `  ${f}`).join("\n"));
});

function isUnscrubbedGitSpawner(file: string, text: string): boolean {
  const executable = stripComments(text);
  if (!spawnsGit(executable) || Object.hasOwn(GIT_IS_DATA_NOT_A_SPAWN, file) || Object.hasOwn(GIT_IS_INJECTED_SEAM, file)) return false;
  return !usesCanonicalHelper(executable);
}

test("every spawn whose command can be git, and is not a literal, is scrubbed or exempted with a reason", () => {
  const problems = trackedSourceFiles().flatMap(({ path: file, text }) => unscrubbedCommands(file, stripComments(text)));
  assert.deepEqual(problems, [],
    `${problems.length} spawn command(s) are not proven not git, and their file neither scrubs nor is exempted:\n`
    + problems.map((problem) => `  ${problem}`).join("\n"));
});

test("every COMMAND_IS_NOT_GIT and COMMAND_SUPPLIED_BY_OPERATOR entry names a real file with an unresolved command and no git spawn -- the exemption is not a bypass", () => {
  const tracked = new Map(trackedSourceFiles().map((f) => [f.path, f.text]));
  const exemptions = { ...COMMAND_IS_NOT_GIT, ...COMMAND_SUPPLIED_BY_OPERATOR };
  for (const [file, reason] of Object.entries(exemptions)) assertCommandExemption(file, reason, tracked);
});

function assertCommandExemption(file: string, reason: string, tracked: Map<string, string>): void {
  assert.ok(tracked.has(file), `${file} is exempted but is not a tracked source file -- a stale exemption hides the next real one`);
  const commands = spawnCommands(stripComments(tracked.get(file) ?? ""));
  assert.ok(commands.some((command) => command.verdict === "unresolved"),
    `${file} is exempted from a rule it no longer trips -- delete the entry rather than carrying it`);
  assert.ok(commands.every((command) => command.verdict !== "git"),
    `${file} spawns something that can be git, so "the command is not git" is false -- the exemption is hiding a real unscrubbed spawn`);
  assert.ok(reason.trim().length > 40, `${file}'s exemption needs a reason a reader can check, not a placeholder`);
}

test("the spawn census sees the unresolved commands -- vacuity guard for the classifier", () => {
  const unresolved = trackedSourceFiles()
    .flatMap((f) => spawnCommands(stripComments(f.text)))
    .filter((command) => command.verdict === "unresolved");
  assert.ok(unresolved.length >= 90, `only ${unresolved.length} unresolved spawn command(s) -- the classifier is probably matching nothing`);
});


test("MUTATION: a file spawning git with no helper import is CAUGHT, not silently passed", () => {
  const fixture = 'import { execFileSync } from "node:child_process";\n'
    + 'execFileSync("git", ["status"], { cwd: "/tmp" });\n';
  assert.ok(spawnsGit(stripComments(fixture)), "the discovery pattern must match a plain git spawn");
  assert.ok(!usesCanonicalHelper(stripComments(fixture)),
    "a file with no canonical-helper import must not be classified SAFE");
});

test("MUTATION: an import with no actual call is NOT classified SAFE -- 'imported' is not 'used'", () => {
  const fixture = 'import { execFileSync } from "node:child_process";\n'
    + 'import { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-env";\n'
    + 'execFileSync("git", ["status"], { cwd: "/tmp" });\n';
  assert.ok(spawnsGit(stripComments(fixture)));
  assert.ok(!usesCanonicalHelper(stripComments(fixture)),
    "importing sandboxGitEnv without calling it must not satisfy the check -- an unused import guards nothing");
});

test("MUTATION: a call with no import of the helper is NOT classified SAFE -- a local `sandboxGitEnv` is not the canonical one", () => {
  const fixture = 'import { execFileSync } from "node:child_process";\n'
    + 'const sandboxGitEnvironment = () => ({ ...process.env });\n'
    + 'execFileSync("git", ["status"], { cwd: "/tmp", env: sandboxGitEnv() });\n';
  assert.ok(spawnsGit(stripComments(fixture)));
  assert.ok(!usesCanonicalHelper(stripComments(fixture)), "calling a function by the helper's name is not importing the helper");
  const withOtherImport = stripComments(fixture.replace("const sandboxGitEnv", 'import { x } from "./not-git-env-at-all.ts";\nconst sandboxGitEnv'));
  assert.ok(!usesCanonicalHelper(withOtherImport),
    "a specifier that merely CONTAINS the helper's name is not the helper");
});

test("MUTATION: an indirected call through an injected seam is still discovered", () => {
  const fixture = 'const run = (cmd, args, opts) => execFileSync(cmd, args, opts);\n'
    + 'run("git", ["config", "core.hooksPath", "x"], { cwd: "/repo" });\n';
  assert.ok(spawnsGit(stripComments(fixture)),
    "the discovery must see through a one-level indirection to the literal git call");
});

test("MUTATION: a git spawn whose first argument is an expression naming git is discovered (the env-var fallback a literal cannot see)", () => {
  const fixture = 'import { spawnSync } from "node:child_process";\n'
    + 'spawnSync(process.env.GIT ?? "git", ["status"], { cwd: "/tmp" });\n';
  assert.ok(spawnsGit(stripComments(fixture)), "a first argument that can still be git must be discovered");
  assert.ok(!usesCanonicalHelper(stripComments(fixture)), "and an unscrubbed one is not classified SAFE");
  assert.match(unscrubbedCommands("src/fixture.ts", stripComments(fixture)).join("\n"), /resolves to git/,
    "and the failure says it resolves to git, not that it cannot be told");
});

/** The import that makes a fixture able to spawn at all; every spawn fixture below starts with it. */
const SPAWN_IMPORT = 'import { spawnSync } from "node:child_process";\n';

test("MUTATION: a spawn whose command is a variable bound to git is flagged, and says it resolves to git", () => {
  const problems = unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + 'const bin = "git";\nspawnSync(bin, ["status"], { cwd: "/tmp" });\n'));
  assert.equal(problems.length, 1, "the bound name must be followed to its literal");
  assert.match(problems[0], /resolves to git/);
});

test("MUTATION: a variable bound to git through two bindings is followed; a third is not, and says it cannot be shown not to be git", () => {
  const twoHops = unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + 'const a = "git";\nconst b = a;\nspawnSync(b, ["status"]);\n'));
  assert.match(twoHops.join("\n"), /resolves to git/);
  const threeHops = unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT
    + 'const a = "git";\nconst b = a;\nconst c = b;\nspawnSync(c, ["status"]);\n'));
  assert.match(threeHops.join("\n"), /cannot be shown not to be git/);
});

test("MUTATION: a variable the file does not bind is flagged, and says it cannot be shown not to be git", () => {
  const problems = unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + 'function run(cmd: string) {\n  spawnSync(cmd, ["status"]);\n}\n'));
  assert.equal(problems.length, 1, "a parameter is not a literal, so it cannot be waved through");
  assert.match(problems[0], /cannot be shown not to be git/);
});

test("MUTATION: a variable reassigned after its declaration is not proven not git", () => {
  const problems = unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + 'let bin = "node";\nbin = "git";\nspawnSync(bin, ["status"]);\n'));
  assert.match(problems.join("\n"), /cannot be shown not to be git/, "the second assignment is a use the declaration does not show");
});

test("NEGATIVE: a variable bound to a non-git value, and process.execPath, are not flagged", () => {
  assert.deepEqual(unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + 'const bin = "node";\nspawnSync(bin, ["-e", ""]);\n')), []);
  assert.deepEqual(unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + 'spawnSync(process.execPath, ["-e", ""]);\n')), []);
});

test("MUTATION: a template string naming git is flagged, one with a substitution is unresolved, and a plain non-git one is not flagged", () => {
  assert.match(unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + "spawnSync(`git`, [\"status\"]);\n")).join("\n"), /resolves to git/);
  assert.match(unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + "spawnSync(`${dir}/git`, [\"status\"]);\n")).join("\n"), /cannot be shown not to be git/);
  assert.deepEqual(unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + "spawnSync(`node`, [\"-e\", \"\"]);\n")), []);
});

test("MUTATION: a literal path ending in git is flagged, and an escape that spells git is not proven not git", () => {
  assert.match(unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + 'spawnSync("/usr/bin/git", ["status"]);\n')).join("\n"), /resolves to git/,
    "the last path segment is the program, so /usr/bin/git is git");
  assert.match(unscrubbedCommands("src/fixture.ts", stripComments(SPAWN_IMPORT + 'spawnSync("\\x67it", ["status"]);\n')).join("\n"), /cannot be shown not to be git/,
    "an escape spells git without the text showing it");
});

test("MUTATION: a call to a function whose name ends in spawn is not a spawn use of the name it is passed", () => {
  const fixture = SPAWN_IMPORT
    + 'const bin = "node";\n'
    + 'function respawn(bin: string) { return spawnSync(bin, ["status"], { cwd: "/tmp" }); }\n'
    + 'export const go = () => respawn(process.env.GIT_BIN ?? "git");\n';
  assert.match(unscrubbedCommands("src/fixture.ts", stripComments(fixture)).join("\n"), /cannot be shown not to be git/);
});

test("CONTROL: an unresolved command in a file that imports and calls the helper is classified SAFE", () => {
  const fixture = SPAWN_IMPORT
    + 'import { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-env";\n'
    + 'function run(cmd: string) {\n  spawnSync(cmd, ["status"], { env: sandboxGitEnv() });\n}\n';
  assert.deepEqual(unscrubbedCommands("src/fixture.ts", stripComments(fixture)), []);
});

test("NEGATIVE: a spawn of another program with a later \"git\" argument is not discovered as a git spawn", () => {
  const fixture = 'import { spawnSync } from "node:child_process";\n'
    + 'spawnSync(process.execPath, ["-e", "console.log(\\"git\\")"], { cwd: "/tmp" });\n';
  assert.ok(!SPAWNS_GIT_THROUGH_EXPRESSION.test(stripComments(fixture)),
    "only the first argument decides; the `git` in the script's text is not a git spawn");
});

test("CONTROL: a correctly classified file passes", () => {
  const fixture = 'import { execFileSync } from "node:child_process";\n'
    + 'import { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-env";\n'
    + 'execFileSync("git", ["status"], { cwd: "/tmp", env: sandboxGitEnv() });\n';
  assert.ok(spawnsGit(stripComments(fixture)));
  assert.ok(usesCanonicalHelper(stripComments(fixture)),
    "a file importing AND calling sandboxGitEnv must be classified SAFE, or every real file would fail too");
});

test("MUTATION: a file using withGitSandbox with no literal git call is still discovered, not invisible", () => {
  const fixture = 'import { withGitSandbox } from "@hey-proxie/toolchain/lib/git-sandbox";\n'
    + 'withGitSandbox((sandbox) => { sandbox.run(["status"]); });\n';
  assert.ok(spawnsGit(stripComments(fixture)),
    "a file that spawns git only through withGitSandbox, with no literal git call of its own, must still "
    + "be discovered -- and must also be classified SAFE, since going through the sandbox IS the fix");
  assert.ok(usesCanonicalHelper(stripComments(fixture)));
});

test("CONTROL: a file that never spawns git is simply not part of the population", () => {
  const fixture = 'export function addOne(n: number) { return n + 1; }\n';
  assert.ok(!spawnsGit(stripComments(fixture)));
});
