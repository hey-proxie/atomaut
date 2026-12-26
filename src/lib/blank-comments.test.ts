/** HEY-81: a comment marker inside a string, template or regex literal is not a comment, so the code after it is not blanked. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { blankComments } from "./blank-comments.ts";
import type { BlankNextState, Case, JsxSetting, TextBlanker } from "./blank-comments.types.ts";

const CASES: readonly Case[] = [
  ["a /* in a string, then code and a real block comment", "const glob = \"agent/*\";\nrun(glob);\n/* real */\n", ["/* real */"]],
  ["a URL in a string, then code on the same line", "fetch(\"https://x.test\"); run(); // real", ["// real"]],
  ["// in a string, then a real comment", "\"//in a string\" // real", ["// real"]],
  ["a block comment holding // and closing on its line", "/* see http://x.test */ run();", ["/* see http://x.test */"]],
  ["a line comment holding /*", "// --branches=agent/*\nrun();\n/* real */", ["// --branches=agent/*", "/* real */"]],
  ["an apostrophe and a backtick inside comments", "// it's `\nrun('//'); /* it's ` */ // real", ["// it's `", "/* it's ` */", "// real"]],
  // eslint-disable-next-line unicorn/prefer-string-raw -- the cases are JavaScript text full of escapes, and String.raw would read each backslash as two characters
  ["an escaped quote in a string", "a(\"\\\" /*\"); // real", ["// real"]],
  ["a string continued over a line break", "a('x\\\n/*'); // real", ["// real"]],
  ["a regex holding a backtick", "const r = /`/; // real", ["// real"]],
  ["a regex holding a quote", "const r = /'/g; // real", ["// real"]],
  // eslint-disable-next-line unicorn/prefer-string-raw -- the cases are JavaScript text full of escapes, and String.raw would read each backslash as two characters
  ["a regex holding //", "const r = /a\\//; // real", ["// real"]],
  // eslint-disable-next-line unicorn/prefer-string-raw -- the cases are JavaScript text full of escapes, and String.raw would read each backslash as two characters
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
  ["a generic arrow and a type assertion in a .ts reading, which are no elements", "const f = <T>(x) => x; // one\nconst a = <any>x; // two\nconst c = `</any>`; // real", ["// one", "// two", "// real"]],
];

/** Sources of a `.tsx` file (HEY-99): each is read with `jsx`, and held to TypeScript's comment ranges as well as to its own list. */
const JSX_CASES: readonly Case[] = [
  ["a backtick in JSX text, which opens no template that hides code", "const p = <p>press ` to open</p>;\n// a ` then /*\nrun();\n/** doc */", ["// a ` then /*", "/** doc */"]],
  ["an apostrophe in JSX text", "const p = <p>it's</p>; // real", ["// real"]],
  ["a URL in JSX text", "const p = <p>see http://x.test</p>; // real", ["// real"]],
  ["a /* in JSX text", "const p = <p>agent/*</p>;\nrun();\n/* real */", ["/* real */"]],
  ["a comment in a child's braces", "const p = <p>\n  {/* note */}\n  {a // line\n  }\n</p>;", ["/* note */", "// line"]],
  ["a comment in an attribute's braces", "const p = <a href={/* why */ url}>x</a>; // real", ["/* why */", "// real"]],
  ["comments between a tag's attributes", "const p = <a // one\n  b=\"1\" /* two */>it's</a /* three */>; // real", ["// one", "/* two */", "/* three */", "// real"]],
  ["a self-closing tag after a comment that ends in /", "const p = <a /* b */>it's</a>; // real", ["/* b */", "// real"]],
  ["an attribute string over two lines that holds //", "const p = <a title=\"one\n// two\">x</a>; // real", ["// real"]],
  // eslint-disable-next-line unicorn/prefer-string-raw -- the cases are JavaScript text full of escapes, and String.raw would read each backslash as two characters
  ["an attribute string that ends in a backslash", "const p = <a title=\"\\\">it's</a>; // real", ["// real"]],
  ["an element as an attribute's value", "const p = <a icon=<b>it's</b>>x</a>; // real", ["// real"]],
  ["type arguments on a tag", "const p = <Select<() => Map<string, \">\">> a=\"1\">it's</Select>; // real", ["// real"]],
  ["nested elements and a fragment", "const p = <><ul><li>it's</li><br /></ul><a.b>`</a.b></>; // real", ["// real"]],
  ["an element inside a child's braces", "const p = <ul>{x.map((y) => <li key={y}>it's {y} `</li>)}</ul>; // real", ["// real"]],
  ["division after a self-closing element", "const n = <a /> / 2; // real", ["// real"]],
  ["a generic arrow with a comma", "const f = <T,>(x: T) => x; // one\nconst c = <p>`</p>; // two", ["// one", "// two"]],
  ["a generic arrow with a constraint", "const f = <T extends U>(x: T) => x; // one\nconst c = `</T>`; // two", ["// one", "// two"]],
  ["a generic arrow with a const type parameter", "const f = <const T,>(x: T) => x; // one\nconst c = `</const>`; // two", ["// one", "// two"]],
  ["an element with an attribute named extends", "const p = <a extends>it's</a>; // real", ["// real"]],
  ["a less-than and a generic call", "run(a < b); // one\nf<T>(x); // two\nconst s: Array<string> = []; // three", ["// one", "// two", "// three"]],
  ["a generic function type, which is no element", "type F = <T>(x: T) => T; // one\nconst c = `</T>`; /* two */", ["// one", "/* two */"]],
  ["a generic call signature, which is no element", "type F = { <T>(x: T): void }; // one\nconst c = `</T>`; /* two */", ["// one", "/* two */"]],
  ["a generic function type holding braces and a comment", "type F = <T>(x: { a: T /* in */ }) => T; // one\nconst c = `</T>`; // two", ["/* in */", "// one", "// two"]],
  ["generic function types nested in one another's braces", `type F = ${"<T>(x: { a: ".repeat(30)}T${" }) => T".repeat(30)}; // real`, ["// real"]],
  ["a < whose element never closes", "type F = <T>(x: T);\nrun(); // real", ["// real"]],
  ["a generic call signature before a closing tag named in a comment", "interface P {\n  <T>(x: T): void;\n  /** Renders inside </li>. */\n  a: string;\n}", ["/** Renders inside </li>. */"]],
  ["a generic call signature before a closing tag named in a string", "type P = { <T>(x: T, y: '</a>'): void }; // one", ["// one"]],
  ["a < after a variable named of, before a closing tag named in a template", "const x = of <b; // one\nconst y = c > `</d>`; // two", ["// one", "// two"]],
];

const lineBreakOffsets = (text: string): number[] => text.matchAll(/[\r\n]/g).map((match) => match.index).toArray();

for (const [name, source, comments] of CASES) {
  test(`blankComments: ${name}`, () => assertBlanks(source, comments));
}

for (const [name, source, comments] of JSX_CASES) {
  test(`blankComments with jsx: ${name}`, () => {
    assertBlanks(source, comments, { jsx: true });
    assert.equal(blankedByTypescript("case.tsx", source), withSpaces(source, comments), "TypeScript reads other comments in this source");
  });
}

test("blankComments keeps a .ts reading and a .tsx reading of one text apart", () => {
  const source = "const p = <p>// text</p>;";
  assert.equal(blankComments(source, { jsx: true }), source);
  assert.equal(blankComments(source), withSpaces(source, ["// text</p>;"]));
  assert.equal(blankComments(source, { jsx: true }), source);
});

/** `blankComments`, given `options`, turns exactly `comments` of `source` to spaces, and moves no offset or line. */
function assertBlanks(source: string, comments: readonly string[], options?: JsxSetting): void {
  const blanked = blankComments(source, options);
  assert.equal(blanked, withSpaces(source, comments));
  assert.equal(blanked.length, source.length);
  assert.deepEqual(lineBreakOffsets(blanked), lineBreakOffsets(source));
}

/** `source` with each of `comments` turned to spaces, line breaks kept. */
function withSpaces(source: string, comments: readonly string[]): string {
  let state: BlankNextState = { out: source, from: 0 };
  for (const comment of comments) state = blankNext(state, comment);
  return state.out;
}

/** `out` with the first `comment` at or after `from` turned to spaces, and the index after it. */
function blankNext({ out, from }: BlankNextState, comment: string): BlankNextState {
  const at = out.indexOf(comment, from);
  assert.notEqual(at, -1, `the case names a comment its source does not hold: ${comment}`);
  const end = at + comment.length;
  return { out: out.slice(0, at) + comment.replaceAll(/[^\r\n]/g, " ") + out.slice(end), from: end };
}

test("blankComments reads a template literal of 20 million characters, which a followed file may hold (HEY-88)", () => {
  assert.equal(blankComments(`\`${"a".repeat(20_000_000)}\` // c`).slice(-6), "`     ");
});

/** The files the oracle, TypeScript's own comment ranges, is asked about. Named by literal relative paths, so `check:changed` selects this test when one of them changes. */
const REAL_FILES = [
  "../packaging/wake-reviewer/wake-reviewer-instance.test.ts",
  "../wake/fyi-queue.ts",
  "../trace/store.ts",
  "./walk-scope.ts",
  "../packaging/work-gate-orders/work-gate.test.ts",
  "./blank-comments.ts",
].map((path) => fileURLToPath(new URL(path, import.meta.url)));

const spaces = (text: string): string => text.replaceAll(/[^\n]+/g, (run) => " ".repeat(run.length));

/** The two blankers this one replaced, kept here to show the oracle tells a wrong blanker from a right one. */
const REPLACED_BLANKERS = {
  "the copy's stripComments": (text: string) => text.replaceAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, spaces),
  "the import graph's STRING_OR_COMMENT": (text: string) =>
    text.replaceAll(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (match, literal: string | undefined) => literal ?? spaces(match)),
};

test("blankComments agrees with TypeScript's comment ranges over real files", () => {
  for (const path of REAL_FILES) assertAgreesWithOracle(path);
});

test("blankComments with jsx agrees with TypeScript's comment ranges over a real .tsx file", () => {
  assertAgreesWithOracle(fileURLToPath(new URL("../../ui/src/lifecycle/Lifecycle.tsx", import.meta.url)), { jsx: true });
});

function assertAgreesWithOracle(path: string, options?: JsxSetting): void {
  const text = readFileSync(path, "utf8");
  assert.ok(commentRanges(path, text).length > 0, `the oracle finds no comment in ${path}, so agreeing with it would prove nothing`);
  assert.equal(blankComments(text, options), blankedByTypescript(path, text), path);
}

/** Every comment TypeScript finds in the `text` of the file at `path`: the ones before and after each token. */
function commentRanges(path: string, text: string): ts.CommentRange[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const ranges = new Map<number, ts.CommentRange>();
  const visit = (node: ts.Node): void => {
    for (const range of commentsAt(text, node.pos)) ranges.set(range.pos, range);
    if (!isJsDocument(node)) {
      for (const child of node.getChildren(source)) visit(child);
    }
  };
  visit(source);
  return ranges.values().toArray();
}

function commentsAt(text: string, pos: number): ts.CommentRange[] {
  return [...(ts.getTrailingCommentRanges(text, pos) ?? []), ...(ts.getLeadingCommentRanges(text, pos) ?? [])];
}

/** Whether `node` is a JSDoc node: it is comment already, so its insides are not asked about. */
function isJsDocument(node: ts.Node): boolean {
  return node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
}

function blankedByTypescript(path: string, text: string): string {
  const characters = text.split("");
  for (const { pos, end } of commentRanges(path, text)) characters.fill(" ", pos, end);
  return characters.map((character, at) => (/[\r\n]/.test(text[at]) ? text[at] : character)).join("");
}

for (const [name, blank] of Object.entries(REPLACED_BLANKERS)) {
  test(`the oracle tells ${name} from a right blanker`, () => assert.ok(REAL_FILES.some((path) => isDisagreeingWithOracle(path, blank))));
}

function isDisagreeingWithOracle(path: string, blank: TextBlanker): boolean {
  const text = readFileSync(path, "utf8");
  return blank(text) !== blankedByTypescript(path, text);
}

test("HEY-81: the code after a /* in a string of wake-reviewer-instance.test.ts is read", () => {
  const text = readFileSync(REAL_FILES[0], "utf8");
  const reference = "new URL(\"../../agents/herdr-agents.ts\", import.meta.url)";
  assert.ok(text.includes(reference), "the file no longer holds the case this test is about");
  assert.ok(!REPLACED_BLANKERS["the copy's stripComments"](text).includes(reference), "the case no longer defeats the replaced blanker");
  assert.ok(blankComments(text).includes(reference));
});
