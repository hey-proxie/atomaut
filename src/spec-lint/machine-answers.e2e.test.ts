import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { testEach } from "../lib/test-each.ts";
import { bashParses, isExecutableOnPath, machineDependencies } from "./machine-answers.ts";

const MACHINE_ANSWERS = [
  { name: "bash -n parses a valid line", answer: () => bashParses("echo ok && true"), expected: true },
  { name: "bash -n refuses a line that does not parse", answer: () => bashParses("if then fi ("), expected: false },
  { name: "PATH finds node", answer: () => isExecutableOnPath("node"), expected: true },
  { name: "PATH does not find a ghost program", answer: () => isExecutableOnPath("definitely-not-a-program-5117"), expected: false },
];

testEach("the machine's answers: `bash -n` parses without running, PATH finds node and not a ghost", MACHINE_ANSWERS, (c) => {
  assert.equal(c.answer(), c.expected);
});

test("the checkout's answers: a file under a declared root exists, a missing one does not, a prefix with no root is `null`", () => {
  const directory = mkdtempSync(join(tmpdir(), "spec-lint-"));
  try {
    assertCheckoutAnswers(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertCheckoutAnswers(directory: string) {
  mkdirSync(join(directory, "src"));
  writeFileSync(join(directory, "src", "x.ts"), "");
  const real = machineDependencies({ "": directory, other: directory });
  assert.equal(real.fileExists("src/x.ts"), true);
  assert.equal(real.fileExists("other:src/x.ts"), true);
  assert.equal(real.fileExists("src/gone.ts"), false);
  assert.equal(real.fileExists("unknown-repo:src/x.ts"), null, "no checkout declared for the prefix: could not tell, which is not absent");
}
