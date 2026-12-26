/**
 * a11ign/a11ign#4407: A PROJECT REACHES AGENT-ORG BY A DECLARED NAME, NEVER BY A PATH UNDER `src/`.
 *
 * The sweep is still renaming files, so a project that holds a path repeats the failure with each release. `package.json` therefore carries an
 * `exports` map (subpath -> file) and a `bin`; this file pins WHAT IS DECLARED, which is the only contract.
 *
 * Three things are pinned, and each has its own control:
 *   1. the `exports` subpaths are exactly `DECLARED_EXPORTS`' keys, and Node itself resolves each one to the file the map names;
 *   2. each subpath, imported, carries every name a11ign's callers use (`DECLARED_EXPORTS`' values);
 *   3. the `bin` subcommands a project runs are in the command table and name a program that exists (`DECLARED_COMMANDS`).
 *
 * A source file the declaration does not name may be renamed or moved and nothing here moves; removing a declared name fails.
 * To add a name to the interface, add it to the lists below AND to `package.json`: the test refuses either alone.
 * The Node-resolution test uses `createRequire`, not `import.meta.resolve`, because rstest replaces the latter with an object that has no `resolve`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { COMMANDS } from "./commands.ts";
import type { Manifest, SubpathCheck } from "./public-interface.types.ts";

/** subpath -> the names a project's callers import from it (counted in a11ign/a11ign on origin/main, 2026-10-09). */
const DECLARED_EXPORTS: Readonly<Record<string, readonly string[]>> = {
  "./acceptance-commands": ["extractClosesDeclaration", "closesReferences", "hasFullHistoryDeclaration", "acceptanceSourceOfThisPullRequest"],
  "./acceptance-file": ["resolveAcceptanceSource", "sectionsTextOf", "sourceLine", "acceptanceFileForBranch", "isAcceptancePath"],
  "./board-data": ["REPO", "gh"],
  "./board-document": ["resolveChromeBinary"],
  "./leak-patterns": ["assertNoLeakInArgv", "leakRefusalReason"],
  "./merge-guard-lookups": ["gh"],
  "./newest-check-run": ["newestPerName", "newestConclusionOf"],
  "./pr-open": ["checkBody"],
  "./project-config": ["homeProjectDeclaration"],
  "./tree-wide-guard": ["declareTreeWideGuard"],
};
/** `./package.json` is declared too, but it is data and has no names to carry. */
const DATA_EXPORTS = ["./package.json"];
/** the `bin` subcommands a project runs, and so the ones a rename of their program must not remove. */
const DECLARED_COMMANDS = ["acceptance-commands", "owned-path-signoff", "board:document", "worktree:whose", "worktree:stamp", "state:path"];

/**
 * Orders two strings by their code units, the order the plain `.sort()` gives.
 * @param a the first string
 * @param b the second string
 */
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("the exports map holds exactly the declared subpaths", () => {
  const actual = Object.keys(readManifest(ROOT).exports ?? {}).toSorted(compareCodeUnits);
  assert.deepEqual(actual, [...Object.keys(DECLARED_EXPORTS), ...DATA_EXPORTS].toSorted(compareCodeUnits));
});

test("Node resolves each declared subpath, through the package name, to the file the map names", () => {
  const map = readManifest(ROOT).exports ?? {};
  const resolveFromPackage = createRequire(join(ROOT, "package.json")).resolve;
  for (const subpath of Object.keys(DECLARED_EXPORTS)) {
    assert.equal(resolveFromPackage(`atomaut${subpath.slice(1)}`), join(ROOT, map[subpath] as string), subpath);
  }
});

test("every declared subpath carries every name a project's callers use", () => {
  assert.deepEqual(interfaceProblems(ROOT, DECLARED_EXPORTS), []);
  assert.equal(Object.values(DECLARED_EXPORTS).flat().length, 20);
});

test("every declared subcommand is in the command table and names a program that exists", () => {
  const table = COMMANDS as Record<string, string>;
  for (const command of DECLARED_COMMANDS) {
    assert.ok(Object.hasOwn(table, command), `${command} is not an atomaut subcommand`);
    assert.ok(existsSync(join(ROOT, "src", table[command] as string)), `${command} names ${table[command]}, which is no file`);
  }
});

/** The controls run on a fixture package, so the real one is never mutated. */
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "public-interface-"));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", exports: { "./thing": "./src/thing.mjs" } }));
  writeFileSync(join(root, "src", "thing.mjs"), "export const kept = 1;\nexport const alsoKept = 2;\n");
  writeFileSync(join(root, "src", "internal.mjs"), "export const unrelated = 3;\n");
  return root;
}
const FIXTURE_DECLARES = { "./thing": ["kept", "alsoKept"] } as const;

test("CONTROL: the fixture as built passes", () => {
  const root = fixture();
  try {
    assert.deepEqual(interfaceProblems(root, FIXTURE_DECLARES), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CONTROL (the row's positive): renaming a source file the declaration does not name leaves the declared list passing", () => {
  const root = fixture();
  try {
    renameSync(join(root, "src", "internal.mjs"), join(root, "src", "renamed-internal.mjs"));
    assert.deepEqual(interfaceProblems(root, FIXTURE_DECLARES), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CONTROL (the row's negative): removing a declared name, or a declared subpath, fails", () => {
  const root = fixture();
  try {
    assertRemovedNameAndSubpathFail(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function assertRemovedNameAndSubpathFail(root: string) {
  writeFileSync(join(root, "src", "thing.mjs"), "export const kept = 1;\n");
  assert.deepEqual(interfaceProblems(root, FIXTURE_DECLARES), ["./thing: ./src/thing.mjs does not export alsoKept"]);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", exports: {} }));
  assert.deepEqual(interfaceProblems(root, FIXTURE_DECLARES), ["./thing: not in \"exports\""]);
}

test("CONTROL: renaming a DECLARED target without moving the map entry with it fails, naming the file", () => {
  const root = fixture();
  try {
    assertRenamedTargetFailsUntilMapMoves(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function assertRenamedTargetFailsUntilMapMoves(root: string) {
  renameSync(join(root, "src", "thing.mjs"), join(root, "src", "moved.mjs"));
  assert.deepEqual(interfaceProblems(root, FIXTURE_DECLARES), ['./thing: "exports" names ./src/thing.mjs, which is no file']);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", exports: { "./thing": "./src/moved.mjs" } }));
  assert.deepEqual(interfaceProblems(root, FIXTURE_DECLARES), []);
}

/**
 * Every way the declaration at `root` fails to deliver `declared`: the subpath missing, its file missing, or a name not exported.
 * A renamed target passes once its map entry names the new file, so the name a project holds does not change.
 */
function interfaceProblems(root: string, declared: Readonly<Record<string, readonly string[]>>): string[] {
  const problems: string[] = [];
  const map = readManifest(root).exports ?? {};
  for (const [subpath, names] of Object.entries(declared)) {
    problems.push(...subpathProblems({ root, map, subpath, names }));
  }
  return problems;
}

function subpathProblems({ root, map, subpath, names }: SubpathCheck): string[] {
  const target = map[subpath];
  if (target === undefined) return [`${subpath}: not in "exports"`];
  if (!existsSync(join(root, target))) return [`${subpath}: "exports" names ${target}, which is no file`];
  const problems: string[] = [];
  const exported = exportedNames(join(root, target));
  for (const name of names) {
    if (!exported.has(name)) problems.push(`${subpath}: ${target} does not export ${name}`);
  }
  return problems;
}

/**
 * The names `file` exports, READ and not run: importing `project-config.ts` resolves the project at import and refuses outside one, and this
 * file's job is the declaration, not any module's behaviour. `noResolve` keeps the program to the one file; a re-exported binding
 * (`export { REPO }`) is still an export of it. A module built on `export *` would under-read, which fails loudly rather than passing.
 */
function exportedNames(file: string): Set<string> {
  const program = ts.createProgram([file], { allowJs: true, noResolve: true, noEmit: true, skipLibCheck: true });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  return new Set((moduleSymbol === undefined ? [] : checker.getExportsOfModule(moduleSymbol)).map((symbol) => symbol.getName()));
}

function readManifest(root: string): Manifest {
  return JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Manifest;
}
