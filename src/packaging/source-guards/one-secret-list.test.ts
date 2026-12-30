/**
 * THE TOOL HAS ONE LIST OF SECRET PATTERNS (HEY-590): `host/monitoring/vector/secret-patterns.json`, which `src/monitoring/secret-text.ts` turns into the forms `src/` needs. A second list is one that misses what
 * the first learns. This walks the tool's non-test source and refuses a regular expression, written as a literal or given to `RegExp`, that holds a credential's shape.
 *
 * WHAT THIS CANNOT SEE: an expression assembled at run time from parts that are each harmless. A plain string, such as a made-up key in a fixture, is no list.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import ts from "typescript";

import { toolSources } from "../tool-copy/tool-source.ts";

/** The files that keep such an expression, and why. */
const ALLOWED: Record<string, string> = {
  "src/lib/guards/tree-wide-guard-org-side.ts": "picks environment variables by their NAME, to keep the host's from a pull request's tests: it reads no text",
  "src/messaging/inbound/classify.ts": "the grammar of a person's own sentence (`my password is X`), which reads no log line and names no credential's shape",
  "src/run-eval/sandbox.ts": "picks environment variables by their NAME, to keep the host's from a worker under test: it reads no text",
  "src/ticket-mode/auto-answers/never.ts": "the subjects of a question that only a person answers: words, not secrets",
  "src/ticket-mode/board-filing/descent/exempt.ts": "the words of a finding that speaks of security: words, not secrets",
  "src/ticket-mode/settings-view/settings-key-route.ts": "picks settings by the NAME of their key: it reads no value",
};

const SHAPES: readonly RegExp[] = [/gh\[?p/, /github_pat_/, /glpat-/, /xox/, /AKIA/, /eyJ/, /PRIVATE KEY/];

const isList = (expression: string): boolean => SHAPES.some((shape) => shape.test(expression)) || (expression.includes("|") && /pass(?:\(\?:)?w(?:or)?d/i.test(expression));

/** `file:line` for each expression of `text`, the file `path`, that holds a credential's shape. */
function listsIn(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const expression = expressionOf(node, source);
    if (expression !== null && isList(expression)) found.push(`${path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The text of the expression `node` writes: a literal in `source`, or what is given to `RegExp` there. */
function expressionOf(node: ts.Node, source: ts.SourceFile): string | null {
  if (ts.isRegularExpressionLiteral(node)) return node.text;
  const isBuilt = (ts.isNewExpression(node) || ts.isCallExpression(node)) && node.expression.getText(source) === "RegExp";
  return isBuilt ? (node.arguments?.[0]?.getText(source) ?? null) : null;
}

const sources = toolSources();
const found = sources.flatMap(({ path, text }) => listsIn(path, text));
const fileOf = (hit: string): string => hit.slice(0, hit.lastIndexOf(":"));

test("no source of the tool keeps a second list of secret patterns", () => {
  assert.deepEqual(found.filter((hit) => !Object.hasOwn(ALLOWED, fileOf(hit))), []);
});

test("each allowed file still holds such an expression, and the walk is not empty", () => {
  assert.ok(sources.length > 100, "too few files scanned: an empty walk passes everything");
  assert.deepEqual([...new Set(found.map(fileOf))].toSorted((one, two) => one.localeCompare(two)), Object.keys(ALLOWED));
});

test("positive control: a made-up source with a list of its own is refused, as a literal and as one built, and a plain string is not", () => {
  const listed = [String.raw`const A = /\bgh[pousr]_[A-Za-z0-9]{20,}/;`, 'const B = new RegExp(String.raw`\\bAKIA[0-9A-Z]{16}`);', String.raw`const C = /(token|passwd)=\S+/i;`, 'const D = RegExp("-----BEGIN PRIVATE KEY");'];
  assert.deepEqual(listsIn("src/made-up.ts", listed.join("\n")), ["src/made-up.ts:1", "src/made-up.ts:2", "src/made-up.ts:3", "src/made-up.ts:4"]);
  assert.deepEqual(listsIn("src/made-up.ts", 'const key = "-----BEGIN PRIVATE KEY-----"; const word = /password/;'), []);
});
