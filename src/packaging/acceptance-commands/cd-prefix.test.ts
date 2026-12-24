/**
 * A leading `cd <dir> &&` before a command: skipped for classification, kept for the run.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyCommand, testFileArgumentsResolve } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { unmetCommandRequirements } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import { deriveClosureRequirements, unmetClosureRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { startFixtureProject, SKIP_FIXTURE, BOARD_STYLE_FIXTURE, NO_CAPABILITIES } from "./acceptance-commands-fixture.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

/**
 * Assembled here, so that no literal `cd <dir>` in this file reads as a second spelling of the checkout.
 * @param dir the directory the command changes into
 * @param command the command that runs after it
 */
const afterCd = (dir: string, command: string) => ["cd", dir, "&&", command].join(" ");

function assertCdPrefixDoesNotThrow(dir: string): void {
  const file = "packages/lab/src/packaging/host-units.test.ts";
  for (const command of [
    afterCd(dir, `pnpm exec tsx --test ${file}`),
    afterCd(process.cwd(), `pnpm exec tsx --test ${file}`),
    afterCd(tmpdir(), `pnpm exec tsx --test ${file}`),
    afterCd(`"${dir}"`, `npx rstest run --include ${file}`),
    `pnpm exec tsx --test ${file}`,
  ]) {
    assert.doesNotThrow(() => classifyCommand(command), command);
  }
}

test("#3026: classifyCommand does not throw on `cd <dir> && tsx --test <file>` -- the `cd` target was read as a "
  + "test file, and a directory that exists reached readFileSync (EISDIR)", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-3026-"));
  try {
    assertCdPrefixDoesNotThrow(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertDirectoryIsNoEntry(dir: string): void {
  assert.deepEqual(deriveClosureRequirements(dir), []);
  assert.deepEqual(deriveClosureRequirements(join(dir, "missing.test.ts")), []);
  assert.deepEqual(unmetClosureRequirements(dir, NO_CAPABILITIES), []);
  assert.deepEqual(unmetCommandRequirements(`npx rstest run --include ${dir}/x.test.ts`, NO_CAPABILITIES), []);
}

test("#3026: a directory is no entry to walk -- deriveClosureRequirements and the requirement readers return "
  + "nothing for one, where a missing path and a directory used to differ by a throw", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-3026-"));
  try {
    assertDirectoryIsNoEntry(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertFileAfterCdIsCharged(dir: string): void {
  writeFileSync(join(dir, "needs-history.test.mjs"), "// requires: history\nexport {};\n");
  const absolute = join(dir, "needs-history.test.mjs");
  for (const command of [
    afterCd(dir, "npx tsx --test needs-history.test.mjs"),
    afterCd(`"${dir}"`, "npx rstest run --include needs-history.test.mjs"),
    `npx tsx --test ${absolute}`,
  ]) {
    assert.deepEqual(unmetCommandRequirements(command, NO_CAPABILITIES),
      [{ requirement: "history", files: [absolute] }], command);
  }
  const [hit] = deriveClosureRequirements(BOARD_STYLE_FIXTURE);
  assert.equal(hit.requirement, "token", "a real file entry's closure charge is still found");
}

test("#3026 positive control: the file after a `cd` is the file the command runs -- resolved against the `cd` "
  + "target and still charged its declared and derived requirements, so `returns nothing` is not `finds nothing`", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-3026-"));
  try {
    assertFileAfterCdIsCharged(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertCdTargetIsNotTestFile(dir: string): void {
  const decoy = join(dir, "decoy.test.mjs");
  writeFileSync(decoy, "// requires: history\nexport {};\n");
  assert.deepEqual(unmetCommandRequirements(afterCd(decoy, "npx tsx --test missing.test.mjs"), NO_CAPABILITIES), []);
  assert.deepEqual(unmetCommandRequirements(`npx tsx --test ${decoy}`, NO_CAPABILITIES),
    [{ requirement: "history", files: [decoy] }], "positive control: the same file as an argument IS charged");
}

test("#3026: the `cd` target is an argument to `cd`, never a test file -- even when it names a file that would "
  + "be charged, so the strip is pinned by itself and not only by the isFile backstop", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-3026-"));
  try {
    assertCdTargetIsNotTestFile(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#3026: the runner's own prefix is no file argument -- `pnpm exec tsx --test <file>` resolves exactly as "
  + "`npx tsx --test <file>` does, and a file that is missing is still reported", () => {
  const file = new URL(import.meta.url).pathname;
  for (const prefix of ["pnpm exec", "npx", "NODE_ENV=test pnpm exec"]) {
    assert.deepEqual(testFileArgumentsResolve(`${prefix} tsx --test ${file}`), { ok: true }, prefix);
    assert.deepEqual(testFileArgumentsResolve(`${prefix} tsx --test ${file} nothing-here.test.ts`),
      { ok: false, missing: ["nothing-here.test.ts"] }, `${prefix}: positive control`);
  }
});

const knownTools = new Set(["node", "npm", "echo"]);

const exists = (token: string) => knownTools.has(token);

/**
 * The command after the `&&` is the one that runs, since `cd`'s own exit code proves nothing.
 * @param tail the command after the leading `cd <dir> &&`
 * @param deps the extra inputs `classifyCommand` takes, such as the job's capabilities
 */
const classifyBehindCd = (tail: string, deps: Parameters<typeof classifyCommand>[1] = {}) => ({
  bare: classifyCommand(tail, { commandExists: exists, ...deps }),
  behindCd: classifyCommand(afterCd(tmpdir(), tail), { commandExists: exists, ...deps }),
});

function assertRunnableTailRunsBehindCd(tail: string): void {
  const { bare, behindCd } = classifyBehindCd(tail);
  assert.deepEqual(bare, { verdict: "runnable" }, `positive control, the bare line: ${tail}`);
  assert.deepEqual(behindCd, bare, tail);
}

test("#3058: a runnable tail is runnable behind a `cd`, exactly as the bare line is", () => {
  for (const tail of ["node --test x.test.ts", "npm run lint", "FOO=1 node --test x.test.ts"]) {
    assertRunnableTailRunsBehindCd(tail);
  }
  assert.deepEqual(classifyCommand(afterCd(`"${tmpdir()}"`, "node --test x.test.ts"), { commandExists: exists }),
    { verdict: "runnable" }, "a quoted directory is the same leading `cd`");
});

function assertRefusedTailKeepsRefusal(tail: string, deps: Parameters<typeof classifyBehindCd>[1]): void {
  const { bare, behindCd } = classifyBehindCd(tail, deps);
  assert.equal(bare.verdict, "refused", `positive control, the bare line: ${tail}`);
  assert.deepEqual(behindCd, bare, tail);
}

test("#3058: a refused tail keeps its refusal behind a `cd` -- the fleet, the corpus and the missing credential", { skip: SKIP_FIXTURE }, () => {
  const noToken = { capabilities: NO_CAPABILITIES };
  for (const [tail, deps] of [
    ["npm run fleet:status", {}],
    ["npm run gate:stability", {}],
    ["gh pr view 1", noToken],
  ] as const) {
    assertRefusedTailKeepsRefusal(tail, deps);
  }
});

function assertProseTailStaysProse(tail: string, reason: string): void {
  const { bare, behindCd } = classifyBehindCd(tail);
  assert.deepEqual(bare, { verdict: "prose", reason }, `positive control, the bare line: ${tail}`);
  assert.deepEqual(behindCd, bare, tail);
  assert.doesNotMatch(behindCd.verdict === "prose" ? behindCd.reason : "", /"cd"/);
}

test("#3058: a prose tail is prose behind a `cd`, and the reason names the TAIL's token, never `cd`", () => {
  for (const [tail, reason] of [
    ["echo done", "cannot verify anything -- `echo`'s exit code says nothing about whether the claim in this line is true"],
    ["nonexistent-tool --flag", 'is not a command (no executable "nonexistent-tool")'],
  ]) {
    assertProseTailStaysProse(tail, reason);
  }
});

function assertOnlyLeadingCdIsSkipped(line: string, token: string): void {
  const got = classifyCommand(line, { commandExists: exists });
  assert.equal(got.verdict, "prose", line);
  assert.match(got.verdict === "prose" ? got.reason : "", new RegExp(`\`?"?${token}"?\`?`), line);
}

test("#3058: only a LEADING `cd <dir> &&` is skipped -- a mid-line `cd`, a `;`, and a `cd` with no `&&` are unchanged", () => {
  const dir = tmpdir();
  for (const [line, token] of [
    [`true; cd ${dir}`, "true"],
    [`cd ${dir} ; node --test x.test.ts`, "cd"],
    [`cd ${dir}`, "cd"],
    [`cd ${dir} || node --test x.test.ts`, "cd"],
  ]) {
    assertOnlyLeadingCdIsSkipped(line, token);
  }
  const twice = classifyCommand(afterCd(dir, afterCd(dir, "node --test x.test.ts")), { commandExists: exists });
  assert.equal(twice.verdict, "prose");
  assert.match(twice.verdict === "prose" ? twice.reason : "", /"cd"/);
});
