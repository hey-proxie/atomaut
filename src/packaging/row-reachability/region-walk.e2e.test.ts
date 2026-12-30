/**
 * The cases of the row walk that need the real thing: this checkout's own `origin/main` and refs, and a `gh` that would be spawned. The decisions of the walk are tested beside their modules, in `src/row-reachability/`.
 */
import assert from "node:assert/strict";
import { chmodSync,existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { ABSENT_FIXTURE_SYMBOLS } from "@hey-proxie/toolchain/lib/fixture-symbols";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { symbolOnMain } from "../../row-reachability/origin-reads.ts";
import { subjectAndRegionFacts } from "../../row-reachability/tree-facts.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import type { CarrierFixture, GhWalk, RecordedWalk } from "./region-walk.e2e.types.ts";
import { branchWith, commitTo,memoryRows } from "./row-git-memory.test.support.ts";

/**
 * #1566: THE WALK OVER REAL REFS NEVER SPAWNS `gh` -- proved with a branch that makes it try.
 *
 * worker-capture's local CI selection on #1513 logged three `gh pr list` calls from this file under a refusing
 * shim, and the suite still passed: `prState` turns a refused call into "PR state unreadable". Whether the calls
 * happened depended on who had pushed what -- #1513's branch changed a file #687's Region declares. So the branch
 * is BUILT here, under a disposable ref, and a `gh` that records being run is first on `PATH`.
 */
const GH_MARKER = join(tmpdir(), `a11y-1566-gh-ran.${process.pid}`);

/** Owner read/write/execute, group and others read/execute: a script `PATH` can run. */
const EXECUTABLE = 0o755;

test("#1566: BOTH halves ask the injected PR state, and `gh` is spawned only when none is injected -- in ANY checkout", () => {
  const SUBJECT = ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #1566: the subject-half carrier's symbol"];
  try {
    assertGhWalkOverRealRefs({ ...memoryRows(), subject: SUBJECT });
  } finally {
    rmSync(GH_MARKER, { force: true });
  }
});

function assertGhWalkOverRealRefs(fixture: CarrierFixture): void {
  buildCarrierBranches(fixture);
  const walk = ghWalkFor(fixture);
  assertUnstubbedWalkReachesGh(walk);
  assertInjectedStateIsTheOnlyAsk(walk);
  assertLandedSubjectIsNotMissing(walk);
}

function buildCarrierBranches(fixture: CarrierFixture): void {
  branchWith(fixture, "held", { path: "docs/guide.md" });
  branchWith(fixture, "carrier", { path: "carrier.mjs", text: `export const ${fixture.subject} = true;\n` });
}

function ghWalkFor(fixture: CarrierFixture): GhWalk {
  const { run, subject } = fixture;
  const body = `## Region\n\n\`\`\`\ndocs/guide.md\n\`\`\`\n\nAbout \`${subject}\`.\n`;
  const dependencies = { run, refs: () => ["held", "carrier"],
    regionFiles: (b: string) => declaredRegionFiles(b, { rootFiles: new Set<string>() }) };
  return { ...fixture, body, deps: dependencies };
}

function assertUnstubbedWalkReachesGh(walk: GhWalk): void {
  assert.equal(symbolOnMain(walk.subject, { run: walk.run }), false, "the subject must be absent from this repo's main");
  rmSync(GH_MARKER, { force: true });
  const unstubbed = withRecordingGh(() => subjectAndRegionFacts(walk.body, walk.deps));
  assert.notEqual(recordedGhCalls(), "", "with no state injected the walk must reach `gh` -- the recorder has to see it");
  assert.deepEqual(unstubbed.subjectsMissing.map((m) => m.name), [walk.subject],
    "and the subject half ran: the fixture reaches line 533, not only the held Region");
}

function assertInjectedStateIsTheOnlyAsk(walk: GhWalk): void {
  const asked: string[] = [];
  const state = (ref: string) => {
    asked.push(ref);
    return "no PR";
  };
  rmSync(GH_MARKER, { force: true });
  const facts = withRecordingGh(() => subjectAndRegionFacts(walk.body, { ...walk.deps, state }));
  assert.deepEqual([...asked].toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["carrier", "held"],
    `the injected state must be asked about both branches, once each: ${JSON.stringify(asked)}`);
  assert.deepEqual(facts.subjectsMissing.find((m) => m.name === walk.subject)?.refs, ["carrier (no PR)"],
    "the subject half names its carrier with the injected state's answer");
  assert.deepEqual(facts.heldRegions.map((h) => h.path), ["docs/guide.md"],
    "the held Region reads as held");
  assert.equal(recordedGhCalls(), "", "with the state injected, neither half may spawn `gh` -- the census is 0");
}

function assertLandedSubjectIsNotMissing(walk: GhWalk): void {
  commitTo(walk, "landed.mjs", `export const ${walk.subject} = true;\n`);
  walk.publish();
  const landed = subjectAndRegionFacts(walk.body, { ...walk.deps, state: () => "no PR" });
  assert.deepEqual(landed.subjectsMissing, [], "a subject on this repository's own main is not missing");
}

function withRecordingGh<T>(walk: RecordedWalk<T>): T {
  const realPath = process.env.PATH;
  try {
    process.env.PATH = pathWithRecordingGh();
    return walk();
  } finally {
    process.env.PATH = realPath;
  }
}

function recordedGhCalls(): string {
  return existsSync(GH_MARKER) ? readFileSync(GH_MARKER, "utf8").trim() : "";
}

/** A `PATH` whose first entry holds a `gh` that records being run and fails, as the refusing shim does. */
function pathWithRecordingGh(): string {
  const directory = temporaryDirectory("a11y-1566-");
  writeFileSync(join(directory, "gh"), `#!/bin/sh\necho "$*" >> ${GH_MARKER}\nexit 97\n`);
  chmodSync(join(directory, "gh"), EXECUTABLE);
  return `${directory}:${process.env.PATH ?? ""}`;
}
