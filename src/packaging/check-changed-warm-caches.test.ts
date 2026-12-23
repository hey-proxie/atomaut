// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git` and this tree's `eslint` over repositories this file builds in temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * A NEW WORKTREE STARTS FROM THE MAIN CLONE'S TYPECHECK AND LINT CACHES (HEY-298, `scripts/warm-caches.ts`).
 *
 * Each case is a clone in a temporary directory with a linked worktree of it. The lint cases use a rule that records every file it is asked to lint, so a result served from the cache is one
 * the rule never saw.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../../scripts/check-changed.ts";
import { eslintEntryOf, lintCacheFile, lintCacheKey, runKeyedEslint } from "../../scripts/lint-cache.ts";
import { KEPT_LINT_SEEDS, publishCaches, seedCaches, TSC_CACHE } from "../../scripts/warm-caches.ts";
import { gitOutput } from "../lib/check-stamp.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const ESLINT_TIMEOUT_MS = 60_000;
const SEEDS = join("node_modules", ".cache", "check-seed");
const BOTH = { typecheck: true, wholeTreeLint: true };

const commit = (root: string): void => {
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
};

/** A lint project whose one rule appends the name of each file it lints to `linted`. */
function lintClone(): { main: string; worktree: () => string; linted: () => string[] } {
  const log = join(tmpDir("warm-caches-log-"), "linted");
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
  const linted = (): string[] => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).sort() : []);
  return { ...made, linted };
}

/** A clone holding `files`, and a function that adds a linked worktree of it, each with `installed` under its own `node_modules`. */
function clone(files: Record<string, string>, installed: Record<string, string> = {}): { main: string; worktree: () => string } {
  const scratch = realpathSync(tmpDir("warm-caches-"));
  const root = join(scratch, "main");
  mkdirSync(root);
  gitOutput(root, ["init", "-q", "-b", "main"]);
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
  const done = runKeyedEslint({ root, eslintEntry: eslintEntryOf(REPO), targets: ["src"], output: "captured", env: { ...process.env, TMPDIR: tmpDir("warm-caches-jiti-") } });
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

test("a cache the checkout already has is never replaced", () => {
  const project = clone({ "package.json": "{}" }, { [TSC_CACHE]: "seeded" });
  publishCaches(project.main, { typecheck: true, wholeTreeLint: false }, () => {});
  const linked = project.worktree();
  write(linked, { [TSC_CACHE]: "own" });
  seedCaches(linked, () => {});
  assert.equal(readFileSync(join(linked, TSC_CACHE), "utf8"), "own");
});

test("each seed that is missing is one line, and nothing is written", () => {
  const project = clone({ "package.json": "{}" });
  const said: string[] = [];
  const linked = project.worktree();
  seedCaches(linked, (line) => void said.push(line));
  assert.equal(said.length, 2, said.join("\n"));
  assert.match(said[0], /^check:changed: no typecheck cache seed: ENOENT[^\n]*$/);
  assert.match(said[1], /^check:changed: no lint cache seed: ENOENT[^\n]*$/);
  assert.equal(existsSync(join(linked, TSC_CACHE)), false);
});

test("a seed that cannot be written is one line, and publishing does not throw", () => {
  const project = clone({ "package.json": "{}" }, { [TSC_CACHE]: "built", [join("node_modules", ".cache", "check-seed")]: "a file where the folder goes" });
  const said: string[] = [];
  publishCaches(project.main, { typecheck: true, wholeTreeLint: false }, (line) => void said.push(line));
  assert.equal(said.length, 1, said.join("\n"));
  assert.match(said[0], /^check:changed: no typecheck cache seed: /);
});

test("the lint seeds of the newest keys are kept, another run's half-written one is left, and a worktree takes no seed of another key", () => {
  const project = clone({ "package.json": "{}", "pnpm-lock.yaml": "0\n" });
  const seeds = join(project.main, SEEDS);
  const publish = (version: number): string => {
    write(project.main, { "pnpm-lock.yaml": `${version}\n` });
    const key = lintCacheKey(project.main);
    write(project.main, { [join("node_modules", ".cache", "eslint", key, "results")]: "[]" });
    publishCaches(project.main, { typecheck: false, wholeTreeLint: true }, () => {});
    utimesSync(join(seeds, `eslint-${key}`), version, version);
    return `eslint-${key}`;
  };
  write(seeds, { "eslint-0123.99.tmp": "half" });
  const published = Array.from({ length: KEPT_LINT_SEEDS + 2 }, (_, version) => publish(version + 1));
  assert.deepEqual(readdirSync(seeds).sort(), ["eslint-0123.99.tmp", ...published.slice(-KEPT_LINT_SEEDS)].sort());
  const linked = project.worktree();
  write(linked, { "pnpm-lock.yaml": "another\n" });
  seedCaches(linked, () => {});
  assert.equal(existsSync(lintCacheFile(linked, lintCacheKey(linked))), false);
});

test("check:changed publishes the build info of a typecheck that passed, and a worktree has it before its stages start", async () => {
  const typecheck = `mkdir -p ${dirname(TSC_CACHE)} && { test -f ${TSC_CACHE} || pwd > ${TSC_CACHE}; }`;
  const project = clone({ "package.json": JSON.stringify({ name: "fixture", scripts: { typecheck } }), "NOTES.md": "one\n" });
  write(project.main, { "NOTES.md": "two\n" });
  assert.equal(await main([], project.main), 0);
  assert.equal(readFileSync(join(project.main, SEEDS, "typecheck.tsbuildinfo"), "utf8"), `${project.main}\n`);
  const linked = project.worktree();
  assert.equal(await main([], linked), 0);
  assert.equal(readFileSync(join(linked, TSC_CACHE), "utf8"), `${project.main}\n`, "the typecheck stage found the clone's build info and wrote none of its own");
});

test("check:changed publishes nothing from a typecheck that failed", async () => {
  const project = clone({ "package.json": JSON.stringify({ name: "fixture", scripts: { typecheck: `mkdir -p ${dirname(TSC_CACHE)} && echo broken > ${TSC_CACHE}; exit 1` } }), "NOTES.md": "one\n" });
  write(project.main, { "NOTES.md": "two\n" });
  assert.equal(await main([], project.main), 1);
  assert.equal(existsSync(join(project.main, SEEDS, "typecheck.tsbuildinfo")), false);
});

test("the seeded build info is the one `npm run typecheck` writes", () => {
  const scripts = (JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  assert.ok(scripts.typecheck.endsWith(`--tsBuildInfoFile ${TSC_CACHE}`), scripts.typecheck);
});
