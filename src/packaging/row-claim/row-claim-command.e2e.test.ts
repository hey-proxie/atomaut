// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH; nothing imported reaches the real one
/**
 * `row-claim` AS A PROCESS: the few things only a child can show -- the entry starts, its guards let a current rule through, the outcome is on stdout with
 * its exit status, and a claim is on the registry. The rules are tested in process (`row-claim-one-row.test.ts`, `spare-claim-recorded-at-claim.test.ts`).
 * ONE copy of the tool's own closure is built for the file, because the copy is its own project and repository; the `gh` is a small stateful stub.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync, chmodSync, readFileSync, readdirSync, copyFileSync } from "node:fs";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { copyToolAndProject, importClosure, toolFile } from "../tool-copy/copied-tool-fixture.ts";
import type { CopiedRepository } from "./row-claim-command.e2e.types.ts";

const ENTRY = fileURLToPath(new URL("../../row-claim.ts", import.meta.url));
const SESSIONS_JSON = ".agent-org/roles/sessions.json";
const FIRST = 4069;
const SECOND = 4274;

const GH_STUB = `#!/bin/sh
case "$*" in
  *"api graphql"*"label=in-progress"*) printf '%s' '{"data":{"repository":{"issues":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}}}' ;;
  *"api repos/"*"/issues/"*"/"*) exit 1 ;;
  "api repos/"*"/issues/"*) if [ -f "$HOME/claimed" ]; then labels='{"name":"session:worker-9"},{"name":"in-progress"}'; else labels='{"name":"ready"}'; fi
    printf '{"number":1,"title":"A row","state":"open","labels":[%s]}' "$labels" ;;
  "issue edit"*"--add-label"*|*"--method PUT"*) : > "$HOME/claimed" ;;
  "issue comment"*|"label "*) : ;;
  "pr list"*) printf '[]' ;;
  *) exit 1 ;;
esac
`;

const DIR = mkdtempSync(join(tmpdir(), "row-claim-command-"));
const CHECKOUT = join(DIR, "checkout");
const COPY = copyClosureAsRepository();
after(() => removeFixture(DIR));

/**
 * The copy is of the working tree, so a mutation made there is the one under test, and it is a repo of its own, since the CLI refuses when it cannot ask whether its rule is current and an acceptance clone has no `origin/main`.
 * The fixture repo never auto-maintains, because `git commit` forks a detached maintenance child once a repo holds 100 loose objects, and that child can write into `.git` while the removal runs.
 * The rule directory is reached by a string that `localImports` cannot read.
 */
function copyClosureAsRepository(): CopiedRepository {
  const rules = readdirSync(toolFile("src/row-claim")).map((name) => toolFile(`src/row-claim/${name}`));
  const copy = copyToolAndProject(ENTRY, importClosure(ENTRY, rules), CHECKOUT);
  mkdirSync(join(CHECKOUT, dirname(SESSIONS_JSON)), { recursive: true });
  copyFileSync(join(HOME_CHECKOUT, SESSIONS_JSON), join(CHECKOUT, SESSIONS_JSON));
  const git = (...arguments_: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...arguments_], { cwd: CHECKOUT, env: sandboxGitEnvironment(), stdio: "pipe" });
  git("init", "--quiet");
  git("config", "maintenance.auto", "false");
  git("config", "gc.auto", "0");
  git("add", "-A");
  git("commit", "--quiet", "-m", "copy");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  writeFileSync(join(DIR, "gh"), GH_STUB);
  chmodSync(join(DIR, "gh"), 0o755);
  return copy;
}

/**
 * `row-claim claim <row>` as `worker-9`, in a home of its own.
 * @param home the instance's home, which holds its registry
 * @param row the row asked for
 */
function claim(home: string, row: number) {
  return spawnSync(process.execPath, [COPY.entry, "claim", String(row), "--session=worker-9"], {
    encoding: "utf8",
    env: { ...sandboxGitEnvironment(), ...COPY.env, HOME: home, PATH: `${DIR}:${process.env.PATH ?? ""}`, A11Y_POLICY_LAUNCH_REASON: "#4387 drives the CLI" },
  });
}

test("`row-claim claim` as a process records the spare's row, and refuses its second one with exit 1", () => {
  const home = mkdtempSync(join(DIR, "home-"));
  const registry = sparePathsFrom(join(home, ".cache/atomaut/wake-ledger")).registry;
  mkdirSync(dirname(registry), { recursive: true });
  writeFileSync(registry, `${JSON.stringify({ "worker-9": { spawnedAt: 1, rows: [] } })}\n`);

  const first = claim(home, FIRST);
  assert.doesNotMatch(first.stdout, /NOT CLAIMED/, `stdout ${first.stdout} stderr ${first.stderr}`);
  assert.deepEqual(JSON.parse(readFileSync(registry, "utf8"))["worker-9"].rows, [FIRST]);

  rmSync(join(home, "claimed"));
  const second = claim(home, SECOND);
  assert.match(second.stdout, /NOT CLAIMED: one instance, one row: worker-9 holds or has held #4069/, `stdout ${second.stdout} stderr ${second.stderr}`);
  assert.equal(second.status, 1);
});

const TEARDOWN_ATTEMPTS = 20;
const TEARDOWN_PAUSE_MS = 100;

/**
 * The writer is a separate process that keeps creating files under the fixture's `.git`, the shape of the detached maintenance child without depending on git's threshold.
 * Its sub-directory is made without `recursive`, because a recursive one would re-create the fixture after the removal under test had finished.
 */
const GIT_WRITER = `
  const { writeFileSync, mkdirSync } = require("node:fs");
  const dir = process.argv[1];
  const until = Date.now() + 600;
  for (let i = 0; Date.now() < until; i++) {
    try {
      try { mkdirSync(dir + "/d" + (i % 7)); } catch (error) { if (error.code !== "EEXIST") throw error; }
      writeFileSync(dir + "/d" + (i % 7) + "/w" + i, "x");
    } catch (error) { process.exit(0); }
  }
`;

test("#2606 POSITIVE CONTROL: teardown completes while a writer is still creating files inside the fixture's `.git`", () => {
  const directory = mkdtempSync(join(tmpdir(), "row-claim-one-row-"));
  const objects = makeObjectsDirectory(directory);
  const writer = spawn(process.execPath, ["-e", GIT_WRITER, objects], { stdio: "ignore" });
  try {
    assertWriterStarts(objects);
    assertRemovalSurvivesWriter(directory);
  } finally {
    writer.kill();
    removeFixture(directory);
  }
});

function makeObjectsDirectory(directory: string): string {
  const objects = join(directory, "checkout/.git/objects");
  mkdirSync(objects, { recursive: true });
  return objects;
}

function assertWriterStarts(objects: string): void {
  for (const deadline = Date.now() + 5000; readdirSync(objects).length === 0; ) {
    assert.ok(Date.now() < deadline, "the writer never started, so this control would prove nothing");
  }
}

function assertRemovalSurvivesWriter(directory: string): void {
  removeFixture(directory);
  assert.equal(existsSync(directory), false, "the fixture is gone although a writer was inside it when removal began");
}

/**
 * The value of one git setting in the fixture repo.
 * @param key the name of the git setting
 */
const config = (key: string) => execFileSync("git", ["config", "--get", key], { cwd: CHECKOUT, env: sandboxGitEnvironment(), encoding: "utf8" }).trim();

test("#2606: the fixture repo is created with auto-maintenance OFF, so no detached git child outlives its commit", () => {
  assert.ok(COPY.entry.startsWith(DIR), "the copy is the one this test built");
  assert.equal(config("maintenance.auto"), "false");
  assert.equal(config("gc.auto"), "0");
});

/**
 * The whole removal is retried while something is still writing, because `rmSync`'s own `maxRetries` re-runs `rmdir` without emptying the directory again (measured on Node 22.22.1), so a file written after the scan fails every retry.
 * Only running the whole removal again sees the new entry.
 * @param directory the fixture directory to remove
 */
function removeFixture(directory: string): void {
  for (let attempt = 1; ; attempt++) {
    if (removeOnce(directory, attempt)) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, TEARDOWN_PAUSE_MS);
  }
}

function removeOnce(directory: string, attempt: number): boolean {
  try {
    rmSync(directory, { recursive: true, force: true });
    return true;
  } catch (error) {
    if (attempt === TEARDOWN_ATTEMPTS || (error as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw error;
    return false;
  }
}
