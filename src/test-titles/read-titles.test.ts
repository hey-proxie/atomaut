/** HEY-356: what the check reads as a test title, in the ways this repository writes one. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../lib/test-each.ts";
import { parseSource, readTitles } from "./read-titles.ts";
import { stillWritten } from "./still-written.ts";

const read = (source: string, path = "a.test.ts"): string[] => readTitles(parseSource(path, source)).map((title) => `${title.plain ? "" : "~"}${title.text}`);

const CASES = [
  { name: "tests in nested describes, whose own titles are not counted", source: `describe("outer", () => { describe("inner", () => { it("one", () => {}); }); test("two", () => {}); });`, titles: ["one", "two"] },
  { name: "it.each and test.each, with and without a type argument", source: `it.each([1])("each %s", () => {}); test.each<number>([2])("typed %s", () => {});`, titles: ["each %s", "typed %s"] },
  { name: "skip, only and todo", source: `test.skip("s", () => {}); it.only("o", () => {}); test.todo("t");`, titles: ["s", "o", "t"] },
  { name: "testEach and testInProject", source: `testEach("a table", CASES, () => {}); testInProject("in a project", {}, () => {});`, titles: ["a table", "in a project"] },
  { name: "the title of testEachWith, written out or shorthand", source: `testEachWith({ title: "with", cases, body }); testEachWith({ title, cases, body });`, titles: ["with", "~title"] },
  { name: "literals and templates joined with +", source: "test(\"a \" + `joined ` + ('title'), () => {});", titles: ["a joined title"] },
  { name: "a template with a substitution and a variable, by their source", source: "test(`row ${n}`, f); test(name,\n  f); test(\"x \" +\n  y, f);", titles: ["~`row ${n}`", "~name", "~\"x \" + y"] },
  { name: "nothing inside a string, a template or a comment", source: "const fixture = 'test(\"in a string\")'; const other = `it(\"in a template\")`; /* test(\"in a comment\") */", titles: [] },
  { name: "nothing for a property of something else, a hook or a call with no argument", source: `/x/.test(y); shape.it("a"); test.after(() => {}); test(); each("b"); it.each(cases);`, titles: [] },
  { name: "the calls of the file's own wrapper, which hands its first parameter on as the title", source: `const hosted = (name, body) => test(name, { skip }, body); function inBoth(name, body) { for (const form of FORMS) test(\`\${form}: \${name}\`, body); } hosted("one", f); inBoth("two", f);`, titles: ["~name", "~`${form}: ${name}`", "one", "two"] },
  { name: "nothing for a function whose test is not titled by its first parameter", source: `const setUp = (dir) => { test("fixed", () => read(dir)); }; setUp("not a title");`, titles: ["fixed"] },
  { name: "the other modifiers, alone, chained and as a table", source: `test.skipIf(x)("a", f); it.runIf(x)("b", f); test.concurrent("c", f); it.fails("d", f); test.skip.each([1])("e", f); it.each\`t\`("g", f);`, titles: ["a", "b", "c", "d", "e", "g"] },
  { name: "the default import of node:test", source: `import nodeTest from "node:test"; nodeTest("by default", f);`, titles: ["by default"] },
  { name: "an import alias of test or it", source: `import { test as nodeTest, it as spec } from "node:test"; nodeTest("aliased", f); spec.skip("aliased too", f);`, titles: ["aliased", "aliased too"] },
] as const;

const STANDING = [
  { name: "a constant that is test or it", source: `const t = test; const spec = it; t("a", f); spec.skip("b", f);`, titles: ["a", "b"] },
  { name: "a constant of a member or a factory call", source: `const s = test.skip; const browserTest = test.skipIf(Boolean(SKIP)); const run = it.runIf(x); const own = test.extend({ a }); const table = test.for(rows); const each = it.each(rows); s("a", f); browserTest("b", OPTIONS, f); run("c", f); own("d", f); table("e", f); each("f", f);`, titles: ["a", "b", "c", "d", "e", "f"] },
  { name: "a constant of a tagged table", source: "const t = test.each`table`; t(\"a\", f);", titles: ["a"] },
  { name: "a chain of constants, declared in reverse order", source: `const second = first.only; const first = test.skipIf(x); second("a", f);`, titles: ["a"] },
  { name: "a choice between two that stand for a test", source: `const t = SKIP ? test.skip : test; t("a", f);`, titles: ["a"] },
  { name: "a constant in brackets, with as or satisfies", source: `const a = (test); const b = test as Runner; const c = test.skip satisfies Runner; a("a", f); b("b", f); c("c", f);`, titles: ["a", "b", "c"] },
  { name: "a modifier taken out of one", source: `const { skip, only: focus } = test; skip("a", f); focus("b", f); skip.each(rows)("c", f);`, titles: ["a", "b", "c"] },
  { name: "a constant of a constant taken out", source: `const t = test; const { skip } = t; skip("a", f);`, titles: ["a"] },
  { name: "factories applied one after another, and sequential", source: `test.skipIf(x).each(rows)("a", f); it.for(rows)("b", f); test.extend({ a })("c", f); test.sequential("d", f);`, titles: ["a", "b", "c", "d"] },
  { name: "the calls of a wrapper that calls a constant", source: `const browserTest = test.skipIf(x); function hosted(name, body) { browserTest(name, body); } hosted("a", f);`, titles: ["~name", "a"] },
  { name: "nothing through let or var", source: `let a = test; var b = it; a("a", f); b("b", f);`, titles: [] },
  { name: "nothing through what a registering call returns", source: `const a = test("first", f); const b = test.skip("second", f); const c = test.skipIf(x)("third", f); a("a", f); b("b", f); c("c", f);`, titles: ["first", "second", "third"] },
  { name: "nothing through a bare factory or a member that is none", source: `const e = test.each; const s = test.skipIf; const h = test.after; e("a", f); s("b", f); h("c", f);`, titles: [] },
  { name: "nothing through a choice with one side that is no test", source: `const a = x ? test : noop; const b = x ? noop : test; a("a", f); b("b", f);`, titles: [] },
  { name: "nothing through constants that name each other", source: `const a = b; const b = a; a("a", f);`, titles: [] },
  { name: "nothing taken out that is no modifier, or out of no test", source: `const { each, after } = test; const { skip } = shape; const [only] = test; each("a", f); after("b", f); skip("c", f); only("d", f);`, titles: [] },
  { name: "nothing for a modifier or a factory of something else", source: `shape.skip("a", f); list.each(rows)("b", f); shape.extend({})("c", f);`, titles: [] },
  { name: "the title property of testEachWith alone", source: `const t = test; t({ title: "a" }, f);`, titles: ['~{ title: "a" }'] },
] as const;

testEach("HEY-689: the reader follows", STANDING, ({ source, titles }) => assert.deepEqual(read(source), titles));

test("HEY-689: a title is still written when its file holds its exact text, or a string with that value", () => {
  const source = [
    `// test("commented out", f);`,
    String.raw`other("say \"hi\"", f);`,
    `other("joined " + "up", f);`,
    `other("also works", f); other("worksheet", f); other(\`row \${n}\`,\n  f); (works);`,
  ].join("\n");
  const plain = ["commented out", "say \"hi\"", "joined up", "works", "work", "sheet", "gone for good", ""];
  const titles = [...plain.map((text) => ({ path: "a.test.ts", text, plain: true })), { path: "a.test.ts", text: "`row ${n}`, f", plain: false }, { path: "b.test.ts", text: "commented out", plain: true }];
  assert.deepEqual([...stillWritten(titles, new Map([["a.test.ts", source]]))].map(({ text }) => text), ["commented out", "say \"hi\"", "joined up", "works", "`row ${n}`, f"]);
});

testEach("HEY-356: the reader takes", CASES, ({ source, titles }) => assert.deepEqual(read(source), titles));

test("HEY-356: a .tsx file is read as TSX", () => {
  assert.deepEqual(read(`test("renders", () => { render(<Board title={"x"} />); }); test("after the markup", f);`, "board.test.tsx"), ["renders", "after the markup"]);
});