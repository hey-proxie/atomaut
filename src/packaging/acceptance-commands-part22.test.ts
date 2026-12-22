/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 22) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyCommand } from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  deriveClosureRequirements, closureRequirementMessage, createClosureMemo,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  NO_PARSER, afterCd, classifyBehindCd, exists,
} from "./acceptance-commands.test.support-2.ts";
import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, fixtureProjectFiles, spell, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#3058: a prose tail is prose behind a `cd`, and the reason names the TAIL's token, never `cd`", () => {
  for (const [tail, reason] of [
    ["echo done", "cannot verify anything -- `echo`'s exit code says nothing about whether the claim in this line is true"],
    ["nonexistent-tool --flag", 'is not a command (no executable "nonexistent-tool")'],
  ]) {
    const { bare, behindCd } = classifyBehindCd(tail);
    assert.deepEqual(bare, { verdict: "prose", reason }, `positive control, the bare line: ${tail}`);
    assert.deepEqual(behindCd, bare, tail);
    assert.doesNotMatch(behindCd.verdict === "prose" ? behindCd.reason : "", /"cd"/);
  }
});

test("#3058: only a LEADING `cd <dir> &&` is skipped -- a mid-line `cd`, a `;`, and a `cd` with no `&&` are unchanged", () => {
  const dir = tmpdir();
  for (const [line, token] of [
    [`true; cd ${dir}`, "true"], // the first token is `true`, as before: not a `cd` at all
    [`cd ${dir} ; node --test x.test.ts`, "cd"], // `;` is no `&&`: the line still starts with a builtin
    [`cd ${dir}`, "cd"], // a `cd` with nothing after it
    [`cd ${dir} || node --test x.test.ts`, "cd"],
  ]) {
    const got = classifyCommand(line, { commandExists: exists });
    assert.equal(got.verdict, "prose", line);
    assert.match(got.verdict === "prose" ? got.reason : "", new RegExp(`\`?"?${token}"?\`?`), line);
  }
  // The skip is once: a second `cd` is the first token of what remains, which is the unchanged reading.
  const twice = classifyCommand(afterCd(dir, afterCd(dir, "node --test x.test.ts")), { commandExists: exists });
  assert.equal(twice.verdict, "prose");
  assert.match(twice.verdict === "prose" ? twice.reason : "", /"cd"/);
});

test("#1327: a file whose ONLY `runsRoot(` is inside a quoted string or a template with no substitution is NOT charged `corpus`", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-strings-"));
  try {
    const mention = spell("runsRo", "ot()");
    const entry = join(dir, "reason-string.test.mjs");
    writeFileSync(entry, [
      `const reason = "resolves under ${mention} -- not a gate";`,
      "const note = `" + mention + " is a sentence`;",
      "export { reason, note };",
    ].join("\n"));
    assert.deepEqual(deriveClosureRequirements(entry), [],
      "a sentence that names the call inside a string reads nothing, so it derives no requirement");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1327 CONTROL: a real `runsRoot()` call is still charged `corpus` -- the same text as code, not as a string", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-strings-"));
  try {
    const entry = join(dir, "real-call.test.mjs");
    writeFileSync(entry, `const root = ${spell("runsRo", "ot()")};\nexport { root };\n`);
    assert.deepEqual(deriveClosureRequirements(entry).map((h) => h.requirement), ["corpus"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1327 CONTROL: the env-var spelling of the corpus override is still charged, even written as a string literal", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-strings-"));
  try {
    const entry = join(dir, "env-override.test.mjs");
    writeFileSync(entry, `const override = process.env["${spell("A11Y_RUNS_", "ROOT")}"];\nexport { override };\n`);
    assert.deepEqual(deriveClosureRequirements(entry).map((h) => h.requirement), ["corpus"],
      "an env-var read is a real read spelled as a string; blanking string content must not let it through");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1327: a `${ runsRoot() }` substitution inside a template literal is code and stays charged, while the prose around it is not", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-strings-"));
  try {
    const entry = join(dir, "template-substitution.test.mjs");
    writeFileSync(entry, "export const where = `the root is ${" + spell("runsRo", "ot()") + "} and runsRoot() is prose`;\n");
    assert.deepEqual(deriveClosureRequirements(entry).map((h) => h.requirement), ["corpus"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1340: a `runsRoot()` sentence in a string, scanned with no parser, is charged `corpus` AND the message names the fallback and why", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-noparser-"));
  try {
    const entry = join(dir, "reason-string.test.mjs");
    writeFileSync(entry, `const reason = "resolves under ${spell("runsRo", "ot()")} -- not a gate";\nexport { reason };\n`);
    const hits = deriveClosureRequirements(entry, createClosureMemo({ parser: NO_PARSER }));
    assert.deepEqual(hits.map((h) => h.requirement), ["corpus"], "the fallback over-charges: that is the documented safe direction");
    assert.equal(hits[0].noParser, NO_PARSER.rejected);
    const message = closureRequirementMessage(hits[0]);
    assert.match(message, /FALLBACK full-text scan/);
    assert.match(message, /may not be a finding about this file/);
    assert.ok(message.includes(NO_PARSER.rejected), message);
    assert.deepEqual(deriveClosureRequirements(entry), [], "CONTROL: the same file with a parser is not charged (#1327)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1340 CONTROL: a hit found WITH a parser carries no fallback note, and neither does a `token` hit found without one", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-noparser-"));
  try {
    const entry = join(dir, "real-call.test.mjs");
    writeFileSync(entry, `const root = ${spell("runsRo", "ot()")};\nexport { root };\n`);
    const [hit] = deriveClosureRequirements(entry);
    assert.equal(hit.requirement, "corpus");
    assert.equal(hit.noParser, undefined);
    assert.doesNotMatch(closureRequirementMessage(hit), /FALLBACK/);
    const tokenEntry = join(dir, "spawns-gh.test.mjs");
    writeFileSync(tokenEntry, `import { execFileSync } from "node:child_process";\n${spell('execFileSync("g', 'h"')}, ["api", "user"]);\n`);
    const tokenHits = deriveClosureRequirements(tokenEntry, createClosureMemo({ parser: NO_PARSER }));
    assert.deepEqual(tokenHits.map((h) => h.requirement), ["token"]);
    assert.equal(tokenHits[0].noParser, undefined, "token reads the text whole with or without a parser, so the note would be false there");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
