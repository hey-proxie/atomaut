// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads files of this repository and of temporary directories
/**
 * EVERY PENDING CHANGESET NAMES THIS REPOSITORY'S PACKAGE (HEY-303). The last test is the check itself: it runs under `gate`, on a pull request and in the merge queue.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changesetPackageProblems } from "../../lib/versions/changeset-packages.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const REPOSITORY = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * The problems of a checkout whose one changeset holds `text`.
 * @param text the changeset
 * @returns the sentences
 */
const problemsOf = (text: string): string[] => changesetPackageProblems(checkout({ ".changeset/one.md": text }));

/**
 * A checkout of the package `atomaut` that holds `files`.
 * @param files each file's path and text
 * @returns the checkout's root
 */
function checkout(files: Record<string, string>): string {
  const root = temporaryDirectory("changeset-packages-");
  const filesWithManifest = { "package.json": '{ "name": "atomaut" }', ...files };
  for (const [path, text] of Object.entries(filesWithManifest)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test("a changeset that names another package is refused, with the name it gave and the right one", () => {
  assert.deepEqual(problemsOf('---\n"agent-org": patch\n---\n\nA fix.\n'), ['.changeset/one.md names "agent-org", which is not a package of this workspace: write "atomaut"']);
});

test("a changeset that names this package passes", () => {
  assert.deepEqual(problemsOf('---\n"atomaut": patch\n---\n\nA fix.\n'), []);
});

test("an empty changeset names nothing and passes", () => {
  assert.deepEqual(problemsOf("---\n---\n"), []);
});

test("each wrong name in one changeset gets its own sentence, and the right one beside them none", () => {
  const problems = problemsOf("---\nagent-org: patch\natomaut: minor\nui: patch\n---\n");
  assert.equal(problems.length, 2);
  assert.match(problems[0], /"agent-org"/);
  assert.match(problems[1], /"ui"/);
});

test("a bump level that changesets does not know is refused", () => {
  assert.deepEqual(problemsOf("---\natomaut: pacth\n---\n"), ['.changeset/one.md gives "atomaut" the bump level "pacth": write major, minor, patch or none']);
});

test("frontmatter that is missing, is not YAML or is not a map is refused and names the file", () => {
  assert.match(problemsOf("A fix.\n")[0], /^\.changeset\/one\.md has no frontmatter/);
  assert.match(problemsOf("")[0], /^\.changeset\/one\.md has no frontmatter/);
  assert.match(problemsOf('---\n"atomaut: patch\n---\n')[0], /^\.changeset\/one\.md has frontmatter that is not YAML: /);
  assert.match(problemsOf("---\n- atomaut\n---\n")[0], /^\.changeset\/one\.md has frontmatter that is not a list/);
});

test("what changeset version does not read is not checked, and what it does read under pre/ is", () => {
  const wrong = "---\nagent-org: patch\n---\n";
  const root = checkout({ ".changeset/README.md": "no frontmatter\n", ".changeset/CLAUDE.md": wrong, ".changeset/config.json": "{}", ".changeset/pre/held.md": wrong });
  assert.deepEqual(changesetPackageProblems(root).map((problem) => problem.split(" ", 1)[0]), [".changeset/pre/held.md"]);
});

test("an instruction file spelled in another case is a changeset to changeset version, and README is not", () => {
  const wrong = "---\nagent-org: patch\n---\n";
  const root = checkout({ ".changeset/claude.md": wrong, ".changeset/readme.md": wrong });
  assert.deepEqual(changesetPackageProblems(root).map((problem) => problem.split(" ", 1)[0]), [".changeset/claude.md"]);
});

test("frontmatter after other text is read, as changeset version reads it", () => {
  assert.deepEqual(problemsOf("<!-- note -->\n---\natomaut: patch\n---\n"), []);
  assert.match(problemsOf("text\n---\nagent-org: patch\n---\n")[0], /names "agent-org"/);
});

test("the metadata key is no package, and one that is not a map is refused", () => {
  assert.deepEqual(problemsOf("---\n_:\n  note: x\natomaut: patch\n---\n"), []);
  assert.match(problemsOf("---\n_: 5\natomaut: patch\n---\n")[0], /has a "_" key that is not a map/);
  assert.match(problemsOf("---\n_:\n---\n")[0], /has a "_" key that is not a map/);
});

test("a workspace that lists no package fails, and one that spells the root './' passes", () => {
  const good = { ".changeset/one.md": "---\natomaut: patch\n---\n" };
  assert.match(changesetPackageProblems(checkout({ ...good, "pnpm-workspace.yaml": "packages: []\n" }))[0], /lists no package/);
  assert.deepEqual(changesetPackageProblems(checkout({ ...good, "pnpm-workspace.yaml": "packages: ['./']\n" })), []);
});

test("a checkout with no .changeset/ has no problems", () => {
  assert.deepEqual(changesetPackageProblems(checkout({})), []);
});

test("a workspace that lists more than the root fails, and says the check must learn the new packages", () => {
  const root = checkout({ "pnpm-workspace.yaml": "packages:\n  - '.'\n  - 'ui'\n", ".changeset/one.md": "---\natomaut: patch\n---\n" });
  assert.match(changesetPackageProblems(root)[0], /lists ui beside the root.*must learn/);
});

test("every changeset of this repository can be versioned", () => {
  assert.deepEqual(changesetPackageProblems(REPOSITORY), []);
});
