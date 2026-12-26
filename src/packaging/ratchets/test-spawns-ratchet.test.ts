// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs this tree's ESLint over text it hands it, reads JSON and source off disk, and runs `git` in a sandbox repository; nothing reaches `gh`, `herdr` or the network
/**
 * A test starts a program, or makes a git repository, only through a shared helper (`eslint.config.ts`'s test-spawn ban), and `test-spawns.baseline.json`, the test files that do not yet, only shrinks.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { withGitSandbox } from "../../lib/git/git-sandbox.ts";
import { entriesOf, grownEntries, renamedSince } from "../moved-entries/moved-entries-fixture.ts";
import { branchOffList, restrictedSyntaxReports, ROOT, textAtBase } from "./shrinking-list-fixture.ts";
import type { Condition } from "../suite-slots/suite-slot-hold.types.ts";
import type { BaselineFile, BaselineGrowth } from "./test-spawns-ratchet.types.ts";

const BASELINE_FILE = "test-spawns.baseline.json";
const ESLINT_TIMEOUT_MS = 300_000;
/** What each ban's message starts with, so one is told from the other. */
const TEST_BAN = /^A test starts a program or makes a git repository only through a shared helper/;
const BOARD_BAN = /^A11-433: a synchronous spawn or herdr call holds the board loop/;
/** How many files the first baseline listed: the most it may hold wherever no base can be read. Lower it when the list has shrunk a long way. */
const FIRST_COUNT = 369;

const filesIn = (text: string): string[] => (JSON.parse(text) as BaselineFile).files;
const listed = (): string[] => filesIn(readFileSync(join(ROOT, BASELINE_FILE), "utf8"));
const listText = (files: readonly string[]): string => JSON.stringify({ files });

/** Which of `files` no longer breaks the rule: each file's own text is linted under a name the list does not hold. */
function noLongerNeeded(files: readonly string[]): string[] {
  const reports = restrictedSyntaxReports(files.map((file) => ({ filePath: join(dirname(file), "test-spawns-probe.test.ts"), text: readFileSync(join(ROOT, file), "utf8") })));
  return files.filter((_, at) => reports[at]!.every((message) => !TEST_BAN.test(message)));
}

const REFUSED: Readonly<Record<string, string>> = {
  "a named import": 'import { execFileSync } from "node:child_process";\nexport const head = () => execFileSync("git", ["rev-parse", "HEAD"]);\n',
  "an asynchronous one": 'import { spawn as start } from "child_process";\nexport const ls = () => start("ls");\n',
  "the module object": 'import childProcess from "node:child_process";\nexport const ls = () => childProcess.execSync("ls");\n',
  "a namespace": 'import * as cp from "node:child_process";\nexport const ls = () => cp.fork("ls");\n',
  "an import at run time": 'export const ls = async () => (await import("node:child_process")).execFileSync("ls");\n',
  "a require": 'export const ls = () => require("node:child_process").execFileSync("ls");\n',
  "a repository made by hand": 'import { fixtureGit } from "./lib/git/git-fixture.ts";\nexport const make = (dir: string) => fixtureGit(dir, "init", "-q");\n',
  "a clone through a wrapper": 'export const make = (git: (args: string[]) => void) => git(["clone", "a", "b"]);\n',
};

const ALLOWED: Readonly<Record<string, string>> = {
  "the shared helpers": 'import { fixtureGit } from "./lib/git/git-fixture.ts";\nimport { withGitSandbox } from "./lib/git/git-sandbox.ts";\nexport const log = () => withGitSandbox((box) => fixtureGit(box.dir, "log"));\n',
  "a type of child_process": 'import type { ChildProcess } from "node:child_process";\nimport { type SpawnOptions } from "node:child_process";\nexport type Held = [ChildProcess, SpawnOptions];\n',
  "a repository made in the function handed to copiedRepository": 'import { copiedRepository } from "./lib/test-runs/copied-repository-fixture.ts";\nimport { fixtureGit } from "./lib/git/git-fixture.ts";\nexport const copy = copiedRepository("p-", (root) => { fixtureGit(root, "init", "-q"); fixtureGit(root, "clone", "a", "b"); });\n',
  "a commit message that says init": 'export const commit = (git: (...args: string[]) => void) => git("commit", "--message=init");\n',
};

/** Whether each case of `forms`, linted as `filePath`, is refused by the ban `message` names. */
function refusals(forms: Readonly<Record<string, string>>, filePath: string, message = TEST_BAN): Record<string, boolean> {
  const reports = restrictedSyntaxReports(Object.values(forms).map((text) => ({ filePath, text })));
  return Object.fromEntries(Object.keys(forms).map((form, at) => [form, reports[at]!.some((report) => message.test(report))]));
}

const each = (forms: Readonly<Record<string, string>>, isRefused: Condition): Record<string, boolean> => Object.fromEntries(Object.keys(forms).map((form) => [form, isRefused()]));
const everyOne = (): Record<string, boolean> => each(REFUSED, () => true);
const noOne = (forms: Readonly<Record<string, string>>): Record<string, boolean> => each(forms, () => false);

test("ACCEPTANCE: every form of starting a program or making a repository is refused in a test file, and the shared helpers are not", { timeout: ESLINT_TIMEOUT_MS }, () => {
  assert.deepEqual(refusals(REFUSED, "src/new.test.ts"), everyOne());
  assert.deepEqual(refusals(REFUSED, "plugins/github/new.test.ts"), everyOne());
  assert.deepEqual(refusals(ALLOWED, "src/new.test.ts"), noOne(ALLOWED));
  assert.deepEqual(refusals(REFUSED, "src/lib/new-fixture.ts"), noOne(REFUSED), "CONTROL: a helper is where a program is started");
  assert.deepEqual(refusals(REFUSED, listed()[0]!), noOne(REFUSED), "CONTROL: a baselined file is left out");
  assert.deepEqual(refusals(REFUSED, "src/new.e2e.test.ts"), noOne(REFUSED), "an end-to-end file is where a test starts the real thing");
});

test("the test ban replaces no other block's options: the board keeps its own ban, and a test file of the board gets this one", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const forms = { call: REFUSED["a named import"]! };
  assert.deepEqual(refusals(forms, "src/ticket-mode/new.ts", BOARD_BAN), { call: true });
  assert.deepEqual(refusals(forms, "src/ticket-mode/new.ts"), { call: false });
  assert.deepEqual(refusals(forms, "src/ticket-mode/new.test.ts"), { call: true });
  assert.deepEqual(refusals(forms, "src/ticket-mode/new.test.ts", BOARD_BAN), { call: false });
});

test("the baseline says only what is true: every listed file exists and still breaks the rule", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const files = listed();
  assert.deepEqual(files.filter((file) => !existsSync(join(ROOT, file))), [], `these files are gone: take them out of ${BASELINE_FILE}`);
  assert.deepEqual(noLongerNeeded(files), [], `these files start no program of their own any more: take them out of ${BASELINE_FILE}`);
  assert.deepEqual(files, files.toSorted((left, right) => Number(left > right) - Number(left < right)), "the files are sorted, so two pull requests that each drop one merge without a conflict");
});

test("NEGATIVE CONTROL: an entry that is no longer needed is reported", { timeout: ESLINT_TIMEOUT_MS }, () => {
  assert.deepEqual(noLongerNeeded(["src/lib/git/git-fixture.ts", "src/lib/git-environment.ts"]), ["src/lib/git-environment.ts"], "a file that starts nothing is named, and one that does is not");
});

test("ACCEPTANCE: the baseline only shrinks: it lists no file its base did not, and never more than the first one did", (context) => {
  const { grown, judged } = growth(ROOT);
  context.diagnostic(`${BASELINE_FILE} judged ${judged}`);
  assert.deepEqual(grown, [], `${BASELINE_FILE} grew: use a shared helper instead of listing the file`);
  assert.ok(listed().length <= FIRST_COUNT, `${BASELINE_FILE} lists ${listed().length} files, more than the first ${FIRST_COUNT}`);
  if (process.env.GITHUB_ACTIONS === "true") assert.match(judged, /^against the base/);
});

test("NEGATIVE CONTROL: a branch that adds a file to the baseline is refused against its base, naming the file, and one that drops a file is not", () => {
  withGitSandbox((box) => {
    const write = branchOffList(box, { file: BASELINE_FILE, text: listText(["src/a.test.ts", "src/b.test.ts"]) });
    write(listText(["src/a.test.ts", "src/c.test.ts"]));
    assert.deepEqual(growth(box.dir, {}), { grown: ["src/c.test.ts"], judged: "against the base" });
    write(listText(["src/b.test.ts"]));
    assert.deepEqual(growth(box.dir, {}).grown, [], "CONTROL: a file dropped is a shrink, which passes");
    writeFileSync(join(box.dir, BASELINE_FILE), listText([]));
    assert.deepEqual(growth(box.dir, {}).grown, []);
  });
});


/**
 * The files the baseline of `repository` gained against its base, a moved file's new path not among them. A base with no baseline yet, or none to read, leaves only the first count to hold it.
 * @param repository the checkout whose change is judged
 * @param environment the environment the base is resolved under
 */
function growth(repository: string, environment: NodeJS.ProcessEnv = process.env): BaselineGrowth {
  const atBase = textAtBase(repository, BASELINE_FILE, environment);
  if ("unreadable" in atBase) return { grown: [], judged: atBase.unreadable };
  if (atBase.text === null) return { grown: [], judged: "against the base, which has no list yet" };
  const currentText = readFileSync(join(repository, BASELINE_FILE), "utf8");
  const current = entriesOf(filesIn(currentText));
  const change = { earlier: entriesOf(filesIn(atBase.text)), current, repo: repository, renamed: renamedSince(repository, atBase.ref) };
  return { grown: grownEntries(change), judged: "against the base" };
}
