/** What one file holds of GitHub calls: its spawns of `gh`, its call shapes, its labels and whether it parses `Closes`. */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

import ts from "typescript";

import { byText } from "../../lib/text/by-text.ts";
import { shellCommandWords } from "../../lib/text/shell-command-words.ts";
import type { FileEntry, FileScan } from "./gh-call-inventory.types.ts";
import { isString, parse } from "./parsed-source.ts";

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

/** A regular expression literal, or the source of a `RegExp`, that names `Closes`; and `project-vocabulary.ts`'s name for the field the declaration reads. */
const NAMES_CLOSES = /\bcloses?\b|clos\(es\)/i;

const CLOSES_FIELD = "CLOSES_FIELD";

/**
 * A shell script's entry: how many times it runs `gh` as a command word, by basename (`/usr/bin/gh` counts, `gh-real` does not).
 * A script has `spawns` and no shapes, since it writes its arguments after the command word.
 *
 * @param root the tree the file is in
 * @param file the script's path from `root`
 */
export function shellEntry(root: string, file: string): FileEntry {
  const spawns = shellCommandWords(readFileSync(join(root, file), "utf8")).filter((word) => basename(word.replaceAll(/^['"]|['"]$/g, "")) === GH_COMMAND).length;
  return { spawns, calls: {}, labels: [], parsesCloses: false };
}

/**
 * The TypeScript AST is read, so a `gh` named in a comment or a string is not a spawn.
 *
 * @param root the tree the file is in
 * @param file the file's path from `root`
 */
export function readFile(root: string, file: string): FileEntry {
  const scan: FileScan = { source: parse(root, file), entry: { spawns: 0, calls: {}, labels: [], parsesCloses: false }, labelNames: new Set<string>() };
  visitNodes(scan.source, scan);
  scan.entry.labels = [...scan.labelNames].toSorted(byText);
  scan.entry.calls = Object.fromEntries(Object.entries(scan.entry.calls).toSorted(([a], [b]) => a.localeCompare(b)));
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
  if (!ts.isIdentifier(callee) || callee.text !== "RegExp") return;
  const [pattern] = node.arguments;
  if (pattern !== undefined && NAMES_CLOSES.test(pattern.getText(source))) entry.parsesCloses = true;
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
  for (const [index, element] of elements.entries()) {
    const label = flaggedLabelOf(element, elements[index + 1]);
    if (label !== null) out.push(label);
  }
  return out;
}

function flaggedLabelOf(element: ts.Expression, next: ts.Expression | undefined): string | null {
  if (!isString(element)) return null;
  const flag = LABEL_FLAG.exec(element.text);
  if (flag === null) return null;
  if (flag[1] !== undefined) return flag[1] === "" ? null : flag[1];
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
