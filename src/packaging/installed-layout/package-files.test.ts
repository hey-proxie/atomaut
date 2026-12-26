// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads three files of this checkout
/**
 * HEY-362: what the package ships is cheap for pnpm 10 (CI's pin) to work out.
 * Its packer expands a `files` entry such as `!src/**\/*.test.ts` to one ignore rule for each file it matches, and tries every file of the tree against each rule, so the install slows with
 * (test files x files) until the 120 s limit of `installed-layout.e2e.test.ts` stops it. A nested `.npmignore` is one rule for its whole folder.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PackageManifest } from "./package-files.test.types.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const negatedGlobs = (files: string[]) => files.filter((entry) => entry.startsWith("!") && entry.includes("*"));

test("no `files` entry is a negated glob: put the pattern in a `.npmignore` inside the folder it excludes from", () => {
  const manifest = JSON.parse(read("package.json")) as PackageManifest;
  assert.deepEqual(negatedGlobs(manifest.files), []);
});

test("the negated glob check refuses the entries the package had before", () => {
  assert.deepEqual(negatedGlobs(["src", "!src/**/*.test.ts", "host"]), ["!src/**/*.test.ts"]);
});

test("each packaged folder that holds tests excludes them by its own `.npmignore`", () => {
  for (const path of ["src/.npmignore", "plugins/.npmignore"]) assert.equal(read(path), "*.test.ts\n", path);
});
