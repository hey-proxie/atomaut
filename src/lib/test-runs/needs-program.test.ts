/** HEY-77: the skip option of a test that runs a program. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { temporaryDirectory } from "../temporary-fixture.ts";
import { skipUnlessProgram } from "./needs-program.ts";

const PROGRAM = "needs-program-probe";
const WHY = "the stand-in gh filters with it";
const EXECUTABLE = 0o755;
const NOT_EXECUTABLE = 0o644;

const saved = { PATH: process.env.PATH, GITHUB_ACTIONS: process.env.GITHUB_ACTIONS };

beforeEach(() => { delete process.env.GITHUB_ACTIONS; });

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
});

/** A `PATH` of an empty directory and then one holding {@link PROGRAM} with `mode`, so the search has to go past the first. */
function pathWithProgram(mode: number): string {
  const directory = temporaryDirectory("needs-program-");
  const holder = join(directory, "bin");
  mkdirSync(holder);
  writeFileSync(join(holder, PROGRAM), "#!/bin/sh\n", { mode });
  return [directory, holder].join(delimiter);
}

test("a program in a PATH directory with the execute bit skips nothing", () => {
  process.env.PATH = pathWithProgram(EXECUTABLE);
  assert.equal(skipUnlessProgram(PROGRAM, WHY), false);
});

test("a program in no PATH directory gives a reason that names it and why", () => {
  process.env.PATH = temporaryDirectory("needs-program-empty-");
  assert.equal(skipUnlessProgram(PROGRAM, WHY), `needs \`${PROGRAM}\` on PATH, which this machine lacks: ${WHY}`);
});

test("a file of that name without the execute bit is as absent", { skip: process.getuid?.() === 0 ? "running as root: every file is executable to it" : false }, () => {
  process.env.PATH = pathWithProgram(NOT_EXECUTABLE);
  assert.match(String(skipUnlessProgram(PROGRAM, WHY)), new RegExp(`needs \`${PROGRAM}\``));
});

test("on a GitHub runner a missing program throws and is never a skip", () => {
  process.env.PATH = temporaryDirectory("needs-program-ci-");
  process.env.GITHUB_ACTIONS = "true";
  assert.throws(() => skipUnlessProgram(PROGRAM, WHY), new RegExp(`^Error: ${PROGRAM} is not on PATH on this CI runner.*${WHY}`));
});

test("CONTROL: on a GitHub runner a program that is there skips nothing", () => {
  process.env.PATH = pathWithProgram(EXECUTABLE);
  process.env.GITHUB_ACTIONS = "true";
  assert.equal(skipUnlessProgram(PROGRAM, WHY), false);
});
