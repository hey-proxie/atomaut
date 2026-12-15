/** HEY-81: a comment marker inside a string, template or regex literal is not a comment, so the code after it is not blanked. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { blankComments } from "./blank-comments.ts";

/** A source and the comments in it, in order: the expected output is the source with those, and nothing else, turned to spaces. */
type Case = readonly [name: string, source: string, comments: readonly string[]];

const CASES: readonly Case[] = [
  ["a /* in a string, then code and a real block comment", "const glob = \"agent/*\";\nrun(glob);\n/* real */\n", ["/* real */"]],
  ["a URL in a string, then code on the same line", "fetch(\"https://x.test\"); run(); // real", ["// real"]],
  ["// in a string, then a real comment", "\"//in a string\" // real", ["// real"]],
  ["a block comment holding // and closing on its line", "/* see http://x.test */ run();", ["/* see http://x.test */"]],
  ["a line comment holding /*", "// --branches=agent/*\nrun();\n/* real */", ["// --branches=agent/*", "/* real */"]],
  ["an apostrophe and a backtick inside comments", "// it's `\nrun('//'); /* it's ` */ // real", ["// it's `", "/* it's ` */", "// real"]],
  ["an escaped quote in a string", "a(\"\\\" /*\"); // real", ["// real"]],
  ["a string continued over a line break", "a('x\\\n/*'); // real", ["// real"]],
  ["a regex holding a backtick", "const r = /`/; // real", ["// real"]],
  ["a regex holding a quote", "const r = /'/g; // real", ["// real"]],
  ["a regex holding //", "const r = /a\\//; // real", ["// real"]],
  ["a regex holding /*", "const r = /\\/*/; /* real */", ["/* real */"]],
  ["a regex with a slash and a bracket in a class", "const r = /[\\]/`]/; // real", ["// real"]],
  ["a regex after return", "return /'/.test(s); // real", ["// real"]],
  ["a regex after typeof", "typeof /`/; // real", ["// real"]],
  ["a regex after a spread", "[.../'/.source]; // real", ["// real"]],
  ["a regex that begins the text", "/'/.test(s); // real", ["// real"]],
  ["division after a name", "a / b // c", ["// c"]],
  ["division after ++ and --", "x++ / 2; y-- / 2; // real", ["// real"]],
  ["division after ) and ]", "(a) / 2; b[0] / 2; // real", ["// real"]],
  ["division after a property named like a keyword", "o.in / 2; // real", ["// real"]],
  ["division after a non-null assertion", "n! / 2; // real", ["// real"]],
  ["division after a non-ASCII name", "é / 2; // real", ["// real"]],
  ["a negated regex", "if (!/'/.test(s) && !/`/.test(s)) {} // real", ["// real"]],
  ["a JSX closing tag", "const a = <b>x</b>; // real", ["// real"]],
  ["a template holding a string with /*", "`${ \"/*\" }`; // real", ["// real"]],
  ["a nested template", "`a ${ `b ${ c } /*` } //`; // real", ["// real"]],
  ["comments and a regex inside an interpolation", "`${ f({ a: /}`/ }) /* in */ // line\n}`; // real", ["/* in */", "// line", "// real"]],
  ["CRLF line ends", "// one\r\n/* two\r\nthree */\r\nrun();", ["// one", "/* two\r\nthree */"]],
  ["a shebang", "#!/usr/bin/env node // kept\nrun(); // real", ["// real"]],
  ["an unterminated string", "const s = \"abc\n// real", ["// real"]],
  ["an unterminated regex", "const r = /abc\n// real", ["// real"]],
  ["an unterminated template", "const t = `abc\n// not a comment", []],
  ["a /* with no closer, which is no comment", "run(); /* rest\nrun(); // real", ["// real"]],
  ["a /* in a regex read as a division", "if (x) /a\\/*/.test(s);\nrun(); // real", ["// real"]],
  ["a regex after default", "export default /'/; // real", ["// real"]],
  ["a regex after extends", "class A extends /'/.constructor {} // real", ["// real"]],
  ["a regex on its own line after a block's }", "function f() {}\n/`/.test(x);\n// real", ["// real"]],
  ["a regex on its own line after a block's }, which opens no template that hides code", "{}\n/`/.test(x);\n// a ` then /*\nrun();\n/** doc */", ["// a ` then /*", "/** doc */"]],
  ["a regex after an if head", "if (a) /'/.test(s); // real", ["// real"]],
  ["a regex after a while head holding a call", "while (f(a)) /`/.test(s); // real", ["// real"]],
  ["division after a ) inside an if head", "if ((a) / 2) run(); // real", ["// real"]],
  ["division after a method named like a control keyword", "o.if(a) / 2; // real", ["// real"]],
  ["division after a } on the same line", "`${a}` + { b } / 2; // real", ["// real"]],
  ["a JSX tag that closes itself on its own line after a }", "const a = <b {...c}\n/>; // real", ["// real"]],
  ["an empty input", "", []],
];

const lineBreakOffsets = (text: string): number[] => [...text.matchAll(/[\r\n]/g)].map((match) => match.index);

for (const [name, source, comments] of CASES) {
  test(`blankComments: ${name}`, () => assertBlanks(source, comments));
}

/** `blankComments` turns exactly `comments` of `source` to spaces, and moves no offset or line. */
function assertBlanks(source: string, comments: readonly string[]): void {
  const blanked = blankComments(source);
  assert.equal(blanked, withSpaces(source, comments));
  assert.equal(blanked.length, source.length);
  assert.deepEqual(lineBreakOffsets(blanked), lineBreakOffsets(source));
}

/** `source` with each of `comments` turned to spaces, line breaks kept. */
function withSpaces(source: string, comments: readonly string[]): string {
  return comments.reduce(blankNext, { out: source, from: 0 }).out;
}

/** `out` with the first `comment` at or after `from` turned to spaces, and the index after it. */
function blankNext({ out, from }: { out: string; from: number }, comment: string): { out: string; from: number } {
  const at = out.indexOf(comment, from);
  assert.notEqual(at, -1, `the case names a comment its source does not hold: ${comment}`);
  const end = at + comment.length;
  return { out: out.slice(0, at) + comment.replace(/[^\r\n]/g, " ") + out.slice(end), from: end };
}

test("blankComments reads a template literal of 20 million characters, which a followed file may hold (HEY-88)", () => {
  assert.equal(blankComments(`\`${"a".repeat(20_000_000)}\` // c`).slice(-6), "`     ");
});

/** The files the oracle, TypeScript's own comment ranges, is asked about. Named by literal relative paths, so `check:changed` selects this test when one of them changes. */
const REAL_FILES = [
  "../wake-reviewer-instance.test.ts",
  "../wake/fyi-queue.ts",
  "../trace/store.ts",
  "./walk-scope.ts",
  "../packaging/work-gate.test.ts",
  "./blank-comments.ts",
].map((path) => fileURLToPath(new URL(path, import.meta.url)));

const spaces = (text: string): string => text.replace(/[^\n]+/g, (run) => " ".repeat(run.length));

/** The two blankers this one replaced, kept here to show the oracle tells a wrong blanker from a right one. */
const REPLACED_BLANKERS = {
  "the copy's stripComments": (text: string) => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, spaces),
  "the import graph's STRING_OR_COMMENT": (text: string) =>
    text.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (match, literal: string | undefined) => literal ?? spaces(match)),
};

test("blankComments agrees with TypeScript's comment ranges over real files", () => {
  for (const path of REAL_FILES) assertAgreesWithOracle(path);
});

function assertAgreesWithOracle(path: string): void {
  const text = readFileSync(path, "utf8");
  assert.ok(commentRanges(path, text).length > 0, `the oracle finds no comment in ${path}, so agreeing with it would prove nothing`);
  assert.equal(blankComments(text), blankedByTypescript(path, text), path);
}

/** Every comment TypeScript finds in the `text` of the file at `path`: the ones before and after each token. */
function commentRanges(path: string, text: string): ts.CommentRange[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const ranges = new Map<number, ts.CommentRange>();
  const visit = (node: ts.Node): void => {
    for (const range of commentsAt(text, node.pos)) ranges.set(range.pos, range);
    if (!isJsDoc(node)) node.getChildren(source).forEach(visit);
  };
  visit(source);
  return [...ranges.values()];
}

function commentsAt(text: string, pos: number): ts.CommentRange[] {
  return [...(ts.getTrailingCommentRanges(text, pos) ?? []), ...(ts.getLeadingCommentRanges(text, pos) ?? [])];
}

/** Whether `node` is a JSDoc node: it is comment already, so its insides are not asked about. */
function isJsDoc(node: ts.Node): boolean {
  return node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
}

function blankedByTypescript(path: string, text: string): string {
  const characters = text.split("");
  for (const { pos, end } of commentRanges(path, text)) characters.fill(" ", pos, end);
  return characters.map((character, at) => (/[\r\n]/.test(text[at]) ? text[at] : character)).join("");
}

for (const [name, blank] of Object.entries(REPLACED_BLANKERS)) {
  test(`the oracle tells ${name} from a right blanker`, () => assert.ok(REAL_FILES.some((path) => disagreesWithOracle(path, blank))));
}

function disagreesWithOracle(path: string, blank: (text: string) => string): boolean {
  const text = readFileSync(path, "utf8");
  return blank(text) !== blankedByTypescript(path, text);
}

test("HEY-81: the code after a /* in a string of wake-reviewer-instance.test.ts is read", () => {
  const text = readFileSync(REAL_FILES[0], "utf8");
  const reference = "new URL(\"./herdr-agents.ts\", import.meta.url)";
  assert.ok(text.includes(reference), "the file no longer holds the case this test is about");
  assert.ok(!REPLACED_BLANKERS["the copy's stripComments"](text).includes(reference), "the case no longer defeats the replaced blanker");
  assert.ok(blankComments(text).includes(reference));
});
