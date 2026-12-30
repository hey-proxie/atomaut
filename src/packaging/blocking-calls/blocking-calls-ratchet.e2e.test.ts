/**
 * The command check reads the whole tree and so stays in its own file, because `check:changed` selects a tree reader for every source change and this file starts ESLint.
 * A rise in the baseline has no exception: no declaration excuses one.
 * On CI the checkout is whole, so the base is always readable there, and judging against the first baseline alone would be a weaker check.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";

import { eslintEntryOf } from "../../../scripts/lint/lint-cache.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { withGitSandbox } from "../../lib/git/git-sandbox.ts";
import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { memoryPinGit } from "../../lib/git/pin-git-memory.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { branchOffList, eslintEnvironment, restrictedSyntaxReports, ROOT, textAtBase, textAtBaseFrom } from "../ratchets/shrinking-list-fixture.ts";
import { BASELINE_FILE, baselineIn, baselineText, countsGrowthAgainstBase, FIRST_BASELINE, growthAgainstBase } from "./blocking-calls-growth-fixture.ts";
import type { EslintFailure } from "./blocking-calls-ratchet.e2e.types.ts";

/** ESLint loads the whole config (TypeScript, Astro, the Clean Code plugin) once per process: a few seconds on a loaded runner. */
const ESLINT_TIMEOUT_MS = 120_000;
/** What the ban's message starts with, so its reports are told from every other rule's. */
const BAN = /^A11-433: a synchronous spawn or herdr call holds the board loop/;


const IMPORTED_CALL = 'import { execFileSync } from "node:child_process";\nexport const head = (): string => execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });\n';

/** Each way the ban is written for: a named import (renamed too), a call through the module object, a destructured one, and herdr's synchronous runners. */
const FORMS: Readonly<Record<string, string>> = {
  "a named import and its call": IMPORTED_CALL,
  "a renamed import": 'import { spawnSync as run } from "child_process";\nexport const ls = () => run("ls");\n',
  "a call through the module object": 'import childProcess from "node:child_process";\nexport const ls = () => childProcess.execSync("ls");\n',
  "a destructured one": 'export async function ls() {\n  const { execFileSync } = await import("node:child_process");\n  return execFileSync("ls");\n}\n',
  "herdr's synchronous runner": 'import { herdrRun } from "../../agents/herdr-agents.ts";\nexport const list = () => herdrRun(["agent", "list"], 30_000);\n',
  "the context's synchronous herdr": 'export const list = (ctx: { herdr: (args: string[]) => string }) => ctx.herdr(["agent", "list"]);\n',
  "another object's synchronous herdr": 'export const list = (context: { herdr: (args: string[]) => string }) => context.herdr(["agent", "list"]);\n',
  "a herdr runner handed on as a member": 'export const list = (deps: { herdr: { readAgents: (s: string) => unknown } }) => deps.herdr.readAgents("tickets");\n',
  "a renamed herdr import": 'import { readAgentSessions as sessions } from "../../agents/herdr-agents.ts";\nexport const list = () => sessions();\n',
};

function eslintFailureOnPoolStart(): EslintFailure | undefined {
  try {
    execFileSync(process.execPath, [eslintEntryOf(ROOT), "--stdin", "--stdin-filename", "src/ticket-mode/pool-start/pool-start.ts"], { cwd: ROOT, env: eslintEnvironment(), input: IMPORTED_CALL, encoding: "utf8" });
    return undefined;
  } catch (error) {
    return error as EslintFailure;
  }
}

test("ACCEPTANCE: an execFileSync added to src/ticket-mode/pool-start/pool-start.ts fails `eslint` and the output names the file", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const failed = eslintFailureOnPoolStart();
  assert.ok(failed !== undefined, "eslint passed a synchronous spawn in pool-start.ts");
  assert.equal(failed.status, 1, "a lint error, not a crash");
  assert.match(failed.stdout, /src\/ticket-mode\/pool-start\/pool-start\.ts/);
  assert.match(failed.stdout, /A11-433: a synchronous spawn or herdr call holds the board loop/);
});

test("every form is refused in a file of src/ticket-mode/ and of plugins/, and none is refused in a test file, outside the folders, in a baselined file or in a named command", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const baseline = baselineIn(ROOT);
  const command = Object.keys(baseline.commands)[0];
  const where = { board: "src/ticket-mode/pool-start/pool-start.ts", plugin: "plugins/github/pull-view.ts", test: "src/ticket-mode/pool-start.test.ts", outside: "src/lib/pool-start.ts", baselined: baseline.files[0], command };
  const cases = Object.entries(FORMS).flatMap(([form, text]) => Object.entries(where).map(([place, filePath]) => ({ form, place, filePath, text })));
  const reports = restrictedSyntaxReports(cases);
  for (const [index, { form, place, filePath }] of cases.entries()) {
    const refused = reports[index].some((message) => BAN.test(message));
    assert.equal(refused, place === "board" || place === "plugin", `${form} in ${filePath} (${place}): ${refused ? "refused" : "allowed"}`);
  }
  const asynchronous = restrictedSyntaxReports([{ filePath: where.board, text: 'import { execFile } from "node:child_process";\nexport const list = (ctx: { herdrCall: (a: string[]) => Promise<string> }) => { execFile("ls"); return ctx.herdrCall(["agent", "list"]); };\n' }]);
  assert.deepEqual(asynchronous, [[]], "CONTROL: the asynchronous forms pass, so the ban is on the synchronous names and not on child_process or herdr");
  const injected = restrictedSyntaxReports([{ filePath: where.board, text: "type Deps = { execSync: () => string };\nexport const named = ({ execSync }: Deps): number => (execSync === undefined ? 0 : 1);\n" }]);
  assert.deepEqual(injected, [[]], "CONTROL: a parameter that only names the seam is not a call, so a function handed one is not refused");
});

test("the baseline says only what is true: every listed file and every named command still makes a call the ban refuses", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const baseline = baselineIn(ROOT);
  const listed = [...baseline.files, ...Object.keys(baseline.commands)];
  const reports = restrictedSyntaxReports(listed.map((file) => ({ filePath: join(dirname(file), "blocking-calls-probe.ts"), text: readFileSync(join(ROOT, file), "utf8") })));
  const clean = listed.filter((_, index) => reports[index].every((message) => !BAN.test(message)));
  assert.deepEqual(clean, [], `these files make no synchronous spawn or herdr call any more: take them out of ${BASELINE_FILE}`);
  assert.deepEqual(baseline.files, baseline.files.toSorted(compareCodeUnits),"the files are sorted, so two pull requests that each drop one merge without a conflict");
});

test("ACCEPTANCE: the baseline only shrinks: it lists no file its base or the first baseline did not", (context) => {
  const { grown, judged } = growthAgainstBase(ROOT);
  context.diagnostic(`${BASELINE_FILE} judged ${judged}`);
  assert.deepEqual(grown, [], `${BASELINE_FILE} grew: make the call asynchronous instead of listing the file`);
  const strangers = baselineIn(ROOT).files.filter((file) => FIRST_BASELINE.every((first) => basename(first) !== basename(file)));
  assert.deepEqual(strangers, [], "a file the first baseline did not list, wherever it has moved, is refused where no base can be read too");
  if (process.env.GITHUB_ACTIONS === "true") assert.equal(judged, "against the base");
});

test("ACCEPTANCE: no board module's count of synchronous calls rose against the base, and the counts are sorted", (context) => {
  const { grown, judged } = countsGrowthAgainstBase(ROOT);
  context.diagnostic(`${BASELINE_FILE} counts ${judged}`);
  assert.deepEqual(grown, [], `${BASELINE_FILE} \`fileCalls\` grew: make the call asynchronous instead of raising the count`);
  const counted = Object.keys(baselineIn(ROOT).fileCalls ?? {});
  assert.deepEqual(counted, counted.toSorted(compareCodeUnits));
});

test("contract: git and the repository in memory read the same base, a file it holds and one it does not", () => {
  withGitSandbox((box) => {
    branchOffList(box, { file: BASELINE_FILE, text: baselineText(FIRST_BASELINE) });
    const directory = temporaryDirectory("blocking-calls-contract-");
    const repository = new MemoryRepository(directory);
    writeFileSync(join(directory, BASELINE_FILE), baselineText(FIRST_BASELINE));
    repository.commit("the list");
    repository.branch("origin/main");
    const memory = textAtBaseFrom({ pin: memoryPinGit(repository), textAt: (_, ref, file) => repository.files(ref).get(file) ?? null });
    for (const file of [BASELINE_FILE, "README"]) assert.equal(readText(memory(directory, file, {})), readText(textAtBase(box.dir, file, {})), file);
  });
});

function readText(read: ReturnType<typeof textAtBase>): string | null {
  assert.ok(!("unreadable" in read), "unreadable" in read ? read.unreadable : "");
  return read.text;
}
