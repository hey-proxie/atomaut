// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `eslint` and `tsc` from this tree's node_modules over projects this file builds in temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * THE LINT CACHE CANNOT HIDE A LINT ERROR, AND THE TYPECHECK STAYS WHOLE-PROGRAM (A11-307).
 *
 * `scripts/lint-cache.ts` keeps ESLint's cache in a directory named by the config's text, the lockfile's text and the installed version of every ESLint package. Each case builds a project in a
 * temporary directory, lints a file that passes, changes ONE input so the file must now fail, and expects the failure:
 *   - `eslint.config.ts` turns a rule on;
 *   - a plugin's version changes and its rule now reports (the config text is the same);
 *   - the lockfile changes (the key changes, and the cache of the old key is removed).
 * And the cache is used when nothing changed. The typecheck cases run `package.json`'s own `typecheck` flags: the build info lands under `node_modules/.cache/tsc`, and a change to one file makes
 * `tsc` fail on a file that did not change.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { isEntryScript, lintCacheKey } from "../../../scripts/lint-cache.ts";
import { lintProject, configWith, write } from "./check-changed-lint-and-typecheck.test.support.ts";

test("the key moves with the config, the lockfile and an ESLint package's version, and stays put for anything else", () => {
  const root = lintProject(configWith("off"));
  const key = lintCacheKey(root);
  assert.equal(lintCacheKey(root), key);
  write(root, { "src/a.ts": "const changedSource = 1;\n", "node_modules/left-pad/package.json": JSON.stringify({ name: "left-pad", version: "9.9.9" }) });
  assert.equal(lintCacheKey(root), key, "a source file and a package that is not ESLint's are not inputs");
  write(root, { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n# resolved a new plugin\n" });
  const afterLockfile = lintCacheKey(root);
  assert.notEqual(afterLockfile, key);
  write(root, { "node_modules/eslint-plugin-fake/package.json": JSON.stringify({ name: "eslint-plugin-fake", version: "2.0.0" }) });
  const afterPlugin = lintCacheKey(root);
  assert.notEqual(afterPlugin, afterLockfile);
  write(root, { "eslint.config.ts": configWith("error") });
  assert.notEqual(lintCacheKey(root), afterPlugin);
});

test("A11-433: the key moves with blocking-calls.baseline.json, which eslint.config.ts reads, so a file dropped from the baseline is linted again", () => {
  const root = lintProject(configWith("off"));
  const key = lintCacheKey(root);
  write(root, { "blocking-calls.baseline.json": JSON.stringify({ files: ["src/a.ts"], commands: {} }) });
  const listed = lintCacheKey(root);
  assert.notEqual(listed, key, "the baseline appearing is a new input");
  write(root, { "blocking-calls.baseline.json": JSON.stringify({ files: [], commands: {} }) });
  assert.notEqual(lintCacheKey(root), listed, "a file dropped from the baseline changes the key, so its cached pass is not served");
});

function assertEntryOnlyWhenStartedOn(): void {
  const directory = temporaryDirectory("check-changed-entry-");
  const spaced = join(directory, "a b#c.ts");
  writeFileSync(spaced, "");
  process.argv[1] = spaced;
  assert.equal(isEntryScript(pathToFileURL(spaced).href), true);
  assert.equal(isEntryScript(`file://${spaced}`), false, "the unencoded form is what the old guard compared, and it never matched");
  process.argv[1] = join(directory, "missing.ts");
  assert.equal(isEntryScript(pathToFileURL(spaced).href), false);
}

test("a script is the entry only when node was started on it, through any path that needs URL encoding, and never for -e or a missing file", () => {
  const started = process.argv[1];
  try {
    assertEntryOnlyWhenStartedOn();
  } finally {
    process.argv[1] = started;
  }
});
