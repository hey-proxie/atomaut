// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure reading of source text written here
/** HEY-356: what the check reads as a test title, in the ways this repository writes one. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../lib/test-each.ts";
import { parseSource, readTitles } from "./read-titles.ts";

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

testEach("HEY-356: the reader takes", CASES, ({ source, titles }) => assert.deepEqual(read(source), titles));

test("HEY-356: a .tsx file is read as TSX", () => {
  assert.deepEqual(read(`test("renders", () => { render(<Board title={"x"} />); }); test("after the markup", f);`, "board.test.tsx"), ["renders", "after the markup"]);
});
