/** HEY-356: the check over revisions held in memory, and each row of the verdict table. The command over real git is in `test-titles-cli.e2e.test.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../lib/test-each.ts";
import { memoryTitles } from "../packaging/titles-git-memory/titles-git-memory.test.support.ts";
import type { TitlesRepository } from "../packaging/titles-git-memory/titles-git-memory.test.support.types.ts";
import type { CheckResult } from "./index.types.ts";
import { readSides, runCli } from "./test-titles-cli-program.ts";

const repository = memoryTitles;

function check(at: TitlesRepository, body = "", arguments_: string[] = ["--base", "main", "--head", "change"]): CheckResult {
  const said: string[] = [];
  const status = runCli({ argv: [...arguments_, "--checkout", at.dir], body, read: (run) => readSides(run, at.git), say: (line) => { said.push(line); } });
  return { status, out: said.join("\n").trimEnd() };
}

const THREE = { "src/a.test.ts": `test("one", f);\ntest("two", f);\ntest("three", f);\n` };
const ONE_LEFT = { "src/a.test.ts": `test("one", f);\n` };

const HOSTED = `(name, body) => test(name, { skip }, body);\n`;

test("HEY-356: moving a file's own wrapper into a fixture that the split files import is green", () => {
  const repositoryAt = repository(
    { "src/big.test.ts": `const hosted = ${HOSTED}hosted("one", f);\nhosted("two", f);\n` },
    {
      "src/big.test.ts": null,
      "src/fixtures/hosted.ts": `export const hosted = ${HOSTED}`,
      "src/a.test.ts": `import { hosted } from "./fixtures/hosted.ts";\nhosted("one", f);\n`,
      "src/b.test.ts": `import { hosted as onHost } from "./fixtures/hosted.ts";\nonHost("two", f);\n`,
    },
  );
  const { status, out } = check(repositoryAt);
  assert.equal(status, 0, out);
});

test("HEY-356: a test removed from a file that imports its wrapper is gone, though the wrapper's file did not change", () => {
  const imports = `import { hosted } from "./fixtures/hosted.ts";\n`;
  const repositoryAt = repository(
    { "src/fixtures/hosted.ts": `export const hosted = ${HOSTED}`, "src/a.test.ts": `${imports}hosted("one", f);\nhosted("two", f);\n` },
    { "src/a.test.ts": `${imports}hosted("one", f);\n` },
  );
  const { status, out } = check(repositoryAt);
  assert.equal(status, 1, out);
  assert.match(out, /^gone: src\/a\.test\.ts: two$/m);
});

test("HEY-356: one of two copies of a title removed is one gone, named from the file that lost it", () => {
  const repositoryAt = repository(
    { "src/a.test.ts": `test("twice", f);\n`, "src/b.test.ts": `test("twice", f);\ntest("b", f);\n` },
    { "src/a.test.ts": `test("twice", f);\ntest("new", f);\n`, "src/b.test.ts": `test("b", f);\n` },
  );
  const { status, out } = check(repositoryAt);
  assert.equal(status, 1);
  assert.match(out, /^gone: src\/b\.test\.ts: twice$/m);
  assert.match(out, /Tests-removed: 1 -- <why>$/);
});

test("HEY-356: a title that is not a plain string and disappears counts as gone", () => {
  const { status, out } = check(repository({ "src/a.test.ts": "test(`row ${n}`, f);\n" }, { "src/a.test.ts": "" }));
  assert.equal(status, 1);
  assert.match(out, /^gone: src\/a\.test\.ts: \(not a plain string\) `row \$\{n\}`$/m);
});

const DECLARATIONS = [
  { name: "the matching number", body: "Why.\r\n\r\nTests-removed: 2 -- the feature is gone\r\n", status: 0, says: /green: 2 test title\(s\) are gone, and the body says why: the feature is gone$/ },
  { name: "an em dash", body: "Tests-removed: 2 — dropped", status: 0, says: /green:/ },
  { name: "an en dash", body: "Tests-removed: 2 – dropped", status: 0, says: /green:/ },
  { name: "a wrong number", body: "Tests-removed: 1 -- dropped", status: 1, says: /red: the body says 1 test title\(s\) are removed, and the check counts 2/ },
  { name: "no reason", body: "Tests-removed: 2 --", status: 1, says: /does not give a number and a reason/ },
  { name: "the placeholder left as the reason", body: "Tests-removed: 2 -- <why>", status: 1, says: /does not give a number and a reason/ },
  { name: "two lines", body: "Tests-removed: 2 -- a\nTests-removed: 2 -- b", status: 1, says: /the body has 2 Tests-removed: lines/ },
  { name: "a line only inside a code fence", body: "```\nTests-removed: 2 -- quoted\n```", status: 1, says: /the body does not say why/ },
  { name: "a line only inside an HTML comment", body: "<!--\nTests-removed: 2 -- hidden\n-->", status: 1, says: /the body does not say why/ },
  { name: "a line after a comment opener quoted in backticks", body: "Comments start `<!--`.\nTests-removed: 2 -- dropped", status: 0, says: /green:/ },
  { name: "a line after a line that opens with inline backticks", body: "```x``` is the flag\nTests-removed: 2 -- dropped", status: 0, says: /green:/ },
  { name: "a line after an empty comment", body: "<!-->\nTests-removed: 2 -- dropped", status: 0, says: /green:/ },
  { name: "a line that does not start the line", body: "- Tests-removed: 2 -- dropped", status: 1, says: /the body does not say why/ },
] as const;

testEach("HEY-356: with two titles gone, the body has", DECLARATIONS, ({ body, status, says }) => {
  const ran = check(repository(THREE, ONE_LEFT), body);
  assert.equal(ran.status, status, ran.out);
  assert.match(ran.out, says);
  assert.match(ran.out, /^gone: src\/a\.test\.ts: two$/m, "every title is printed whatever the body says");
});

test("HEY-356: a Tests-removed: line with nothing gone is red", () => {
  const { status, out } = check(repository(THREE, {}), "Tests-removed: 2 -- stale");
  assert.equal(status, 1);
  assert.match(out, /red: no test title is gone, but the body has a Tests-removed: line/);
});

const BROWSER = `const browserTest = test.skipIf(x);\n`;

test("HEY-689: a test removed where another name is used is still named gone", () => {
  const before = { "src/a.test.ts": `${BROWSER}browserTest("one", f);\nbrowserTest("two", f);\n`, "src/b.test.ts": `test("three", f);\ntest("four", f);\n` };
  const { status, out } = check(repository(before, { "src/a.test.ts": `${BROWSER}browserTest("one", f);\n`, "src/b.test.ts": `${BROWSER}browserTest("three", f);\n` }));
  assert.equal(status, 1, out);
  assert.match(out, /^gone: src\/a\.test\.ts: two$/m);
  assert.match(out, /^gone: src\/b\.test\.ts: four$/m);
  assert.match(out, /red: 2 test title\(s\) are gone and the body does not say why/);
});

const STILL = [
  { name: "a call through an unknown name", line: `other("two", f);` },
  { name: "a commented-out test", line: `// test("two", f);` },
] as const;

const keptAs = (line: string): TitlesRepository => repository(THREE, { "src/a.test.ts": `test("one", f);\ntest("three", f);\n${line}\n` });

testEach("HEY-689: a title still in its file is asked about and not called gone, for", STILL, ({ line }) => {
  const red = check(keptAs(line));
  assert.equal(red.status, 1, red.out);
  assert.match(red.out, /^still written: src\/a\.test\.ts: two$/m);
  assert.match(red.out, /red: 1 test title\(s\) are still written in their files, but no known call registers them\. Are they still tests\?/);
  assert.match(red.out, /Tests-removed: 1 -- <why>$/);
  assert.doesNotMatch(red.out, /gone/);
  const green = check(keptAs(line), "Tests-removed: 1 -- it runs through a helper");
  assert.equal(green.status, 0, green.out);
  assert.match(green.out, /green: 1 test title\(s\) are still written in their files, but no known call registers them, and the body says why: it runs through a helper$/);
  assert.doesNotMatch(green.out, /gone/);
});

test("HEY-689: a title written with an escape is still written", () => {
  const { out } = check(repository({ "src/a.test.ts": `test('say "hi"', f);\n` }, { "src/a.test.ts": `other("say \\"hi\\"", f);\n` }));
  assert.match(out, /^still written: src\/a\.test\.ts: say "hi"$/m);
});

test("HEY-689: a title that is only part of a longer word is gone", () => {
  const { out } = check(repository({ "src/a.test.ts": `test("work", f);\n` }, { "src/a.test.ts": `const worker = 1;\n` }));
  assert.match(out, /^gone: src\/a\.test\.ts: work$/m);
});

const oneGoneOneKept = (): TitlesRepository => repository(THREE, { "src/a.test.ts": `test("one", f);\nother("two", f);\n` });

test("HEY-689: gone and still-written titles of one change are told apart and counted together", () => {
  const red = check(oneGoneOneKept());
  assert.match(red.out, /red: 1 test title\(s\) are gone and 1 are still written[^\n]*Are the still written ones still tests\?[^\n]*all 2:\nTests-removed: 2 -- <why>$/);
  const wrong = check(oneGoneOneKept(), "Tests-removed: 1 -- dropped");
  assert.match(wrong.out, /red: the body says 1, and the check counts 2 \(1 gone, 1 still written\)\. Write: Tests-removed: 2 -- <why>$/);
  const green = check(oneGoneOneKept(), "Tests-removed: 2 -- one dropped, one run by a helper");
  assert.equal(green.status, 0, green.out);
  assert.match(green.out, /green: 1 test title\(s\) are gone and 1 are still written/);
});

test("HEY-356: the merge base is compared, so a test added to the base since the branch left is not gone", () => {
  const repositoryAt = repository(THREE, {});
  repositoryAt.history.checkout("main");
  repositoryAt.commit({ "src/later.test.ts": `test("added on main", f);\n` });
  assert.equal(check(repositoryAt).status, 0);
});

test("HEY-356: a revision git cannot compare exits 2, and arguments it does not know exit 64", () => {
  const repositoryAt = repository(THREE, {});
  const missing = check(repositoryAt, undefined, ["--base", "main", "--head", "no-such-rev"]);
  assert.equal(missing.status, 2, missing.out);
  assert.match(missing.out, /could not compare main with no-such-rev/);
  assert.equal(check(repositoryAt, undefined, ["--base", "main"]).status, 64);
  assert.equal(check(repositoryAt, undefined, ["--base", "main", "--head", "change", "--body", "x"]).status, 64);
});

test("HEY-356: a source file that is executable is read too, and a symbolic link is not", () => {
  const at = repository(THREE, { "src/a.test.ts": "" });
  const mode = (wanted: string) => readSides({ base: "main", head: "change", checkout: at.dir }, { ...at.git, filesOf: (rev) => at.git.filesOf(rev).map((entry) => ({ ...entry, mode: wanted })) }).base.length;
  assert.deepEqual([mode("100755"), mode("120000")], [3, 0]);
});
