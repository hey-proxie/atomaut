/**
 * Requirements derived from a file's import closure: which readers an entry reaches, and the single-node invocation shape.
 */

import { after, test } from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyCommand, acceptanceReport, unmetCommandClosureRequirements } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { unmetCommandRequirements, singleNodeInvocation } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import { testFileRequirements, deriveClosureRequirements, closureRequirementMessage, unmetClosureRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { startFixtureProject, spell, BOARD_STYLE_FIXTURE, WITH_TOKEN, spawnLineOf, syntheticBoardDocument } from "./acceptance-commands-fixture.ts";
import type { ImportLineWriter, ToolReachEntries } from "./closure-requirements.types.ts";

const THIS_FILE = fileURLToPath(import.meta.url);

const TOOL_SRC = resolve(THIS_FILE, "..", "..", "..");

const NO_TOKEN = { history: true, token: false, fleet: true, corpus: true };

const boardDocumentSpawnLine = (): number => {
  const line = spawnLineOf(syntheticBoardDocument());
  assert.ok(line !== null, "board-document.ts's first gh spawn is no longer inside publishToDraftRelease -- "
    + "re-locate the #621 fixture rather than pin a line");
  return line;
};

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

test("#621 deriveClosureRequirements: board-document-chrome-resolver.test.ts reaches `gh` transitively, "
  + "via `resolveChromeBinary`, at the real line `board-document.ts` spawns it on", () => {
  const hits = deriveClosureRequirements(BOARD_STYLE_FIXTURE);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].requirement, "token");
  assert.equal(hits[0].file.endsWith("packages/agent-org/src/board/board-document.ts"), true);
  assert.equal(hits[0].line, boardDocumentSpawnLine(),
    "board-document.ts's own gh spawn inside publishToDraftRelease, located by shape (#1458)");
});

test("#621 closureRequirementMessage: the EXACT worked example from the issue, naming the hop -- "
  + "\"this test needs a token\" sends a reader to the test; naming the module that spawns `gh` sends "
  + "them to the cause", () => {
  const [hit] = deriveClosureRequirements(BOARD_STYLE_FIXTURE);
  assert.equal(closureRequirementMessage(hit),
    `board-document-chrome-resolver.test.ts requires token via resolveChromeBinary → board-document.ts:${boardDocumentSpawnLine()}`);
});

test("#621 unmetClosureRequirements: refused against a job with no token, satisfied against one that "
  + "has it", () => {
  assert.deepEqual(
    unmetClosureRequirements(BOARD_STYLE_FIXTURE, NO_TOKEN).map((u) => u.requirement),
    ["token"]);
  assert.deepEqual(unmetClosureRequirements(BOARD_STYLE_FIXTURE, WITH_TOKEN), []);
});

test("#621 unmetCommandClosureRequirements: a non-`tsx --test`, non-node-script command is never inspected", () => {
  assert.deepEqual(unmetCommandClosureRequirements("npm run lint", NO_TOKEN), []);
});

/**
 * The real script, not a fixture: a temp-dir fixture cannot be named by a `package.json` script without
 * editing `package.json` itself. It calls `gh` directly at its own top level, not through a test file.
 */
const SPAWNS_GH_SCRIPT = "packages/agent-org/src/settle-closed-rows.ts";

test("#2724 unmetCommandClosureRequirements: `npm run board:settle` is now inspected, naming its own `gh` "
  + "spawn -- the population `testFilesRunBy` alone could never see, because the command names no "
  + "`.test.ts` file at all", () => {
  assert.ok(existsSync(SPAWNS_GH_SCRIPT), "the fixture script itself must exist for this test to mean anything");
  const unmet = unmetCommandClosureRequirements("npm run board:settle", NO_TOKEN);
  assert.equal(unmet.length, 1, JSON.stringify(unmet));
  assert.equal(unmet[0].requirement, "token");
  assert.match(unmet[0].message, /settle-closed-rows\.ts requires token, at settle-closed-rows\.ts:\d+/);
});

test("#2724 ACCEPTANCE: classifyCommand REFUSES `npm run board:settle` for `token`, exactly as a bare "
  + "`gh ...` line is refused today -- the shape #2724 was filed to close: `classifyCommand` used to fall "
  + "through to `runnable` for this line, and the credential-less acceptance job would have executed it "
  + "for real", () => {
  const result = classifyCommand("npm run board:settle", { capabilities: NO_TOKEN });
  assert.equal(result.verdict, "refused");
  const reason = ((result)).reason;
  assert.match(reason, /`token`/);
  assert.match(reason, /settle-closed-rows\.ts requires token, at settle-closed-rows\.ts:\d+/);
});

test("#2724 MUTATION TARGET: the identical command RUNS once the job's capabilities carry a token -- "
  + "proving the refusal above tracked the real capability, not a hard-coded no", () => {
  const withToken = { ...NO_TOKEN, token: true };
  const result = classifyCommand("npm run board:settle", { capabilities: withToken });
  assert.equal(result.verdict, "runnable");
});

test("#2724: a chain naming the operational script anywhere is still refused (#2207's own shape, "
  + "extended to a plain npm script name)", () => {
  const result = classifyCommand("npm run lint && npm run board:settle", { capabilities: NO_TOKEN });
  assert.equal(result.verdict, "refused");
  assert.match(((result)).reason, /settle-closed-rows\.ts/);
});

test("#2724 singleNodeInvocation: a bare `node <file>` body resolves to the file", () => {
  assert.equal(singleNodeInvocation("node packages/agent-org/src/settle-closed-rows.ts"),
    "packages/agent-org/src/settle-closed-rows.ts");
});

test("#2724 singleNodeInvocation: trailing flags are ignored, leading env assignments are stripped -- the "
  + "real shapes `training:check-signals:complete` and `eval:capture` are written in", () => {
  assert.equal(singleNodeInvocation("node packages/lab/src/training/check-signals.mjs --require-complete"),
    "packages/lab/src/training/check-signals.mjs");
  assert.equal(
    singleNodeInvocation("A11Y_PYTHON=.venv/bin/python node packages/lab/src/harnesses/capture-fixtures.mjs"),
    "packages/lab/src/harnesses/capture-fixtures.mjs");
});

test("#2724 singleNodeInvocation: a script chaining a further command of its own resolves to nothing -- "
  + "the real `guards:sweep` shape (`node a.mjs | xargs node b.mjs`), which this function must not guess "
  + "at rather than picking either half", () => {
  assert.equal(singleNodeInvocation("node packages/guards/src/tree-wide-guards.mjs | xargs node "
    + "packages/guards/src/assert-glob-not-empty.mjs --min=1 --run --runner=rstest"), null);
  assert.equal(singleNodeInvocation("node a.mjs && node b.mjs"), null);
});

test("#2724 singleNodeInvocation: a non-`node` executable resolves to nothing -- the real `lint` shape "
  + "(`eslint .`)", () => {
  assert.equal(singleNodeInvocation("eslint ."), null);
});

/**
 * Maps each command to the program it runs. The bin itself spawns nothing, so a script resolved only to
 * the bin would be charged for nothing: `npm run board:settle` would read `runnable` with no token.
 */
const TABLE ={ "board:settle": "settle-closed-rows.ts", "messaging:listen": "messaging/listen.ts",
  "escapes": "../package.json.mjs", "no-file": "notes.txt" };

const COMMAND_BODY = "atomaut board:settle";

/**
 * Classify `command` from a directory whose `package.json` has the one script `board:settle` = `body`.
 * @param body the script body that `board:settle` is set to in that `package.json`
 * @param commands the command table the resolver reads, TABLE by default, or null for none
 */
function classifyAgainstScript(body: string, commands: Record<string, string> | null = TABLE) {
  const command = "npm run board:settle";
  const project = mkdtempSync(join(tmpdir(), "command-script-"));
  const before = process.cwd();
  try {
    enterScriptProject(project, body);
    return classifyCommand(command, { capabilities: NO_TOKEN, commands });
  } finally {
    process.chdir(before);
    rmSync(project, { recursive: true, force: true });
  }
}

function enterScriptProject(project: string, body: string): void {
  writeFileSync(join(project, "package.json"), JSON.stringify({ scripts: { "board:settle": body } }));
  process.chdir(project);
}

test("#3063 singleNodeInvocation: `atomaut <command>` resolves to the PROGRAM the table names, under the tool's "
  + "src/, in every spelling a project runs the bin by, flags ignored, a subdirectory program kept", () => {
  const settle = join(TOOL_SRC, "settle-closed-rows.ts");
  assert.equal(singleNodeInvocation(COMMAND_BODY, TABLE), settle);
  assert.equal(singleNodeInvocation("pnpm exec atomaut board:settle --dry-run", TABLE), settle);
  assert.equal(singleNodeInvocation("npx atomaut board:settle", TABLE), settle);
  assert.equal(singleNodeInvocation("FOO=1 atomaut board:settle", TABLE), settle);
  assert.equal(singleNodeInvocation("atomaut messaging:listen", TABLE), join(TOOL_SRC, "messaging", "listen.ts"));
  assert.ok(existsSync(settle), "the program the cases above resolve to must exist, or the classify case proves nothing");
});

test("#3063 singleNodeInvocation: a command the table does not name, no table, a program outside src/ or no script "
  + "file, no command, a flag for a command, and a chain all resolve to nothing", () => {
  assert.equal(singleNodeInvocation("atomaut no-such-command", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut board:settle", null), null);
  assert.equal(singleNodeInvocation("atomaut board:settle", {}), null);
  assert.equal(singleNodeInvocation("atomaut escapes", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut no-file", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut --help", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut board:settle && node b.mjs", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut-other board:settle", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut toString", TABLE), null, "an inherited property is not a command");
});

test("#3063 singleNodeInvocation: the tool's OWN table, read by default, never throws -- absent (#3068 not landed) "
  + "reads as no table, present reads as its COMMANDS", () => {
  const resolved = singleNodeInvocation("atomaut board:settle");
  assert.ok(resolved === null || resolved.startsWith(TOOL_SRC), String(resolved));
});

test("#3063 singleNodeInvocation: the `node <file>` form is untouched", () => {
  assert.equal(singleNodeInvocation("node packages/agent-org/src/settle-closed-rows.ts", TABLE),
    "packages/agent-org/src/settle-closed-rows.ts");
});

test("#3063 ACCEPTANCE: `npm run board:settle` is REFUSED for `token` when the script is `atomaut board:settle` -- "
  + "the positive control is the same command against the direct form, which is refused today", () => {
  const direct = classifyAgainstScript(`node ${join(TOOL_SRC, "settle-closed-rows.ts")}`);
  assert.equal(direct.verdict, "refused", "control: the direct form must refuse, or the bin case proves nothing");
  const viaBin = classifyAgainstScript(COMMAND_BODY);
  assert.equal(viaBin.verdict, "refused");
  assert.match(((viaBin)).reason, /settle-closed-rows\.ts requires token/);
});

test("#3063 a bin script whose command the table does not name stays RUNNABLE, and one whose program spawns "
  + "nothing does too -- the refusal tracks the program the table names, not the bin's name", () => {
  assert.equal(classifyAgainstScript("atomaut no-such-command").verdict, "runnable");
  assert.equal(classifyAgainstScript("atomaut board:settle", { "board:settle": "lib/git-environment.ts" }).verdict,
    "runnable");
});

test("#621 ACCEPTANCE: classifyCommand REFUSES board-document-chrome-resolver.test.ts, named, naming the "
  + "chain -- with NO `// requires:` header on the file at all, proving the refusal comes from the "
  + "closure and not from a declaration", () => {
  assert.ok(existsSync(BOARD_STYLE_FIXTURE), "the fixture itself must exist for this test to mean anything");
  assert.deepEqual(testFileRequirements(readFileSync(BOARD_STYLE_FIXTURE, "utf8")), [],
    "sanity: board-document-chrome-resolver.test.ts truly declares no // requires: header -- if this ever "
    + "gains one, the refusal below could be coming from #510's header path instead of #621's closure "
    + "derivation");
  const result = classifyCommand(`npx tsx --test ${BOARD_STYLE_FIXTURE}`, { capabilities: NO_TOKEN });
  assert.equal(result.verdict, "refused");
  const reason = ((result)).reason;
  assert.match(reason, /`token`/);
  assert.match(reason,
    new RegExp(String.raw`board-document-chrome-resolver\.test\.ts requires token via resolveChromeBinary → board-document\.ts:${boardDocumentSpawnLine()}\b`));
});

test("#621 MUTATION TARGET: the identical command RUNS once the job's capabilities carry a token -- "
  + "proving the refusal above tracked the real capability, not a hard-coded no", () => {
  const result = classifyCommand(`npx tsx --test ${BOARD_STYLE_FIXTURE}`, { capabilities: WITH_TOKEN });
  assert.equal(result.verdict, "runnable");
});

test("#621 MUTATION direction (the issue's own instruction): WITHOUT the closure derivation, "
  + "board-document-chrome-resolver.test.ts is classified purely on its (nonexistent) header and RUNS "
  + "against a tokenless job -- reproducing, from a copy of the pre-#621 mechanism, the exact live "
  + "failure #382/#619 measured four times", () => {
  const preClosureUnmet = unmetCommandRequirements(`npx tsx --test ${BOARD_STYLE_FIXTURE}`, NO_TOKEN);
  assert.deepEqual(preClosureUnmet, [],
    "the header-only mechanism finds NOTHING unmet here -- board-document-chrome-resolver.test.ts "
    + "declares no header, so "
    + "the pre-#621 code would have classified this command RUNNABLE against a job with no token, which "
    + "is precisely the defect this row exists to close");
});

test("#621 local-import-closure.ts's own JSDoc example is not read as a real import -- it demonstrates "
  + "`import { collect } from \"./board-data.ts\"` as prose, and a comment-unaware walk treated that "
  + "as a genuine edge into board-data.ts, adding a phantom \"token\" hit with a nonsensical chain "
  + "(\"classifyCommand -> localImports -> collect -> board-data.ts\") to any file merely importing "
  + "`localImports` from it", () => {
  const hits = deriveClosureRequirements("packages/guards/src/local-import-closure.ts");
  assert.deepEqual(hits, [], "the shared closure-walk module must derive nothing from its own docstring");
});

function assertHistoryUseIsRecognised(directory: string): void {
  const entry = join(directory, "asks-history.test.mjs");
  writeFileSync(entry, `export const q = ["rev-parse", "${spell("--is-shallow-repo", "sitory")}"];\n`);
  const report = acceptanceReport(`Closes #1\nAcceptance: npx tsx --test ${entry}\nHistory: full\n`, () => 0);
  assert.ok(report.lines.every((line) => !/WARNING/.test(line)),
    `expected no unused-History warning; got: ${report.lines.join(" | ")}`);
}

test("#621 anyCommandUsesHistory (via acceptanceReport): a closure-derived history need is recognised as "
  + "\"used\" even with no `// requires:` header -- a test that asks the shallow-checkout question (the idiom "
  + "pre-push-resolve-toward-main.test.ts uses) but declares no header; `History: full` naming it must not warn "
  + "as unused", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-history-"));
  try {
    assertHistoryUseIsRecognised(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertToolReachIsFollowed(directory: string): void {
  const { viaTool, viaRelative } = toolReachFixture(directory, (relative) => `import { q } from "${relative}";\nexport const x = q;\n`);
  assert.deepEqual(deriveClosureRequirements(viaRelative).map((h) => h.requirement), ["history"]);
  const hits = deriveClosureRequirements(viaTool);
  assert.deepEqual(hits.map((h) => h.requirement), ["history"]);
  const installed = join(directory, "node_modules", "atomaut", "src", "reader.mjs");
  assert.equal(hits[0].file, installed);
  assert.deepEqual(hits[0].chain, [viaTool, installed], "the chain names the hop, as a relative one does");
}

/**
 * A project tree with `reader.mjs` asking the history question, installed as the tool AND sitting beside the entry; returns both entries.
 * The `atomaut/src/...` import is a bare specifier that the relative walk cannot see, so the reader is installed under node_modules/atomaut and also placed beside the entry.
 * @param directory the project directory the files are written into
 * @param importLine writes the entry's import line from the relative path and the bare specifier
 */
function toolReachFixture(directory: string, importLine: ImportLineWriter): ToolReachEntries {
  const reader = `export const q = ["rev-parse", "${spell("--is-shallow-repo", "sitory")}"];\n`;
  mkdirSync(join(directory, "node_modules", "atomaut", "src"), { recursive: true });
  writeFileSync(join(directory, "node_modules", "atomaut", "src", "reader.mjs"), reader);
  writeFileSync(join(directory, "reader.mjs"), reader);
  const bare = spell("atomaut", "/src/reader.mjs");
  const viaTool = join(directory, "via-tool.test.mjs");
  const viaRelative = join(directory, "via-relative.test.mjs");
  writeFileSync(viaTool, importLine("./reader.mjs", bare).replace("./reader.mjs", () => bare));
  writeFileSync(viaRelative, importLine("./reader.mjs", bare));
  return { viaTool, viaRelative };
}

test("#3103 deriveClosureRequirements: a reader reached ONLY through `atomaut/src/...` derives the requirement the relative path derives", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-tool-reach-"));
  try {
    assertToolReachIsFollowed(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertUninstalledToolImportTerminates(directory: string): void {
  mkdirSync(join(directory, "sub"));
  writeFileSync(join(directory, "sub", "x.test.mjs"), `import { q } from "${spell("atomaut", "/src/nobody-installed.mjs")}";\nexport const x = q;\n`);
  const script = `import { deriveClosureRequirements } from ${JSON.stringify(new URL("../../acceptance-commands/command-classes-and-declarations.ts", import.meta.url).href)};`
    + ` console.log(JSON.stringify(deriveClosureRequirements("sub/x.test.mjs")));`;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: directory, timeout: 30_000, encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), []);
}

test("#3103 deriveClosureRequirements: a RELATIVE entry importing a tool module nobody installed terminates, with nothing derived", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-tool-reach-"));
  try {
    assertUninstalledToolImportTerminates(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertDynamicAndNamespaceToolImports(directory: string): void {
  const { viaTool } = toolReachFixture(directory, (relative) => `const m = await import("${relative}");\nexport const x = m;\n`);
  assert.deepEqual(deriveClosureRequirements(viaTool).map((h) => h.requirement), ["history"]);
  const namespaced = join(directory, "namespaced.test.mjs");
  writeFileSync(namespaced, `import * as reader from "${spell("atomaut", "/src/reader.mjs")}";\nexport const x = reader;\n`);
  assert.deepEqual(deriveClosureRequirements(namespaced).map((h) => h.requirement), ["history"]);
  mkdirSync(join(directory, "node_modules", "other-pkg"), { recursive: true });
  writeFileSync(join(directory, "node_modules", "other-pkg", "reader.mjs"), `export const q = ["${spell("--is-shallow-repo", "sitory")}"];\n`);
  const other = join(directory, "other.test.mjs");
  writeFileSync(other, 'import { q } from "other-pkg/reader.mjs";\nexport const x = q;\n');
  assert.deepEqual(deriveClosureRequirements(other), []);
}

test("#3103 deriveClosureRequirements: the tool is followed through a dynamic import and a namespace import, and a package that is not the tool is not", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-tool-reach-"));
  try {
    assertDynamicAndNamespaceToolImports(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
