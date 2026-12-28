/**
 * HEY-536: no workflow writes the version of a package `package.json` declares. A job that repeats one installs something the lockfile does not name, and a Dependabot update of that
 * package then fails until a person edits the workflow (#3051). Every workflow is read, so a new one is covered with no edit here.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import type { DeclaredDependencies, Scalar, WorkflowFile } from "./workflow-package-versions.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const WORKFLOWS = `${REPO}.github/workflows/`;
const manifest = JSON.parse(readFileSync(`${REPO}package.json`, "utf8")) as DeclaredDependencies;
const ONLY_A_VERSION = /^\s*[\^~<>=]*v?\d+(?:\.(?:\d+|x|\*))*(?:-[\w.]+)?\s*$/;
/** `node-version` names Node itself, which package.json does not declare, though `onnxruntime-node` holds the word. */
const RUNTIME = "node";
const NAMES = ["yaml", "@changesets/cli", "@hey-proxie/toolchain", "@types/node", "onnxruntime-node", "typescript-eslint", "eslint"];

test("HEY-536: no workflow writes the version of a package package.json declares", () => {
  const workflows = workflowFiles();
  assert.ok(workflows.some(({ file }) => file === "ci.yml"), "ci.yml was not read, so this would pass on nothing");
  assert.ok(declaredNames(manifest).includes("@hey-proxie/toolchain"), "no declared names were read");
  assert.deepEqual(versionProblems(workflows, declaredNames(manifest)), []);
});

test("HEY-536: all three of package.json's dependency lists are declared", () => {
  assert.deepEqual(declaredNames({ dependencies: { a: "1" }, devDependencies: { b: "1" }, optionalDependencies: { c: "1" } }), ["a", "b", "c"]);
});

test("HEY-536: a named version is refused in any string value, scoped or not, exact or a range", () => {
  assert.deepEqual(found({ run: 'npm install "yaml@^2.9.0"' }), [refusal("yaml")]);
  assert.deepEqual(found({ run: "npm install yaml@2.9.0" }), [refusal("yaml")]);
  assert.deepEqual(found({ run: 'npm install "@hey-proxie/toolchain@0.18.1"' }), [refusal("@hey-proxie/toolchain")]);
  assert.deepEqual(found({ env: { INSTALL: "@changesets/cli@~3.2" } }), [refusal("@changesets/cli")]);
  assert.deepEqual(found({ with: { packages: ["eslint@latest"] } }), [refusal("eslint")]);
  assert.deepEqual(versionProblems([{ file: "top.yml", document: { env: { A: "yaml@2" } } }], NAMES), ["top.yml: outside the jobs writes a version of yaml, which package.json declares: install it from the lockfile"]);
});

test("HEY-536: a version under a key that is named for a declared package is refused", () => {
  assert.deepEqual(found({ env: { CHANGESETS_VERSION: "3.2.0" } }), [refusal("@changesets/cli")]);
  assert.deepEqual(found({ with: { "changesets-version": "^3.2.0" } }), [refusal("@changesets/cli")]);
  assert.deepEqual(found({ with: { "toolchain-version": 19 } }), [refusal("@hey-proxie/toolchain")]);
  assert.deepEqual(found({ with: { "onnxruntime-version": "1.31.1" } }), [refusal("onnxruntime-node")]);
});

test("HEY-536: what is not a version of a declared package passes", () => {
  const fine = [
    { run: "npm install --global pnpm@10.34.5" },
    { with: { "node-version": "24.21.0", version: "10.34.5", "pnpm-version": "10.34.5" } },
    { with: { "types-version": "1.0.0" } },
    { uses: "actions/checkout@0123456789012345678901234567890123456789" },
    { run: 'pnpm dlx "@changesets/cli@$CHANGESETS_VERSION" version' },
    { run: "npm install my-yaml@1.0.0 @other/eslint@2" },
    { env: { CHANGESETS_VERSION: "${{ env.LOCKED }}" } },
  ];
  assert.deepEqual(fine.flatMap(found), []);
});

const declaredNames = (declared: DeclaredDependencies): string[] => Object.keys({ ...declared.dependencies, ...declared.devDependencies, ...declared.optionalDependencies });

function workflowFiles(): WorkflowFile[] {
  return readdirSync(WORKFLOWS)
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => ({ file, document: parse(readFileSync(`${WORKFLOWS}${file}`, "utf8")) as unknown }));
}

const refusal = (name: string): string => `broken.yml: job build writes a version of ${name}, which package.json declares: install it from the lockfile`;

/** What is found in a workflow of one job whose one step is `step`. */
function found(step: Record<string, unknown>): string[] {
  return versionProblems([{ file: "broken.yml", document: { jobs: { build: { steps: [step] } } } }], NAMES);
}

/**
 * What is wrong with `workflows`: one line for each version of a package in `names` that is written, naming the workflow, the job and the package.
 */
function versionProblems(workflows: readonly WorkflowFile[], names: readonly string[]): string[] {
  return workflows.flatMap(({ file, document }) => scalars(document).flatMap((scalar) =>
    writtenBy(scalar, names).map((name) => `${file}: ${scalar.job === undefined ? "outside the jobs" : `job ${scalar.job}`} writes a version of ${name}, which package.json declares: install it from the lockfile`)));
}

/** Every string and number of `node`, with the job it is in and the key it is under, which `path` leads to; a list's entries keep the list's key. */
function scalars(node: unknown, path: readonly string[] = []): Scalar[] {
  if (Array.isArray(node)) return node.flatMap((entry) => scalars(entry, path));
  if (typeof node === "object" && node !== null) return Object.entries(node).flatMap(([key, value]) => scalars(value, [...path, key]));
  if (typeof node !== "string" && typeof node !== "number") return [];
  return [{ job: path[0] === "jobs" ? path[1] : undefined, key: path.at(-1) ?? "", text: String(node) }];
}

/** The packages of `names` whose version one scalar writes, by its `text` or by its `key`. */
function writtenBy({ key, text }: Scalar, names: readonly string[]): string[] {
  const named = names.filter((name) => namesVersion(text, name));
  const keyed = ONLY_A_VERSION.test(text) ? packageOfKey(key, names) : undefined;
  return keyed === undefined ? named : [...named, keyed];
}

/** Whether `text` holds `name`, then `@` and a version, a range or a dist-tag; a `$VARIABLE` or an expression after the `@` writes no version. */
function namesVersion(text: string, name: string): boolean {
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(String.raw`(?<![\w@/.-])${escaped}@(?:[\^~<>=*]|v?\d|(?:latest|next)\b)`).test(text);
}

/**
 * The package of `names` that `key` stands for: `CHANGESETS_VERSION` and `changesets-version` are `@changesets/cli`'s. `@types/*` is left out, as its names are other packages' and Node's.
 */
function packageOfKey(key: string, names: readonly string[]): string | undefined {
  const stem = key.replace(/[-_]version$/i, "").toLowerCase();
  if (stem === RUNTIME) return undefined;
  return names.filter((name) => !name.startsWith("@types/")).find((name) => name.toLowerCase().split(/[@/-]/).includes(stem));
}
