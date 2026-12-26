// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs pairs of pure helpers over a throwaway local git repository; no network, no GitHub.
/**
 * The end-to-end half of `bootstrap-copies-match-toolchain.test.ts`: `changed-files`, whose probes run git in a throwaway repository.
 * Each side is asked each question once, and its answer remembered: the comparison and its controls ask the same ones over the same repository.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOLCHAIN, VERSION, call, fixtures } from "./bootstrap-copies/copy-check-fixture.ts";
import type { Module } from "./bootstrap-copies/copy-check-fixture.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { Answer } from "./bootstrap-copies-match-toolchain.e2e.types.ts";
import type { TextEdit } from "./bootstrap-copies/compare-copies.test.support.types.ts";
import { alteredCopy, assertReplacementReported, changedFilesProbes, compare, copyModule, toolchainModule } from "./bootstrap-copies/compare-copies.test.support.ts";

const remembered = new WeakMap<Module, Module>();

const reference = async (stem: string): Promise<Module> => askedOnce(await toolchainModule(stem));
const copy = async (stem: string): Promise<Module> => askedOnce(await copyModule(stem));
const altered = async (stem: string, edit: TextEdit): Promise<Module> => askedOnce(await alteredCopy(stem, edit));

for (const stem of ["changed-files"]) {
  test(`src/lib/${stem}.ts behaves like ${TOOLCHAIN}/lib/${stem} at ${VERSION}`, async () => {
    const probes = changedFilesProbes();
    const theirs = await reference(stem);
    const mine = await copy(stem);
    assert.ok(Object.keys(theirs).length > 0, `${TOOLCHAIN}/lib/${stem} exports nothing: the comparison would pass anything`);
    for (const [name, value] of Object.entries(mine)) {
      if (typeof value === "function") assert.notEqual(value, theirs[name], `${stem}.${name} is the toolchain's own function: both sides are one module and nothing was compared`);
    }
    assert.deepEqual(compare({ reference: theirs, copy: mine, probes, ctx: fixtures() }), [], `${stem} has drifted from ${TOOLCHAIN}@${VERSION}`);
  });
}

for (const stem of ["changed-files"]) {
  test(`positive control: the comparison for ${stem} passes a copy altered only in a comment and reports an extra export`, async () => {
    const probes = changedFilesProbes();
    const theirs = await reference(stem);
    const commented = await altered(stem, (text) => `${text}\n// a comment only, not drift\n`);
    assert.deepEqual(compare({ reference: theirs, copy: commented, probes, ctx: fixtures() }), compare({ reference: theirs, copy: await copy(stem), probes, ctx: fixtures() }),
      "a copy that differs only in a comment must read exactly as the unaltered copy does");
    const extended = await altered(stem, (text) => `${text}\nexport const driftedExport = 1;\n`);
    assert.match(compare({ reference: theirs, copy: extended, probes, ctx: fixtures() }).join("\n"), /driftedExport/, "an export the toolchain does not have must be reported");
  });

  test(`positive control: each export of ${stem} replaced in turn is reported by its own probe`, async () => {
    const probes = changedFilesProbes();
    const theirs = await reference(stem);
    assert.deepEqual(compare({ reference: theirs, copy: { ...theirs }, probes, ctx: fixtures() }), [], "the unaltered pair must report nothing, or every replacement below is reported for the wrong reason");
    for (const name of Object.keys(theirs)) {
      assertReplacementReported({ stem, name, reference: theirs, probes });
    }
  });
}

test("the changed-files fixture is observable: the toolchain names every path the feature branch changed, both sides of the move", async () => {
  const context = fixtures();
  const changed = await toolchainModule("changed-files");
  assert.deepEqual((call(changed, "changedFiles", ["origin/main...HEAD"], { repoRoot: context.repo }) as string[]).toSorted(compareCodeUnits),
    ["docs/guide.md", "packages/evidence/src/new.ts", "packages/judge/src/a.ts", "scripts/move-me.mjs", "tools/move-me.mjs"]);
});

/** `module` with each of its functions answering a question it has answered before from memory. One stand-in for one module, so two sides that are one module stay one. */
function askedOnce(module: Module): Module {
  const held = remembered.get(module) ?? Object.fromEntries(Object.entries(module).map(([name, value]) => [name, rememberedValue(value)]));
  remembered.set(module, held);
  return held;
}

function rememberedValue(value: unknown): unknown {
  if (typeof value !== "function") return value;
  const answers = new Map<string, Answer>();
  return (...callArguments: unknown[]) => {
    const key = JSON.stringify(callArguments);
    const held = answers.get(key) ?? answerOf(() => value(...callArguments));
    answers.set(key, held);
    return held();
  };
}

/** What `ask` came to the one time, to be given again: the value, or the same throw. */
function answerOf(ask: Answer): Answer {
  try {
    const value = ask();
    return () => value;
  } catch (error) {
    return () => { throw error; };
  }
}
