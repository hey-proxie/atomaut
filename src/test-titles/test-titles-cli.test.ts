// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- throwaway git repositories in temporary directories, and the CLI run as a child process; nothing reaches `gh`
/** HEY-356: the check over git revisions, as CI runs it: moved titles are green, and each row of the verdict table holds. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { testEach } from "../lib/test-each.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

const CLI = fileURLToPath(new URL("./test-titles-cli.ts", import.meta.url));

type Files = Record<string, string | null>;

const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, env: sandboxGitEnv(), encoding: "utf8" }).trim();

/** A repository whose `main` holds `base` and whose branch `change` holds `head` on top of it. */
function repository(base: Files, head: Files): string {
  const dir = tmpDir("test-titles-");
  git(dir, "init", "-q", "-b", "main");
  commit(dir, base);
  git(dir, "checkout", "-q", "-b", "change");
  commit(dir, head);
  return dir;
}

/**
 * Writes `files` (`null` deletes one) in the repository and commits them.
 * @param dir the repository
 * @param files each file's new text, by path
 */
function commit(dir: string, files: Files): void {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) rmSync(join(dir, path));
    else {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "change");
}

function check(dir: string, body?: string, args: string[] = ["--base", "main", "--head", "change"]): { status: number | null; out: string } {
  const env = { ...sandboxGitEnv(), PR_BODY: body };
  if (body === undefined) delete env.PR_BODY;
  const ran = spawnSync(process.execPath, [CLI, ...args, "--checkout", dir], { env, encoding: "utf8" });
  return { status: ran.status, out: `${ran.stdout}${ran.stderr}`.trimEnd() };
}

const THREE = { "src/a.test.ts": `test("one", f);\ntest("two", f);\ntest("three", f);\n` };
const ONE_LEFT = { "src/a.test.ts": `test("one", f);\n` };

test("HEY-356: moving plain, templated and helper-registered tests between files, a fixture included, is green", () => {
  const dir = repository(
    { "src/big.test.ts": `test("plain", f);\nfor (const n of N) test(\`row \${n}\`, f);\nconst both = (name) => test(name, f);\n`, "src/other.test.ts": `test("stays", f);\n` },
    { "src/big.test.ts": null, "src/split.test.ts": `test("plain", f);\n`, "src/rows.test.ts": "for (const n of N) test(`row ${n}`, f);\n", "src/fixtures/both.ts": "export const both = (name) => test(name, f);\n" },
  );
  const { status, out } = check(dir);
  assert.equal(status, 0, out);
  assert.match(out, /green: no test title is gone$/);
  assert.match(out, /note: src\/big\.test\.ts: titles that are not plain strings fell from 2 to 0/, "a file whose count falls is said, and does not fail the check");
});

const HOSTED = `(name, body) => test(name, { skip }, body);\n`;

test("HEY-356: moving a file's own wrapper into a fixture that the split files import is green", () => {
  const dir = repository(
    { "src/big.test.ts": `const hosted = ${HOSTED}hosted("one", f);\nhosted("two", f);\n` },
    {
      "src/big.test.ts": null,
      "src/fixtures/hosted.ts": `export const hosted = ${HOSTED}`,
      "src/a.test.ts": `import { hosted } from "./fixtures/hosted.ts";\nhosted("one", f);\n`,
      "src/b.test.ts": `import { hosted as onHost } from "./fixtures/hosted.ts";\nonHost("two", f);\n`,
    },
  );
  const { status, out } = check(dir);
  assert.equal(status, 0, out);
});

test("HEY-356: a test removed from a file that imports its wrapper is gone, though the wrapper's file did not change", () => {
  const imports = `import { hosted } from "./fixtures/hosted.ts";\n`;
  const dir = repository(
    { "src/fixtures/hosted.ts": `export const hosted = ${HOSTED}`, "src/a.test.ts": `${imports}hosted("one", f);\nhosted("two", f);\n` },
    { "src/a.test.ts": `${imports}hosted("one", f);\n` },
  );
  const { status, out } = check(dir);
  assert.equal(status, 1, out);
  assert.match(out, /^gone: src\/a\.test\.ts: two$/m);
});

test("HEY-356: a title that is gone is printed with its file, and the output ends with the exact line to add", () => {
  const { status, out } = check(repository(THREE, ONE_LEFT));
  assert.equal(status, 1);
  assert.deepEqual(out.split("\n").slice(0, 2), ["gone: src/a.test.ts: two", "gone: src/a.test.ts: three"]);
  assert.match(out, /\nTests-removed: 2 -- <why>$/);
});

test("HEY-356: one of two copies of a title removed is one gone, named from the file that lost it", () => {
  const dir = repository(
    { "src/a.test.ts": `test("twice", f);\n`, "src/b.test.ts": `test("twice", f);\ntest("b", f);\n` },
    { "src/a.test.ts": `test("twice", f);\ntest("new", f);\n`, "src/b.test.ts": `test("b", f);\n` },
  );
  const { status, out } = check(dir);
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

test("HEY-356: the merge base is compared, so a test added to the base since the branch left is not gone", () => {
  const dir = repository(THREE, {});
  git(dir, "checkout", "-q", "main");
  commit(dir, { "src/later.test.ts": `test("added on main", f);\n` });
  assert.equal(check(dir).status, 0);
});

test("HEY-356: a revision git cannot compare exits 2, and arguments it does not know exit 64", () => {
  const dir = repository(THREE, {});
  const missing = check(dir, undefined, ["--base", "main", "--head", "no-such-rev"]);
  assert.equal(missing.status, 2, missing.out);
  assert.match(missing.out, /could not compare main with no-such-rev/);
  assert.equal(check(dir, undefined, ["--base", "main"]).status, 64);
  assert.equal(check(dir, undefined, ["--base", "main", "--head", "change", "--body", "x"]).status, 64);
});
