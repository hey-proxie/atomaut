/**
 * Prints every GitHub call the tool's source makes, so a tracker port is cut against a list that cannot go stale.
 * Run it with `node --import tsx src/packaging/gh-call-inventory.ts`.
 * The detector that files a row when a new direct call appears outside the adapter is not here, since "outside the adapter" needs the adapter (D1b).
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { TOOL_REPO_ENV } from "../lib/pin-ratchet.ts";
import { shellCommandWords } from "../lib/shell-command-words.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The tree this file sits in: a checkout, or the gate's laid-out copy of one. */
export const REPO_ROOT = join(HERE, "..", "..");
export const INVENTORY_PATH = "docs/gh-call-inventory.json";

/**
 * The tree the inventory describes: the checkout `env[TOOL_REPO_ENV]` names where the gate set it, else the tree this file sits in.
 * A walk of the gate's laid-out copy would count helpers that are not this repository's, so the scan reads the checkout the copy came from.
 *
 * @param env the environment the gate sets, `process.env` by default
 */
export function judgedRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env[TOOL_REPO_ENV] || REPO_ROOT;
}

/** Directories the scan does not enter. `fixtures` is test data, not a call the product makes, and one fixture spawns `gh` on purpose, so a port is not cut against it. */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(["node_modules", "fixtures"]);

const TEST_FILE = /\.test\.(?:ts|mjs)$/;
const SOURCE_FILE = /\.(?:ts|mjs)$/;

/** The command `gh` is spawned as. The one place the word is compared against. */
const GH_COMMAND = "gh";

/**
 * The subcommands that make `gh <command> <subcommand>` a shape. A closed list, because an array that starts `["run", ...]` is as likely to be
 * `pnpm run` as `gh run`, and only the second element settles it. `api` has no subcommand: it is `api graphql` or `api rest`.
 */
const SUBCOMMANDS: Readonly<Record<string, readonly string[]>> = Object.freeze(Object.fromEntries(Object.entries({
  issue: "list view create edit comment close reopen develop status transfer delete lock unlock pin unpin",
  pr: "list view create edit comment close reopen merge ready checks diff review status checkout update-branch",
  label: "list create edit delete clone",
  run: "list view watch rerun download cancel delete",
  release: "list view create upload download delete edit",
  workflow: "list view run enable disable",
  repo: "view list create edit clone fork delete sync",
  project: "list view item-list item-add item-edit item-create item-delete field-list create edit close",
  search: "issues prs repos commits code",
  auth: "status token login refresh",
  cache: "list delete",
  secret: "list set delete",
  variable: "list get set delete",
  ruleset: "list view check",
}).map(([command, words]) => [command, words.split(" ")])));

/** `--label x`, `--add-label x`, `--remove-label x` and the `=` spellings: the flags whose argument is a label name. */
const LABEL_FLAG = /^--(?:add-|remove-)?label(?:=(.*))?$/;

/**
 * The names that make a constant a LABEL constant: `READY_LABEL`, `CLASS_LABEL_PREFIX`, and the four prefixes `project-vocabulary.ts` reads from
 * `.agent-org/project.json` (`LANE_PREFIX`, `SESSION_PREFIX`, `ANSWER_PREFIX`) and `HOLD_PREFIX`. By NAME, because those prefixes are not literals
 * in the source, so a vocabulary read from literal values alone would drop three of the five commonest.
 */
const LABEL_CONSTANT = /(?:^|_)LABEL(?:S)?(?:_PREFIX)?$|^(?:LANE|SESSION|ANSWER|HOLD)_PREFIX$/;

/**
 * A shape is counted wherever it sits in the file, because most files spawn through a one-line wrapper and write their arguments at its call sites.
 * Read and write are not told apart for labels: that needs the data flow, and a guess would be a number nobody can check.
 * A file that calls a parser in another file is not followed for `parsesCloses`.
 * A file that spawns with its arguments built in another file has `spawns` and no shapes, which is a fact about the file and not a gap to be hidden.
 */
export type FileEntry = {
  /** The number of spawn sites that name `gh` as their command, literally. */
  spawns: number;
  /** Shape to the number of array literals of that shape in the file. */
  calls: Record<string, number>;
  /** Label constants the file references and label-flag arguments it writes, sorted. */
  labels: string[];
  /** Whether the file holds a regular expression that names `Closes`. */
  parsesCloses: boolean;
};

export type CauseEntry = {
  group: string;
  /** Files in the inventory that name this cause as a string literal: where an order for it is built or read. Their entries are the lookup. */
  namedIn: string[];
};

/**
 * A call is a call site in the source, never a runtime call, so the numbers size the port and say nothing about how many requests a tick spends (`GH_READS` in `work-gate.ts` is that table).
 */
export type Inventory = {
  generatedBy: string;
  summary: { files: number; spawns: number; calls: number; shapes: Record<string, number> };
  files: Record<string, FileEntry>;
  causes: Record<string, CauseEntry>;
};

/**
 * The directories whose source files the scan reads: the tool's source, the scripts it is checked with, and the bundled plugins.
 * Widened by A11-160, which moves every call into `plugins/github`, so the rule that no file outside it calls `gh` sees every file that could.
 */
const SOURCE_DIRECTORIES = ["src", "scripts", "plugins"] as const;

/** The directories whose shell scripts the scan reads: the host's programs, the source's scripts, and the plugins'. */
const SHELL_DIRECTORIES = ["host", "src", "plugins"] as const;

/** A first line that names a shell: `#!/bin/sh`, `#!/usr/bin/env bash`. */
const SHELL_SHEBANG = /^#!.*\b(?:ba|z|da)?sh\b/;

const isString = (node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);

/** A regular expression literal, or the source of a `RegExp`, that names `Closes`; and `project-vocabulary.ts`'s name for the field the declaration reads. */
const NAMES_CLOSES = /\bcloses?\b|clos\(es\)/i;
const CLOSES_FIELD = "CLOSES_FIELD";

/**
 * A file makes `gh` calls when a spawn site names `gh`, or when it holds a shape: a runner injected from another file does the spawning there.
 * A search for the literal command alone would leave out calls the port must cover.
 *
 * @param entry what the scan found in the file
 */
const makesGhCalls = (entry: FileEntry): boolean => entry.spawns > 0 || Object.keys(entry.calls).length > 0;

/**
 * Writes the (ignored, uncommitted) file from the tree this file sits in: a developer's action, in a checkout, so `ATOMAUT_TOOL_REPO` is not read.
 * It is not committed: a committed copy is rewritten by every pull request that adds or changes a `gh` call, so concurrent pull requests conflict on it, and an uncommitted scan cannot be stale.
 */
function main(): void {
  const inventory = buildInventory(REPO_ROOT);
  writeFileSync(join(REPO_ROOT, INVENTORY_PATH), render(inventory));
  console.log(`${INVENTORY_PATH}: ${inventory.summary.files} files, ${inventory.summary.spawns} spawn sites, ${inventory.summary.calls} shapes counted`);
}

/**
 * The file's text for an inventory: two-space JSON and a final newline, so two runs over one tree are byte-identical and a diff of two trees reads.
 *
 * @param inventory the inventory to write
 */
export function render(inventory: Inventory): string {
  return `${JSON.stringify(inventory, null, 2)}\n`;
}

/**
 * The inventory of the tree at `root`, built in memory. Pure in `root`: it reads files and writes none.
 *
 * @param root the tree to describe, the checkout by default
 */
export function buildInventory(root: string = REPO_ROOT): Inventory {
  const files = ghCallingFiles(root);
  const { spawns, calls, shapes } = totalsOf(files);
  return {
    generatedBy: "src/packaging/gh-call-inventory.ts",
    summary: { files: Object.keys(files).length, spawns, calls, shapes },
    files,
    causes: causesOf(root, files),
  };
}

function ghCallingFiles(root: string): Record<string, FileEntry> {
  const files: Record<string, FileEntry> = {};
  for (const file of sourceFiles(root)) {
    const entry = readFile(root, file);
    if (makesGhCalls(entry)) files[file] = entry;
  }
  for (const file of shellFiles(root)) {
    const entry = shellEntry(root, file);
    if (makesGhCalls(entry)) files[file] = entry;
  }
  return files;
}

function totalsOf(files: Record<string, FileEntry>): { spawns: number; calls: number; shapes: Record<string, number> } {
  const shapes: Record<string, number> = {};
  let spawns = 0, calls = 0;
  for (const entry of Object.values(files)) {
    spawns += entry.spawns;
    for (const [shape, count] of Object.entries(entry.calls)) {
      shapes[shape] = (shapes[shape] ?? 0) + count;
      calls += count;
    }
  }
  return { spawns, calls, shapes: byCountThenName(shapes) };
}

function byCountThenName(shapes: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(shapes).sort(([a, x], [b, y]) => y - x || a.localeCompare(b)));
}

function causesOf(root: string, files: Record<string, FileEntry>): Record<string, CauseEntry> {
  const declared = declaredCauses(root);
  const causes: Record<string, CauseEntry> = {};
  const literals = new Map(Object.keys(files).filter((file) => SOURCE_FILE.test(file)).map((file) => [file, literalsOf(root, file)] as const));
  for (const { cause, group } of declared) {
    causes[cause] = {
      group,
      namedIn: Object.keys(files).filter((file) => file !== "src/failures/cause-declaration.ts" && literals.get(file)?.has(cause)),
    };
  }
  return causes;
}

/**
 * Every non-test source file under `root`'s `src/`, `scripts/` and `plugins/`, as paths from `root` with forward slashes, sorted so the output does not depend on the directory order.
 *
 * @param root the tree to walk
 */
export function sourceFiles(root: string): string[] {
  return filesUnder(root, SOURCE_DIRECTORIES, (_path, name) => SOURCE_FILE.test(name) && !TEST_FILE.test(name));
}

/**
 * The files under the directories `root` has among `directories`, as paths from `root` with forward slashes, that `wanted` accepts, sorted so the output does not depend on the directory order.
 *
 * @param root the tree to walk
 * @param directories the top-level directories to walk, when `root` has them
 * @param wanted whether a file is kept, given its path and its name
 */
function filesUnder(root: string, directories: readonly string[], wanted: (path: string, name: string) => boolean): string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (!entry.isDirectory() && wanted(path, entry.name)) found.push(relative(root, path).split(sep).join("/"));
      else if (entry.isDirectory() && !SKIPPED_DIRECTORIES.has(entry.name)) walk(path);
    }
  };
  for (const directory of directories) if (existsSync(join(root, directory))) walk(join(root, directory));
  return found.sort();
}

/**
 * Every shell script under `root`'s `host/`, `src/` and `plugins/`, as paths from `root` with forward slashes, sorted.
 *
 * @param root the tree to walk
 */
export function shellFiles(root: string): string[] {
  return filesUnder(root, SHELL_DIRECTORIES, isShellScript);
}

/**
 * Whether the file at `path` is a shell script: a `.sh` file, or one whose first line is a shell's shebang.
 *
 * @param path the file's path
 * @param name the file's name, without its directory
 */
function isShellScript(path: string, name: string): boolean {
  if (name.endsWith(".sh")) return true;
  if (name.includes(".")) return false;
  const [first = ""] = readFileSync(path, "utf8").split("\n", 1);
  return SHELL_SHEBANG.test(first);
}

/**
 * A shell script's entry: how many times it runs `gh` as a command word, by basename (`/usr/bin/gh` counts, `gh-real` does not).
 * A script has `spawns` and no shapes, since it writes its arguments after the command word.
 *
 * @param root the tree the file is in
 * @param file the script's path from `root`
 */
function shellEntry(root: string, file: string): FileEntry {
  const spawns = shellCommandWords(readFileSync(join(root, file), "utf8")).filter((word) => basename(word.replace(/^['"]|['"]$/g, "")) === GH_COMMAND).length;
  return { spawns, calls: {}, labels: [], parsesCloses: false };
}

/**
 * The TypeScript AST is read, so a `gh` named in a comment or a string is not a spawn.
 *
 * @param root the tree the file is in
 * @param file the file's path from `root`
 */
function readFile(root: string, file: string): FileEntry {
  const scan: FileScan = { source: parse(root, file), entry: { spawns: 0, calls: {}, labels: [], parsesCloses: false }, labelNames: new Set<string>() };
  visitNodes(scan.source, scan);
  scan.entry.labels = [...scan.labelNames].sort();
  scan.entry.calls = Object.fromEntries(Object.entries(scan.entry.calls).sort(([a], [b]) => a.localeCompare(b)));
  return scan.entry;
}

function visitNodes(node: ts.Node, scan: FileScan): void {
  countNode(node, scan);
  ts.forEachChild(node, (child) => visitNodes(child, scan));
}

function countNode(node: ts.Node, scan: FileScan): void {
  const { entry } = scan;
  if (ts.isCallExpression(node)) countCall(node, scan);
  else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "RegExp") countNew(node, scan);
  else if (ts.isArrayLiteralExpression(node)) countArray(node, scan);
  else if (ts.isRegularExpressionLiteral(node) && NAMES_CLOSES.test(node.text)) entry.parsesCloses = true;
  else if (ts.isIdentifier(node)) countIdentifier(node, scan);
}

function countCall(node: ts.CallExpression, scan: FileScan): void {
  const { entry, source } = scan;
  if (spawnsGh(node)) entry.spawns += 1;
  const callee = node.expression;
  if (ts.isIdentifier(callee) && callee.text === "RegExp") {
    const [pattern] = node.arguments;
    if (pattern !== undefined && NAMES_CLOSES.test(pattern.getText(source))) entry.parsesCloses = true;
  }
}

function countNew(node: ts.NewExpression, scan: FileScan): void {
  const { entry, source } = scan;
  const [pattern] = node.arguments ?? [];
  if (pattern !== undefined && NAMES_CLOSES.test(pattern.getText(source))) entry.parsesCloses = true;
}

function countArray(node: ts.ArrayLiteralExpression, scan: FileScan): void {
  const { entry, labelNames } = scan;
  const shape = shapeOf(node);
  if (shape !== null) entry.calls[shape] = (entry.calls[shape] ?? 0) + 1;
  for (const name of flaggedLabels(node)) labelNames.add(name);
}

function countIdentifier(node: ts.Identifier, scan: FileScan): void {
  const { entry, labelNames } = scan;
  if (LABEL_CONSTANT.test(node.text)) labelNames.add(`$${node.text}`);
  if (node.text === CLOSES_FIELD) entry.parsesCloses = true;
}

type FileScan = { source: ts.SourceFile; entry: FileEntry; labelNames: Set<string> };

/**
 * The first argument is the literal command `gh`: a spawn, however the callee is spelled (`execFileSync`, `spawnSync`, `run`, `guardedRunner`).
 *
 * @param call the call expression to judge
 */
function spawnsGh(call: ts.CallExpression): boolean {
  const [first] = call.arguments;
  return first !== undefined && isString(first) && first.text === GH_COMMAND;
}

/**
 * The label names this array names through a label flag, as literals; the `=` spelling in one element or the value in the next.
 *
 * @param array the array literal to read
 */
function flaggedLabels(array: ts.ArrayLiteralExpression): string[] {
  const out: string[] = [];
  const elements = array.elements;
  elements.forEach((element, index) => {
    const label = flaggedLabelOf(element, elements[index + 1]);
    if (label !== null) out.push(label);
  });
  return out;
}

function flaggedLabelOf(element: ts.Expression, next: ts.Expression | undefined): string | null {
  if (!isString(element)) return null;
  const flag = LABEL_FLAG.exec(element.text);
  if (flag === null) return null;
  if (flag[1] !== undefined) return flag[1] !== "" ? flag[1] : null;
  const isPositional = next !== undefined && isString(next) && next.text !== "" && !next.text.startsWith("-");
  return isPositional ? next.text : null;
}

/**
 * `gh <command> <subcommand>` for an array literal that is one, else null.
 *
 * @param array the array literal to read
 */
function shapeOf(array: ts.ArrayLiteralExpression): string | null {
  const [first, second] = array.elements;
  if (first === undefined || !isString(first)) return null;
  if (first.text === "api") {
    const early = array.elements.slice(1, 4);
    return early.some((element) => isString(element) && element.text === "graphql") ? "api graphql" : "api rest";
  }
  const known = SUBCOMMANDS[first.text];
  const isUnlistedCall = known === undefined || second === undefined || !isString(second) || !known.includes(second.text);
  if (isUnlistedCall) return null;
  return `${first.text} ${second.text}`;
}

function parse(root: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
}

/**
 * The causes `src/failures/cause-declaration.ts` declares, by name and group, read off its `declareCause("name", GROUPS.X, ...)` calls rather than by importing
 * it: that module reads `.agent-org/project.json` and loads a plugin when it is evaluated, which a scan must not do. A declaration carries no event
 * field, so the lookup is the files that name the cause.
 *
 * @param root the tree whose `src/failures/cause-declaration.ts` is read
 */
function declaredCauses(root: string): { cause: string; group: string }[] {
  const source = causeDeclarationSource(root);
  if (source === null) return [];
  const found: { cause: string; group: string }[] = [];
  collectDeclaredCauses(source, found);
  return found;
}

function collectDeclaredCauses(node: ts.Node, found: { cause: string; group: string }[]): void {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "declareCause") {
    const declared = declaredCauseOf(node);
    if (declared !== null) found.push(declared);
  }
  ts.forEachChild(node, (child) => collectDeclaredCauses(child, found));
}

function causeDeclarationSource(root: string): ts.SourceFile | null {
  try {
    return parse(root, "src/failures/cause-declaration.ts");
  } catch {
    return null;
  }
}

function declaredCauseOf(call: ts.CallExpression): { cause: string; group: string } | null {
  const [name, group] = call.arguments;
  const isNamedAccess = name !== undefined && isString(name) && group !== undefined && ts.isPropertyAccessExpression(group);
  return isNamedAccess ? { cause: name.text, group: group.name.text } : null;
}

/**
 * Every string literal in a file, as a set, for "does this file name that cause".
 *
 * @param root the tree the file is in
 * @param file the file's path from `root`
 */
function literalsOf(root: string, file: string): Set<string> {
  const out = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (isString(node)) out.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(parse(root, file));
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
