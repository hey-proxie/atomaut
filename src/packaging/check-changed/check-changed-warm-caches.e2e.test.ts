// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git` and this tree's `eslint` over repositories this file builds in temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * The end-to-end half of `check-changed-warm-caches.test.ts`.
 *
 * A NEW WORKTREE STARTS FROM THE MAIN CLONE'S TYPECHECK AND LINT CACHES (HEY-298, `scripts/warm-caches.ts`).
 *
 * Each case is a clone in a temporary directory with a linked worktree of it. The lint cases use a rule that records every file it is asked to lint, so a result served from the cache is one
 * the rule never saw.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../../../scripts/check-changed-program.ts";
import { eslintEntryOf, runKeyedEslint } from "../../../scripts/lint-cache.ts";
import { publishCaches, seedCaches, gitCommonDirectory, TSC_CACHE } from "../../../scripts/warm-caches.ts";
import { gitOutput } from "../../lib/test-runs/check-stamp.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../work-gate/code-unit-order.ts";
import type { CloneProject } from "./check-changed-warm-caches.types.ts";
import type { LintClone } from "./check-changed-warm-caches.e2e.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const ESLINT_TIMEOUT_MS = 60_000;
const SEEDS = join("node_modules", ".cache", "check-seed");
const BOTH = { typecheck: true, wholeTreeLint: true };
/** A run against a named base writes no stamp, so it starts no `git` to read the tree again: the stamp is `check-stamp-run.e2e.test.ts`'s. */
const NO_STAMP = ["--base", "HEAD"];

const commit = (root: string): void => {
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
};

/** A lint project whose one rule appends the name of each file it lints to `linted`. */
function lintClone(): LintClone {
  const log = join(temporaryDirectory("warm-caches-log-"), "linted");
  const rule = `import { appendFileSync } from "node:fs";\nimport { basename } from "node:path";\nexport default { rules: { seen: { create: (context) => { appendFileSync(${JSON.stringify(log)}, basename(context.filename) + "\\n"); return {}; } } } };\n`;
  const made = clone({
    "eslint.config.js": 'import fake from "eslint-plugin-fake";\nexport default [{ files: ["src/*.js"], plugins: { fake }, rules: { "fake/seen": "error" } }];\n',
    "package.json": JSON.stringify({ name: "fixture", type: "module", devDependencies: { "eslint-plugin-fake": "1.0.0" } }),
    "src/a.js": "export const a = 1;\n",
    "src/b.js": "export const b = 2;\n",
  }, {
    "node_modules/eslint-plugin-fake/package.json": JSON.stringify({ name: "eslint-plugin-fake", version: "1.0.0", type: "module", main: "index.js" }),
    "node_modules/eslint-plugin-fake/index.js": rule,
  });
  const linted = (): string[] => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).toSorted(compareCodeUnits) : []);
  return { ...made, linted };
}

/** A repository with nothing in it, made once and copied for each clone. */
const emptyRepository = copiedRepository("warm-caches-main-", (root) => {
  gitOutput(root, ["init", "-q", "-b", "main"]);
  return { root };
});

/** A clone holding `files`, and a function that adds a linked worktree of it, each with `installed` under its own `node_modules`. */
function clone(files: Record<string, string>, installed: Record<string, string> = {}): CloneProject {
  const scratch = realpathSync(temporaryDirectory("warm-caches-"));
  const { root } = emptyRepository();
  write(root, { ".gitignore": "node_modules/\n", ...files });
  commit(root);
  write(root, installed);
  return {
    main: root,
    worktree: () => {
      const linked = join(scratch, "linked");
      gitOutput(root, ["worktree", "add", "-q", "-b", "work", linked]);
      write(linked, installed);
      return linked;
    },
  };
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const lint = (root: string): void => {
  const done = runKeyedEslint({ root, eslintEntry: eslintEntryOf(REPO), targets: ["src"], output: "captured", env: { ...process.env, TMPDIR: temporaryDirectory("warm-caches-jiti-") } });
  assert.equal(done.status, 0, done.output);
};

test("a seeded worktree reuses the clone's lint results, and lints again only the file that differs", { timeout: ESLINT_TIMEOUT_MS }, () => {
  const project = lintClone();
  lint(project.main);
  publishCaches(project.main, BOTH, () => {});
  const linked = project.worktree();
  appendFileSync(join(linked, "src", "b.js"), "export const c = 3;\n");
  seedCaches(linked, () => {});
  lint(linked);
  assert.deepEqual(project.linted(), ["a.js", "b.js", "b.js"], "a.js was served from the seed in the worktree");
});

test("check:changed publishes the build info of a typecheck that passed, and a worktree has it before its stages start", async () => {
  const typecheck = `mkdir -p ${dirname(TSC_CACHE)} && { test -f ${TSC_CACHE} || pwd > ${TSC_CACHE}; }`;
  const project = clone({ "package.json": JSON.stringify({ name: "fixture", scripts: { typecheck } }), "NOTES.md": "one\n" });
  write(project.main, { "NOTES.md": "two\n" });
  assert.equal(await main(NO_STAMP, project.main), 0);
  assert.equal(readFileSync(join(project.main, SEEDS, "typecheck.tsbuildinfo"), "utf8"), `${project.main}\n`);
  const linked = project.worktree();
  assert.equal(await main(NO_STAMP, linked), 0);
  assert.equal(readFileSync(join(linked, TSC_CACHE), "utf8"), `${project.main}\n`, "the typecheck stage found the clone's build info and wrote none of its own");
});

test("contract: git names the main clone's `.git` from the clone and from a linked worktree, and nothing outside a repository", () => {
  const project = clone({ "package.json": "{}" });
  const shared = join(project.main, ".git");
  assert.equal(gitCommonDirectory(project.main), shared);
  assert.equal(gitCommonDirectory(project.worktree()), shared);
  const elsewhere = realpathSync(temporaryDirectory("warm-caches-none-"));
  assert.equal(gitCommonDirectory(elsewhere), null);
});
