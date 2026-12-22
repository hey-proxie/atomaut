/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 21) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyCommand, testFileArgumentsResolve,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import { unmetCommandRequirements } from "../acceptance-commands/suite-and-checkout-commands.ts";
import {
  deriveClosureRequirements, unmetClosureRequirements, declaredFleetAnswer,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  FLEET_HEADING, afterCd, classifyBehindCd, exists,
} from "./acceptance-commands.test.support-2.ts";
import {
  BOARD_STYLE_FIXTURE, FIXTURE_PROJECT, LAUNCH_DIRECTORY, NO_CAPABILITIES, SKIP_FIXTURE,
  fixtureProjectFiles, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#2175: a leading No/Neither reads as no, and a leading Yes/Both reads as yes, in every form the population uses", () => {
  const declared = {
    "No — completable offline, start now": "no",
    "**No.** Everything is driven through injected seams.": "no",
    "No. One source file and its test, both offline.": "no",
    "**Neither.** The change is to the evaluator and its unit tests.": "no",
    "Yes — cannot start until the orchestrator frees a worker": "yes",
    "**Yes: one guest.** orchestrator's to run.": "yes",
    "**Both, and in that order.** Clause 1 needs a CAPTURE.": "yes",
    "no": "no",
  } as const;
  for (const [answer, expected] of Object.entries(declared)) {
    assert.equal(declaredFleetAnswer(`${FLEET_HEADING}${answer}\n`), expected, answer);
  }
});

test("#2175: anything that is not an unambiguous No or Yes is UNDECLARED, never guessed at", () => {
  // The positive control for every null below is the previous test: the same reader, over the same
  // heading, answers `no` and `yes` for the forms that ARE unambiguous.
  const undeclared = [
    "Partly — offline step given above, fleet step named as what remains",
    "The lab only -- `training:generate` touches no worker.",
    "**It needs the corpus and the scorer, not a Windows worker.**",
    "Reading which fields are affected does not (this row's evidence is offline).",
    "Not applicable.",
    "Nobody reaches a worker from this row.",
    "No-op on the fleet, real on the lab.",
    "None.",
    "",
  ];
  for (const answer of undeclared) {
    assert.equal(declaredFleetAnswer(`${FLEET_HEADING}${answer}\n`), null, JSON.stringify(answer));
  }
});

test("#2175: the answer is read from ITS section only -- a body without the section, or with the answer under another heading, is undeclared", () => {
  assert.equal(declaredFleetAnswer("## Acceptance\n\n```\nnpx rstest run\n```\n"), null, "no section at all");
  assert.equal(declaredFleetAnswer(`${FLEET_HEADING}## Open-check\n\nNo.\n`), null,
    "an empty section is not answered by the `No.` under the NEXT heading");
  assert.equal(declaredFleetAnswer("## Acceptance\n\nNo. This is the Acceptance and not the question.\n"), null,
    "a `No.` elsewhere in the body is not the declaration");
  assert.equal(declaredFleetAnswer("## Does the acceptance need the fleet or the lab\n\nYes.\n"), "yes",
    "and the heading without its question mark is still the heading -- the control for the nulls above");
  assert.equal(declaredFleetAnswer(undefined as unknown as string), null, "an absent body is undeclared, never a crash");
});

test("#3026: classifyCommand does not throw on `cd <dir> && tsx --test <file>` -- the `cd` target was read as a "
  + "test file, and a directory that exists reached readFileSync (EISDIR)", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-3026-"));
  try {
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#3026: a directory is no entry to walk -- deriveClosureRequirements and the requirement readers return "
  + "nothing for one, where a missing path and a directory used to differ by a throw", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-3026-"));
  try {
    assert.deepEqual(deriveClosureRequirements(dir), []);
    assert.deepEqual(deriveClosureRequirements(join(dir, "missing.test.ts")), []);
    assert.deepEqual(unmetClosureRequirements(dir, NO_CAPABILITIES), []);
    assert.deepEqual(unmetCommandRequirements(`npx rstest run --include ${dir}/x.test.ts`, NO_CAPABILITIES), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#3026 positive control: the file after a `cd` is the file the command runs -- resolved against the `cd` "
  + "target and still charged its declared and derived requirements, so `returns nothing` is not `finds nothing`", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-3026-"));
  try {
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#3026: the `cd` target is an argument to `cd`, never a test file -- even when it names a file that would "
  + "be charged, so the strip is pinned by itself and not only by the isFile backstop", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-3026-"));
  try {
    const decoy = join(dir, "decoy.test.mjs");
    writeFileSync(decoy, "// requires: history\nexport {};\n");
    assert.deepEqual(unmetCommandRequirements(afterCd(decoy, "npx tsx --test missing.test.mjs"), NO_CAPABILITIES), []);
    assert.deepEqual(unmetCommandRequirements(`npx tsx --test ${decoy}`, NO_CAPABILITIES),
      [{ requirement: "history", files: [decoy] }], "positive control: the same file as an argument IS charged");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#3026: the runner's own prefix is no file argument -- `pnpm exec tsx --test <file>` resolves exactly as "
  + "`npx tsx --test <file>` does, and a file that is missing is still reported", () => {
  const file = new URL(import.meta.url).pathname; // this file: it exists wherever the tool is checked out
  for (const prefix of ["pnpm exec", "npx", "NODE_ENV=test pnpm exec"]) {
    assert.deepEqual(testFileArgumentsResolve(`${prefix} tsx --test ${file}`), { ok: true }, prefix);
    assert.deepEqual(testFileArgumentsResolve(`${prefix} tsx --test ${file} nothing-here.test.ts`),
      { ok: false, missing: ["nothing-here.test.ts"] }, `${prefix}: positive control`);
  }
});

test("#3058: a runnable tail is runnable behind a `cd`, exactly as the bare line is", () => {
  for (const tail of ["node --test x.test.ts", "npm run lint", "FOO=1 node --test x.test.ts"]) {
    const { bare, behindCd } = classifyBehindCd(tail);
    assert.deepEqual(bare, { verdict: "runnable" }, `positive control, the bare line: ${tail}`);
    assert.deepEqual(behindCd, bare, tail);
  }
  assert.deepEqual(classifyCommand(afterCd(`"${tmpdir()}"`, "node --test x.test.ts"), { commandExists: exists }),
    { verdict: "runnable" }, "a quoted directory is the same leading `cd`");
});

test("#3058: a refused tail keeps its refusal behind a `cd` -- the fleet, the corpus and the missing credential", { skip: SKIP_FIXTURE }, () => {
  const noToken = { capabilities: NO_CAPABILITIES };
  for (const [tail, deps] of [
    ["npm run fleet:status", {}],
    ["npm run gate:stability", {}],
    ["gh pr view 1", noToken],
  ] as const) {
    const { bare, behindCd } = classifyBehindCd(tail, deps);
    assert.equal(bare.verdict, "refused", `positive control, the bare line: ${tail}`);
    assert.deepEqual(behindCd, bare, tail);
  }
});
