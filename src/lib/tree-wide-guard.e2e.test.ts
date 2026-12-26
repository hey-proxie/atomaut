// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `git` and `node --test` run in temporary folders
/** #1503: the discovery over a real repository and the verdict read off a real `node --test`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runTreeWideGuards, treeWideGuardFilesIn } from "./guards/tree-wide-guard-org-side.ts";
import { sandboxGitEnvironment } from "./git-environment.ts";
import { compareCodeUnits } from "./code-unit-order.ts";
import { temporaryDirectory } from "./temporary-fixture.ts";

const MARKED = `import { test } from "node:test";\nimport { declareTreeWideGuard } from "@hey-proxie/toolchain/lib/tree-wide-guard";\ndeclareTreeWideGuard();\ntest("x", () => {});\n`;

test("(1503 b) discovery reads the checkout at `cwd`, not the process's: a real git repository, one marked file and one twin", () => {
  const repository = temporaryDirectory("tree-wide-guard-1503-");
  mkdirSync(join(repository, "packages/guards"), { recursive: true });
  writeFileSync(join(repository, "packages/guards/leak.test.ts"), MARKED);
  writeFileSync(join(repository, "packages/guards/plain.test.ts"), MARKED.replace("declareTreeWideGuard();\n", ""));
  writeFileSync(join(repository, "untracked.test.ts"), MARKED);
  const git = (...arguments_: string[]) => execFileSync("git", arguments_, { cwd: repository, encoding: "utf8", env: sandboxGitEnvironment() });
  git("init", "-q");
  git("add", "packages");
  assert.deepEqual(treeWideGuardFilesIn(repository), ["packages/guards/leak.test.ts"], "the marked tracked file, and neither its twin nor the untracked one");
  assert.deepEqual(treeWideGuardFilesIn(repository, { lsFiles: () => "", readFile: () => MARKED }), [], "NEGATIVE CONTROL: a listing that is empty finds none");
});

test("(1503 c) the runner reads the VERDICT off node --test: a pass, a failure, and a file that ran nothing (exit 0, zero tests) which is NOT a pass", () => {
  const directory = temporaryDirectory("tree-wide-guard-1503-run-");
  const write = (name: string, body: string) => writeFileSync(join(directory, name), body);
  write("ok.test.js", `import { test } from "node:test";\ntest("fine", () => {});\n`);
  write("bad.test.js", `import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("broken", () => { assert.equal(1, 2); });\n`);
  write("empty.test.js", `export const nothing = 1;\n`);
  const ok = runTreeWideGuards(["ok.test.js"], directory);
  assert.equal(ok.ok, true, ok.lines.join("\n"));
  assert.ok(ok.ran >= 1);
  const bad = runTreeWideGuards(["ok.test.js", "bad.test.js"], directory);
  assert.equal(bad.ok, false);
  assert.ok(bad.lines.some((line) => /fail 1|✖/.test(line)), `names the failure: ${bad.lines.join(" | ")}`);
  const empty = runTreeWideGuards(["empty.test.js"], directory);
  assert.equal(empty.ok, false, "exit 0 over zero tests is not a pass");
  assert.match(empty.lines.join("\n"), /empty.test.js ran nothing/);
  assert.equal(runTreeWideGuards(["ok.test.js", "empty.test.js"], directory).ok, false, "one empty guard among passing ones still refuses");
  mkdirSync(join(directory, "packages/guards/src"), { recursive: true });
  write("packages/guards/src/nested-empty.test.js", `export const nothing = 1;\n`);
  const nested = runTreeWideGuards(["packages/guards/src/nested-empty.test.js"], directory);
  assert.equal(nested.ok, false, "a nested path is read the same way as a bare one");
  assert.match(nested.lines.join("\n"), /nested-empty.test.js ran nothing/);
  const seen: Record<string, string | undefined> = {};
  runTreeWideGuards(["ok.test.js"], directory, { env: { PATH: "/usr/bin", [`GH_TOKEN`]: "t", [`GITHUB_TOKEN`]: "t", NPM_CONFIG_PAT: "p", KEEP: "k" },
    spawn: (_c, _a, options: any) => { Object.assign(seen, options.env); return { status: 0, stdout: "✔ a real test (1ms)\nℹ tests 1\nℹ fail 0\n" }; } });
  assert.deepEqual(Object.keys(seen).toSorted(compareCodeUnits), ["KEEP", "PATH"], "tokens and secrets are not handed to a pull request's test code");
  const slow = runTreeWideGuards(["ok.test.js"], directory, { spawn: () => ({ status: null, error: Object.assign(new Error("spawnSync ETIMEDOUT"), { code: "ETIMEDOUT" }) }) });
  assert.equal(slow.timedOut, true);
  assert.equal(slow.ok, false);
});
