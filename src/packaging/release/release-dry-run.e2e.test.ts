// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * A PULL REQUEST THAT CHANGES HOW THE TREE INSTALLS DRY-RUNS THE RELEASE'S VERSION STEP, AND THE CONSUMER'S INSTALL OF THE CANDIDATE.
 *
 * agent-org#871 changed the install, passed CI, and the first sign was five failed releases on `main`: the shared `release-per-merge.yml` switched to the repository's own `changeset` once
 * a lockfile existed, and the lockfile named none. Nothing on the pull request ran the release's path. `ci.yml`'s `release-dry-run` job now does, when the change touches `package.json`,
 * `pnpm-lock.yaml`, `.npmrc` or `.github/workflows/`, and its second step is the install a11ign's `scripts/agent-org-newest-tag.ts` makes of a tag (`pnpm install --frozen-lockfile
 * --ignore-scripts` when the tree has a lockfile): atomaut must not publish a tag its consumer cannot install.
 *
 * Two kinds of check (the STRUCTURE one is in `release-dry-run.test.ts`), because a workflow that reads right and does the wrong thing is the expensive shape here:
 *   - STRUCTURE, as functions over the parsed workflow returning what is wrong, each also run on a copy with exactly that thing broken (an emptiness assertion passes on an empty population);
 *   - BEHAVIOUR, the job's own `run:` scripts executed by bash in fixture repositories: the paths that trigger it, the fixture whose lockfile omits `@changesets/cli` (#885's shape) failing,
 *     and the consumer's install failing on a lockfile that disagrees with `package.json`.
 * The scripts are taken from the file and not copied here, so a change to what the job runs changes what this runs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-sandbox";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { importHistory } from "../fixtures/git-history.ts";
import { CI, consumerStep, jobOf, releaseCall, touchedStep, versionStep } from "./release-dry-run-fixture.ts";
import type { Step } from "./release-dry-run-fixture.types.ts";
import type { BranchesOfOneBase, Fixture, ShimPaths, StepRunOptions, TouchedCase } from "./release-dry-run.e2e.types.ts";

const SCRATCH = temporaryDirectoryForFile("release-dry-run-");
const REAL_PNPM = spawnSync("bash", ["-c", "command -v pnpm"], { encoding: "utf8" }).stdout.trim();
const counter = { next: 0 };
const fresh = (label: string): string => { const directory = join(SCRATCH, `${label}-${counter.next++}`); mkdirSync(directory, { recursive: true }); return directory; };

const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
function assertTouchedOutput({ path, dir }: TouchedCase, outputs: string): void {
  const ran = runStep(touchedStep(CI), dir);
  assert.equal(ran.status, 0, `${path}: ${ran.output}`);
  assert.equal(ran.outputs, outputs, `${path} should give ${outputs}`);
}

const STUB_CLI = { "stub-cli/package.json": JSON.stringify({ name: "@changesets/cli", version: "3.0.1", bin: { changeset: "cli.js" } }), "stub-cli/cli.js": '#!/usr/bin/env node\nconsole.log("stub changeset", process.argv.slice(2).join(" "));\n' };
const LOCKFILE_HEAD = "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n";
/** The lockfile of a tree that declares `@changesets/cli` (here a `link:` to a stub, so the install needs no registry). */
const LOCK_WITH_CLI = `${LOCKFILE_HEAD}  .:\n    devDependencies:\n      '@changesets/cli':\n        specifier: link:./stub-cli\n        version: link:stub-cli\n`;
/** #885's shape: a lockfile exists, and it names no `@changesets/cli`, so the release's `pnpm exec changeset` has nothing to run. */
const LOCK_WITHOUT_CLI = `${LOCKFILE_HEAD}  .: {}\n`;

/**
 * A repository whose last commit changes `changedPath` on top of a base commit: what a pull request's merge ref looks like to `git diff HEAD^1 HEAD`.
 * The change is a blank line, because git records it and every fixture format accepts it. No file is checked out: the steps clone it, or ask git for the diff.
 * @param kind the fixture to build, one of the kinds `files` takes
 * @param changedPath the file the last commit adds a blank line to
 */
function repository(kind: Fixture, changedPath: string): string {
  const directory = fresh("repo");
  const base = baseFiles(kind);
  importHistory(directory, [
    { ref: "refs/heads/main", message: "base", files: base },
    { ref: "refs/heads/main", message: "change", files: { [changedPath]: `${base[changedPath] ?? ""}\n` } },
  ]);
  return directory;
}

const baseFiles = (kind: Fixture): Record<string, string> => ({ ...files(kind), "src/a.ts": "export const a = 1;\n" });

/**
 * One repository for all the paths `touched` is asked about: each is a branch off the same base, and `HEAD` is pointed at one without a checkout.
 * @param paths the file each branch's one commit changes
 */
function branchesOfOneBase(paths: readonly string[]): BranchesOfOneBase {
  const directory = fresh("touched");
  const base = baseFiles("with-cli");
  importHistory(directory, [
    { ref: "refs/heads/main", message: "base", files: base },
    ...paths.map((path, index) => ({ ref: `refs/heads/case-${index}`, message: "change", from: 1, files: { [path]: `${base[path] ?? ""}\n` } })),
  ]);
  return { dir: directory, on: (index) => { writeFileSync(join(directory, ".git", "HEAD"), `ref: refs/heads/case-${index}\n`); return directory; } };
}

/**
 * The files of one fixture. `lockfile-disagrees` declares a dependency its lockfile does not, which `pnpm install --frozen-lockfile` refuses (ERR_PNPM_OUTDATED_LOCKFILE).
 * @param kind the fixture to build
 */
function files(kind: Fixture): Record<string, string> {
  const dependsOnCli = JSON.stringify({ name: "fixture", version: "1.0.0", private: true, devDependencies: { "@changesets/cli": "link:./stub-cli" } });
  const bare = JSON.stringify({ name: "fixture", version: "1.0.0", private: true });
  switch (kind) {
    case "with-cli": return { "package.json": dependsOnCli, "pnpm-lock.yaml": LOCK_WITH_CLI, ...STUB_CLI };
    case "without-cli": return { "package.json": bare, "pnpm-lock.yaml": LOCK_WITHOUT_CLI };
    case "no-lockfile": return { "package.json": bare };
    case "lockfile-disagrees": return { "package.json": dependsOnCli, "pnpm-lock.yaml": LOCK_WITHOUT_CLI, ...STUB_CLI };
  }
}

function runStep(step: Step, cwd: string, options: StepRunOptions = {}) {
  assert.ok(step.run, "the step to run was not found in ci.yml");
  const { dir, log } = shims(options);
  const outputFile = join(dir, "github-output");
  writeFileSync(outputFile, "");
  const script = join(dir, "step.sh");
  writeFileSync(script, step.run);
  const runner = fresh("runner-temp");
  const result = spawnSync("bash", ["-e", script], {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...sandboxGitEnv(GIT_ENV), ...jobOf(CI).env, PATH: `${dir}:${process.env.PATH}`, CI: "true", GITHUB_WORKSPACE: cwd, RUNNER_TEMP: runner, GITHUB_OUTPUT: outputFile, SHIM_LOG: log },
  });
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    outputs: readFileSync(outputFile, "utf8").trim(),
    calls: readFileSync(log, "utf8").split("\n").filter(Boolean),
  };
}

/**
 * Recorders: a command named here logs its argv to `$SHIM_LOG`; `npx pnpm@<v> ...` runs the real pnpm (offline fixtures need no registry), and any other npx is refused.
 * @param options the recorder settings
 * @param options.fake the commands that log and exit 0 instead of running
 */
function shims(options: StepRunOptions = {}): ShimPaths {
  const directory = fresh("shims");
  const log = join(directory, "log");
  writeFileSync(log, "");
  const script = (name: string, body: string) => { writeFileSync(join(directory, name), `#!/bin/bash\n${body}\n`); chmodSync(join(directory, name), 0o755); };
  script("npx", `echo "npx $*" >> "$SHIM_LOG"\ncase "$1" in pnpm@*) shift; exec "${REAL_PNPM}" "$@";; esac\necho "unexpected npx $*" >&2; exit 97`);
  script("pnpm", `echo "pnpm $*" >> "$SHIM_LOG"\n${options.fake?.includes("pnpm") ? "exit 0" : `exec "${REAL_PNPM}" "$@"`}`);
  script("npm", `echo "npm $*" >> "$SHIM_LOG"\nexit 0`);
  return { dir: directory, log };
}

test("pnpm is on PATH for the behaviour checks (the suite job installs it before the tests; a runner image carries npm, not pnpm)", () => {
  assert.ok(REAL_PNPM, "pnpm is not on PATH, so every behaviour check below would run nothing");
});

test("`touched` is true for each of the four paths and false for a change that cannot move the install", () => {
  const cases: Array<[string, boolean]> = [
    ["package.json", true],
    ["pnpm-lock.yaml", true],
    [".npmrc", true],
    [".github/workflows/ci.yml", true],
    [".github/workflows/some-new-workflow.yml", true],
    ["src/a.ts", false],
    ["README.md", false],
    ["src/fixtures/package.json", false],
    ["package.json.md", false],
    [".github/CODEOWNERS", false],
  ];
  const repository = branchesOfOneBase(cases.map(([path]) => path));
  for (const [index, [path, expected]] of cases.entries()) {
    assertTouchedOutput({ path, dir: repository.on(index) }, `touched=${expected}`);
  }
  assert.ok(cases.some(([, expected]) => expected) && cases.some(([, expected]) => !expected));
});

test("the version step passes on a tree whose lockfile carries @changesets/cli, in the release's order", () => {
  const ran = runStep(versionStep(CI), repository("with-cli", "package.json"));
  assert.equal(ran.status, 0, ran.output);
  assert.match(ran.output, /stub changeset version/, "the repository's own `changeset version` was not what ran");
  const pnpmCalls = ran.calls.filter((c) => c.startsWith("pnpm "));
  assert.deepEqual(pnpmCalls, ["pnpm install --frozen-lockfile", "pnpm exec changeset version", "pnpm install --lockfile-only"]);
});

test("the version step FAILS on a fixture whose lockfile omits @changesets/cli (agent-org#885)", () => {
  const ran = runStep(versionStep(CI), repository("without-cli", "pnpm-lock.yaml"));
  assert.notEqual(ran.status, 0, `the dry run passed a tree whose release would fail:\n${ran.output}`);
  assert.match(ran.output, /changeset/);
  assert.ok(ran.calls.includes("pnpm exec changeset version"), `the version command never ran: ${ran.calls}`);
});

test("a tree with no lockfile takes the release's `pnpm dlx @changesets/cli@<version> version` path", () => {
  const ran = runStep(versionStep(CI), repository("no-lockfile", "package.json"), { fake: ["pnpm"] });
  assert.equal(ran.status, 0, ran.output);
  assert.deepEqual(ran.calls.filter((c) => c.startsWith("pnpm ")), [`pnpm dlx @changesets/cli@${String(releaseCall()["changesets-version"])} version`]);
});

test("the consumer step installs a tree with a lockfile as `pnpm@<release's pnpm> install --frozen-lockfile --ignore-scripts`", () => {
  const ran = runStep(consumerStep(CI), repository("with-cli", "package.json"));
  assert.equal(ran.status, 0, ran.output);
  assert.deepEqual(ran.calls, [`npx pnpm@${String(releaseCall()["pnpm-version"])} install --frozen-lockfile --ignore-scripts`]);
});

test("the consumer step FAILS where the lockfile disagrees with package.json, which a consumer's frozen install refuses", () => {
  const ran = runStep(consumerStep(CI), repository("lockfile-disagrees", "package.json"));
  assert.notEqual(ran.status, 0, `the consumer's install passed a tree it cannot install:\n${ran.output}`);
  assert.ok(ran.calls.some((c) => c.includes("--frozen-lockfile --ignore-scripts")), `the frozen install never ran: ${ran.calls}`);
});

test("the consumer step falls back to npm's fresh resolution for a tree with no lockfile, as the consumer does", () => {
  const ran = runStep(consumerStep(CI), repository("no-lockfile", "package.json"));
  assert.equal(ran.status, 0, ran.output);
  assert.deepEqual(ran.calls, ["npm install --no-save --no-package-lock --ignore-scripts --no-audit --no-fund"]);
});
