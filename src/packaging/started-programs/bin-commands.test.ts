// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { main, planInvocation } from "../../bin-program.ts";
import { printCheck } from "../../messaging/selftest/check-program.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { assertRefusesAndListsCommands, declareVoice } from "./bin-commands.test.support.ts";
import { COMMANDS, FIXED_ARGS, INTERNAL } from "../../commands.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ScratchRun } from "./bin-commands.types.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const CHECK = new URL("../../messaging/selftest/check.ts", import.meta.url);
const HEADER = /^\/\/ command:/m;
const NOT_A_COMMAND = "(not a command)";
const HEADER_WINDOW_LINES = 20;
/** Far fewer than the tree has; a count this low means the scan is looking in the wrong place. */
const MIN_PROGRAMS_WITH_HEADER = 50;

/**
 * Every non-test `.mjs` or `.ts` file under `src/`, as a path relative to it.
 * @param directory the directory to walk, `src/` when none is given
 */
function programs(directory = SRC): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : programs(path);
    return /\.(mjs|ts)$/.test(entry.name) && !entry.name.includes(".test.") ? [relative(SRC, path).split(sep).join("/")] : [];
  });
}

/**
 * The first `// command:` line of a program's first lines, or `undefined`: a header is a header, a mention of one further down is not.
 * @param file the program's path, relative to `src/`
 */
function headerOf(file: string): string | undefined {
  return readFileSync(join(SRC, file), "utf8").split("\n").slice(0, HEADER_WINDOW_LINES).find((line) => HEADER.test(line));
}

const withHeader = programs().filter((file) => headerOf(file) !== undefined);

test("POSITIVE CONTROL: the scan finds programs with a `// command:` header, and the INTERNAL ones are among them", () => {
  assert.ok(withHeader.length > MIN_PROGRAMS_WITH_HEADER, `only ${withHeader.length} programs carry a header; the scan is looking in the wrong place`);
  for (const file of Object.keys(INTERNAL)) assert.ok(withHeader.includes(file), `${file} is INTERNAL but the scan did not see its header`);
});

test("(d) every program whose header says `// command:` is in COMMANDS or INTERNAL", () => {
  assert.ok(withHeader.length > 0, "no program declares a command, so nothing below is checked");
  const mapped = new Set(Object.values(COMMANDS));
  const unplaced = withHeader.filter((file) => !mapped.has(file) && !Object.hasOwn(INTERNAL, file));
  assert.deepEqual(unplaced, [], `these programs declare a command and no command runs them (add a COMMANDS entry, or an INTERNAL one with its reason): ${unplaced.join(", ")}`);
});

test("(d) INTERNAL is exactly the programs whose header says `(not a command)`, each with a reason, and none is also a command", () => {
  const saysNot = withHeader.filter((file) => headerOf(file)?.includes(NOT_A_COMMAND));
  assert.deepEqual(Object.keys(INTERNAL).toSorted(compareCodeUnits), saysNot.toSorted(compareCodeUnits));
  for (const [file, reason] of Object.entries(INTERNAL)) {
    assert.ok(reason.trim().length > 0, `${file} is INTERNAL with no reason`);
    assert.ok(!Object.values(COMMANDS).includes(file), `${file} is INTERNAL and also a command`);
  }
});

/**
 * A command's program is under `src/`, or is a bundled plugin's own (`../plugins/<name>/<file>`): the one place the table may leave `src/`, and only into `plugins/`.
 * @param file the program a command names, as `COMMANDS` gives it
 */
function staysInTree(file: string): boolean {
  const isInPlugin = file.startsWith("../plugins/") && !file.slice("../plugins/".length).split("/").includes("..");
  return !file.startsWith("/") && (isInPlugin || !file.split("/").includes(".."));
}

test("every COMMANDS entry names a program that exists under src/ or in a bundled plugin, none climbs out of those, and every FIXED_ARGS key is a command", () => {
  assert.equal(staysInTree("../plugins/github/stack-live-check-command.ts"), true, "CONTROL: a bundled plugin's program is allowed");
  for (const refused of ["../x.ts", "../plugins/../src/x.ts", "/etc/passwd", "ticket-mode/../../x.ts"]) assert.equal(staysInTree(refused), false, `${refused} leaves the tree`);
  for (const [name, file] of Object.entries(COMMANDS)) {
    assert.ok(staysInTree(file), `${name} -> ${file} leaves src/ and plugins/`);
    assert.ok(existsSync(join(SRC, file)), `${name} -> ${file} does not exist`);
  }
  for (const name of Object.keys(FIXED_ARGS)) assert.ok(Object.hasOwn(COMMANDS, name), `FIXED_ARGS names ${name}, which is no command`);
});

/**
 * What a command's program has besides its start: a start line missing, or something for another file to import.
 * @param source the program's text
 */
function mixesCommandAndModule(source: string): boolean {
  return !source.startsWith("#!/usr/bin/env node\n") || /^export /m.test(source);
}

test("every command's program only starts its module: it begins with `#!` and exports nothing, so no file is both a command and shared code", () => {
  assert.equal(mixesCommandAndModule('#!/usr/bin/env node\nimport { main } from "./x-program.ts";\n\nmain();\n'), false, "CONTROL: a thin program passes");
  for (const mixed of ["export function main() {}\nif (import.meta.url === entry) main();\n", "#!/usr/bin/env node\nexport const LIMIT = 1;\n"]) assert.equal(mixesCommandAndModule(mixed), true, `CONTROL: ${mixed}`);
  const mixing = Object.values(COMMANDS).filter((file) => mixesCommandAndModule(readFileSync(join(SRC, file), "utf8")));
  assert.deepEqual(mixing, [], `put the shared code of these in \`<name>-program.ts\` and leave only the start here: ${mixing.join(", ")}`);
});

test("the table's keys are written once each: an object literal silently keeps the LAST of a duplicated key", () => {
  const source = readFileSync(join(SRC, "commands.ts"), "utf8");
  const block = source.slice(source.indexOf("export const COMMANDS"), source.indexOf("export const FIXED_ARGS"));
  const written = block.matchAll(/^ {2}"([^"]+)":/gm).map((match) => match[1]).toArray();
  assert.equal(written.length, Object.keys(COMMANDS).length, "a key is written twice");
});

test("POSITIVE CONTROL: a known command dispatches to its program with the table's fixed arguments before the caller's", () => {
  const plan = planInvocation(["pr:open", "--title", "x"]);
  assert.ok("run" in plan);
  assert.equal(plan.run.program, join(SRC, COMMANDS["pr:open"]));
  assert.deepEqual(plan.run.args, [...FIXED_ARGS["pr:open"], "--title", "x"]);
});

for (const command of ["pr:open", "pr:edit"] as const) {
  test(`#3357: \`${command}\` with and without the mode word the table already supplies reaches the program with exactly one`, () => {
    const [mode] = FIXED_ARGS[command];
    const flagsOnly = planInvocation([command, "--title", "t", "--body-file", "b.md"]);
    const withMode = planInvocation([command, mode, "--title", "t", "--body-file", "b.md"]);
    assert.ok("run" in flagsOnly && "run" in withMode);
    assert.deepEqual(withMode.run.args, flagsOnly.run.args);
    assert.deepEqual(withMode.run.args, [mode, "--title", "t", "--body-file", "b.md"]);
  });
}

test("#3357: only a LEADING repeat is dropped -- the same word later in the caller's arguments is a value, not a mode", () => {
  const plan = planInvocation(["pr:open", "--title", "create", "--body-file", "b.md"]);
  assert.ok("run" in plan);
  assert.deepEqual(plan.run.args, ["create", "--title", "create", "--body-file", "b.md"]);
});

for (const [what, argv, pattern] of [
  ["an unknown name", ["no-such-command"], /`no-such-command` is not a command/],
  ["no name at all", [], /no command given, and there is no default one/],
  ["a name inherited from Object.prototype", ["constructor"], /`constructor` is not a command/],
] as const) {
  test(`(c) ${what} REFUSES and lists the commands, in a directory that holds no project`, async () => {
    const run = await inScratch((scratch) => inProcess(() => main(argv), { ATOMAUT_HOST: "" }, scratch));
    assertRefusesAndListsCommands(run, pattern);
  });
}

/** What `run` answers in a new directory, which is removed after it. */
async function inScratch<T>(run: ScratchRun<T>): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), "bin-commands-"));
  try {
    return await run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("HEY-85: `messaging:check` is a command, as the board's fix line and docs/messaging.md say: run in a voice project, it says there is no chairman file to have", async () => {
  const plan = planInvocation(["messaging:check"]);
  assert.ok("run" in plan);
  assert.equal(plan.run.program, fileURLToPath(CHECK));
  const run = await inScratch((project) => {
    declareVoice(project);
    return inProcess(asProgram(CHECK, plan.run.args, printCheck), { ATOMAUT_HOST: "" }, project);
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^chairman file: none \(the provider voice declares its identity\)$/m);
});
