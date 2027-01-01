/**
 * Requirements derived from a file's import closure: which readers an entry reaches, and the single-node invocation shape.
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure/body-sections-report.ts";
import { classifyCommand, unmetCommandClosureRequirements } from "../../acceptance-commands/acceptance-report-and-closure/command-line-checks.ts";
import { closureRequirementMessage, deriveClosureRequirements, unmetClosureRequirements, unmetScriptRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { singleNodeInvocation } from "../../acceptance-commands/suite-and-checkout-commands/script-entries-and-command-table.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { BOARD_STYLE_FIXTURE, spawnLineOf, spell, startFixtureProject, syntheticBoardDocument, WITH_TOKEN } from "./acceptance-commands-fixture.ts";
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

test("a login is charged to a PROGRAM whose closure reaches `gh`, unless the job has one, and never to a TEST file with the same closure", () => {
  assert.deepEqual(unmetScriptRequirements(BOARD_STYLE_FIXTURE, NO_TOKEN).map((unmet) => unmet.requirement), ["token"]);
  assert.deepEqual(unmetScriptRequirements(BOARD_STYLE_FIXTURE, WITH_TOKEN), []);
  assert.deepEqual(unmetClosureRequirements(BOARD_STYLE_FIXTURE, NO_TOKEN), []);
});

test("#621 unmetCommandClosureRequirements: a non-`tsx --test`, non-node-script command is never inspected", () => {
  assert.deepEqual(unmetCommandClosureRequirements("npm run lint", NO_TOKEN), []);
});

/**
 * The real script, not a fixture: a temp-dir fixture cannot be named by a `package.json` script without
 * editing `package.json` itself. It calls `gh` directly at its own top level, not through a test file.
 */
const SPAWNS_GH_SCRIPT = "packages/agent-org/src/queue/ready-label-audit.ts";

test("#2724 unmetCommandClosureRequirements: `npm run ready:audit` is now inspected, naming its own `gh` "
  + "spawn -- the population `testFilesRunBy` alone could never see, because the command names no "
  + "`.test.ts` file at all", () => {
  assert.ok(existsSync(SPAWNS_GH_SCRIPT), "the fixture script itself must exist for this test to mean anything");
  const unmet = unmetCommandClosureRequirements("npm run ready:audit", NO_TOKEN);
  assert.equal(unmet.length, 1, JSON.stringify(unmet));
  assert.equal(unmet[0].requirement, "token");
  assert.match(unmet[0].message, /ready-label-audit\.ts requires token, at ready-label-audit\.ts:\d+/);
});

test("#2724 ACCEPTANCE: classifyCommand REFUSES `npm run ready:audit` for `token`, exactly as a bare "
  + "`gh ...` line is refused today -- the shape #2724 was filed to close: `classifyCommand` used to fall "
  + "through to `runnable` for this line, and the credential-less acceptance job would have executed it "
  + "for real", () => {
  const result = classifyCommand("npm run ready:audit", { capabilities: NO_TOKEN });
  assert.equal(result.verdict, "refused");
  const reason = ((result)).reason;
  assert.match(reason, /`token`/);
  assert.match(reason, /ready-label-audit\.ts requires token, at ready-label-audit\.ts:\d+/);
});

test("#2724 MUTATION TARGET: the identical command RUNS once the job's capabilities carry a token -- "
  + "proving the refusal above tracked the real capability, not a hard-coded no", () => {
  const withToken = { ...NO_TOKEN, token: true };
  const result = classifyCommand("npm run ready:audit", { capabilities: withToken });
  assert.equal(result.verdict, "runnable");
});

test("#2724: a chain naming the operational script anywhere is still refused (#2207's own shape, "
  + "extended to a plain npm script name)", () => {
  const result = classifyCommand("npm run lint && npm run ready:audit", { capabilities: NO_TOKEN });
  assert.equal(result.verdict, "refused");
  assert.match(((result)).reason, /ready-label-audit\.ts/);
});

test("#2724 singleNodeInvocation: a bare `node <file>` body resolves to the file", () => {
  assert.equal(singleNodeInvocation("node packages/agent-org/src/queue/ready-label-audit.ts"),
    "packages/agent-org/src/queue/ready-label-audit.ts");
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
 * the bin would be charged for nothing: `npm run ready:audit` would read `runnable` with no token.
 */
const TABLE ={ "ready:audit": "queue/ready-label-audit.ts", "messaging:listen": "messaging/listen.ts",
  "escapes": "../package.json.mjs", "no-file": "notes.txt" };

const COMMAND_BODY = "atomaut ready:audit";

/**
 * Classify `npm run ready:audit` where that script is `body`.
 * @param body the script body that `ready:audit` is set to
 * @param commands the command table the resolver reads
 */
function classifyAgainstScript(body: string, commands?: Record<string, string>) {
  return classifyInProject("npm run ready:audit", { scripts: { "ready:audit": body } }, commands);
}

/**
 * Classify `command` from a directory whose root `package.json` is `manifest`, every program taken to exist.
 * @param command the command line to classify
 * @param manifest the whole content of that `package.json`
 * @param commands the command table the resolver reads, TABLE by default
 */
function classifyInProject(command: string, manifest: object, commands: Record<string, string> = TABLE) {
  const project = mkdtempSync(join(tmpdir(), "command-script-"));
  const before = process.cwd();
  try {
    enterProject(project, manifest);
    return classifyCommand(command, { capabilities: NO_TOKEN, commands, commandExists: () => true });
  } finally {
    process.chdir(before);
    rmSync(project, { recursive: true, force: true });
  }
}

function enterProject(project: string, manifest: object): void {
  writeFileSync(join(project, "package.json"), JSON.stringify(manifest));
  process.chdir(project);
}

test("#3063 singleNodeInvocation: `atomaut <command>` resolves to the PROGRAM the table names, under the tool's "
  + "src/, in every spelling a project runs the bin by, flags ignored, a subdirectory program kept", () => {
  const audit = join(TOOL_SRC, "queue", "ready-label-audit.ts");
  assert.equal(singleNodeInvocation(COMMAND_BODY, TABLE), audit);
  assert.equal(singleNodeInvocation("pnpm exec atomaut ready:audit --dry-run", TABLE), audit);
  assert.equal(singleNodeInvocation("npx atomaut ready:audit", TABLE), audit);
  assert.equal(singleNodeInvocation("FOO=1 atomaut ready:audit", TABLE), audit);
  assert.equal(singleNodeInvocation("atomaut messaging:listen", TABLE), join(TOOL_SRC, "messaging", "listen.ts"));
  assert.ok(existsSync(audit), "the program the cases above resolve to must exist, or the classify case proves nothing");
});

test("#3063 singleNodeInvocation: a command the table does not name, no table, a program outside src/ or no script "
  + "file, no command, a flag for a command, and a chain all resolve to nothing", () => {
  assert.equal(singleNodeInvocation("atomaut no-such-command", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut ready:audit", null), null);
  assert.equal(singleNodeInvocation("atomaut ready:audit", {}), null);
  assert.equal(singleNodeInvocation("atomaut escapes", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut no-file", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut --help", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut ready:audit && node b.mjs", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut-other ready:audit", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut toString", TABLE), null, "an inherited property is not a command");
});

test("#3063 singleNodeInvocation: the tool's OWN table, read by default, never throws -- absent (#3068 not landed) "
  + "reads as no table, present reads as its COMMANDS", () => {
  const resolved = singleNodeInvocation("atomaut ready:audit");
  assert.ok(resolved === null || resolved.startsWith(TOOL_SRC), String(resolved));
});

test("#3063 singleNodeInvocation: the `node <file>` form is untouched", () => {
  assert.equal(singleNodeInvocation("node packages/agent-org/src/queue/ready-label-audit.ts", TABLE),
    "packages/agent-org/src/queue/ready-label-audit.ts");
});

test("#3063 ACCEPTANCE: `npm run ready:audit` is REFUSED for `token` when the script is `atomaut ready:audit` -- "
  + "the positive control is the same command against the direct form, which is refused today", () => {
  const direct = classifyAgainstScript(`node ${join(TOOL_SRC, "queue", "ready-label-audit.ts")}`);
  assert.equal(direct.verdict, "refused", "control: the direct form must refuse, or the bin case proves nothing");
  const viaBin = classifyAgainstScript(COMMAND_BODY);
  assert.equal(viaBin.verdict, "refused");
  assert.match(((viaBin)).reason, /ready-label-audit\.ts requires token/);
});

test("#3063 a bin script whose command the table does not name stays RUNNABLE, and one whose program spawns "
  + "nothing does too -- the refusal tracks the program the table names, not the bin's name", () => {
  assert.equal(classifyAgainstScript("atomaut no-such-command").verdict, "runnable");
  assert.equal(classifyAgainstScript("atomaut ready:audit", { "ready:audit": "lib/git-environment.ts" }).verdict,
    "runnable");
});

test("a program that starts no `gh` itself, and asks the code host through `plugins/rows.ts`, is refused for `token` too", () => {
  const program = "trunk/trunk-sweep.ts";
  const asking = `import { rows } from ${JSON.stringify(join(TOOL_SRC, "plugins", "rows.ts"))};\n`;
  assert.deepEqual(requirementsOfProgram(`${asking}${WITHOUT_A_SPAWN}`), ["token"], "a program whose whole text is known to start nothing");
  assert.deepEqual(requirementsOfProgram(WITHOUT_A_SPAWN), [], "control: the same program without the import needs nothing");
  const judged = classifyAgainstScript("atomaut trunk-sweep", { "trunk-sweep": program });
  assert.ok(judged.verdict === "refused");
  assert.match(judged.reason, /trunk-sweep\.ts requires token/);
});

const WITHOUT_A_SPAWN = "export const answer = 1;\n";

/**
 * The requirements derived for a program that holds `text` and nothing else.
 * @param text the program's whole source
 */
function requirementsOfProgram(text: string): string[] {
  const program = join(temporaryDirectory("closure-program-"), "program.ts");
  writeFileSync(program, text);
  return deriveClosureRequirements(program).map(({ requirement }) => requirement);
}

test("board-document-chrome-resolver.test.ts RUNS in a job with no login, though its imports reach `gh`: it calls nothing that does", () => {
  assert.ok(existsSync(BOARD_STYLE_FIXTURE), "the fixture itself must exist for this test to mean anything");
  assert.equal(classifyCommand(`npx tsx --test ${BOARD_STYLE_FIXTURE}`, { capabilities: NO_TOKEN }).verdict, "runnable");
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
  + "\"used\" -- `History: full` naming a test that asks the shallow-checkout question must not warn as unused", () => {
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

test("HEY-670: a `run <script>` line is runnable where the root package.json has no `scripts`, or a null one", () => {
  const lines = ["cd middleware && pnpm run build && pnpm exec rstest run a.test.ts", "cd middleware && pnpm run lint",
    "pnpm run typecheck"];
  for (const line of lines) assert.equal(classifyInProject(line, { name: "x" }).verdict, "runnable", line);
  assert.equal(classifyInProject("pnpm run typecheck", { scripts: null }).verdict, "runnable");
});
