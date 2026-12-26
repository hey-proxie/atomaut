// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh a11ign/a11ign#3965 (earlier #3069, #3134, #3187, #3958): this file reads release.yml, CHANGELOG.md, package.json and README.md; nothing here spawns a process or needs the network.
/**
 * Nothing here spawns a process or needs the network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { PackageJsonVersion, Workflow } from "./release-safety.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const README = readFileSync(`${REPO}README.md`, "utf8");
/**
 * GitHub runs nothing from an invalid release.yml, so the file that starts a release must parse.
 */
const PARSED = parse(readFileSync(`${REPO}.github/workflows/release.yml`, "utf8")) as Workflow;

test("the real release.yml is valid YAML, and a plain scalar holding `: ` is seen as the invalid YAML it is", () => {
  assert.ok(Object.keys(PARSED.jobs).length > 0);
  assert.throws(() => parse("jobs:\n  a:\n    steps:\n      - run: echo \"dry-run=$X: the tag\"\n"), /Nested mappings are not allowed|Implicit map keys/);
  assert.doesNotThrow(() => parse("jobs:\n  a:\n    steps:\n      - run: |\n          echo \"x: y\"\n      - name: 'p: q'\n"));
});

test("the real CHANGELOG.md carries an entry for the package.json version, and the README says how a release happens", () => {
  const version = (JSON.parse(readFileSync(`${REPO}package.json`, "utf8")) as PackageJsonVersion).version;
  assert.match(readFileSync(`${REPO}CHANGELOG.md`, "utf8"), new RegExp(`^## ${version.replaceAll('.', String.raw`\.`)}$`, "m"));
  assert.ok(README.includes("## Releases"));
  const releases = README.slice(README.indexOf("## Releases"));
  for (const phrase of ["never moved or deleted", "release commit", "changeset", "#semver:", "toolVersion", "lag"]) assert.ok(releases.includes(phrase), `README's Releases section lacks "${phrase}"`);
  for (const gone of ["publish-for-real", "dry run", "gh workflow run", "version pull request", "reopen", "tracks `main`", "not a deploy"]) assert.ok(!releases.includes(gone), `README's Releases section still says "${gone}", which the workflow no longer has`);
});
