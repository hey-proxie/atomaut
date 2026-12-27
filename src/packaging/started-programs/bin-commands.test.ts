import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { main, planInvocation } from "../../bin-program.ts";
import { printCheck } from "../../messaging/selftest/check-program.ts";
import { commandModules } from "../../../scripts/rstest/command-table.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { assertRefusesAndListsCommands, declareVoice } from "./bin-commands.test.support.ts";
import { COMMANDS, DESCRIPTIONS, FIXED_ARGS } from "../../commands.ts";
import type { ScratchRun } from "./bin-commands.types.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const CHECK = new URL("../../messaging/selftest/check.ts", import.meta.url);
/** Far fewer than the tree has; a count this low means the scan is looking in the wrong place. */
const MIN_STARTED_PROGRAMS = 50;
const LONGEST_DESCRIPTION = 110;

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

test("every program under `src/commands/` has a command that runs it, so none is reachable only by its path", () => {
  const started = programs(join(SRC, "commands")).filter((file) => readFileSync(join(SRC, file), "utf8").startsWith("#!"));
  assert.ok(started.length > MIN_STARTED_PROGRAMS, `only ${started.length} programs found; the scan is looking in the wrong place`);
  const run = new Set(Object.values(COMMANDS));
  assert.deepEqual(started.filter((file) => !run.has(file)), [], "give each of these an entry in `COMMAND_TABLE`");
});

test("the checks that read the table as text find the program of every command, but for a plugin's", () => {
  const text = readFileSync(join(SRC, "commands.ts"), "utf8");
  const read = commandModules([{ path: "src/commands.ts", text, raw: text }]);
  const own = Object.entries(COMMANDS).filter(([, file]) => !file.startsWith("../plugins/")).map(([name, file]) => [name, `src/${file}`]);
  assert.deepEqual(Object.fromEntries(read), Object.fromEntries(own));
});

test("every command says what it does in one short line, and no two say the same", () => {
  const descriptions = Object.entries(DESCRIPTIONS);
  const bad = descriptions.filter(([, text]) => !/^[A-Z][^\n]*\s[^\n]*[^.\s]$/.test(text) || text.length > LONGEST_DESCRIPTION);
  assert.deepEqual(bad, [], "a description starts with a capital, has more than one word and no full stop, and fits one line of `atomaut --help`");
  assert.equal(new Set(descriptions.map(([, text]) => text)).size, descriptions.length, "two commands have the same description");
});

test("`atomaut --help` lists every command with what it does, on stdout, and exits 0", async () => {
  const run = await inScratch((scratch) => inProcess(() => main(["--help"]), { ATOMAUT_HOST: "" }, scratch));
  assert.equal(run.status, 0, run.stderr);
  for (const [name, text] of Object.entries(DESCRIPTIONS)) assert.ok(run.stdout.split("\n").some((line) => line.trim().startsWith(`${name} `) && line.endsWith(`  ${text}`)), `${name} is not listed`);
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
  const block = source.slice(source.indexOf("export const COMMAND_TABLE"), source.indexOf("export const COMMANDS"));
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

test("HEY-455: `pr:open edit` reaches the program as `edit`, with no `create` before it", () => {
  const plan = planInvocation(["pr:open", "edit", "7", "--body-file", "b.md"]);
  assert.ok("run" in plan);
  assert.deepEqual(plan.run.args, ["edit", "7", "--body-file", "b.md"]);
});

test("HEY-455: `edit` after the first argument is a value, so `pr:open` still creates", () => {
  const plan = planInvocation(["pr:open", "--title", "edit", "--body-file", "b.md"]);
  assert.ok("run" in plan);
  assert.deepEqual(plan.run.args, ["create", "--title", "edit", "--body-file", "b.md"]);
});

test("HEY-455: the modes that are read are the table's the caller of `planInvocation` hands it", () => {
  const plan = planInvocation(["pr:open", "swap"], { modes: { "pr:open": ["swap"] } });
  assert.ok("run" in plan);
  assert.deepEqual(plan.run.args, ["swap"]);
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
