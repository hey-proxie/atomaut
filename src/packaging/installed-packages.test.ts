/**
 * The installed tool has the packages of `dependencies` and `optionalDependencies` alone (`pnpm install --prod`), while every test runs in a checkout that has the development ones too: HEY-375's check of a pull request's
 * paperwork passed all its tests and could not start on a board, where `typescript` was missing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TEST_RUN_ONLY = "src/test-host/";
const PACKAGE_IMPORT = /^(?:import (?:(?!type\b)[^;"]*? from )?|export (?:\*|\{)[^;"]*? from )"([^"./][^"]*)";|^(?!\s*(?:\*|\/\/)).*\bawait import\("([^"./][^"]*)"\)/gm;

/**
 * The packages a source file loads when it runs; an `import type` loads none. PURE.
 * @param source the file's text
 */
function packagesOf(source: string): string[] {
  const names = source.matchAll(PACKAGE_IMPORT).map((match) => match[1] ?? match[2] ?? "").toArray();
  return names.filter((name) => !name.startsWith("node:")).map((name) => name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/"));
}

/**
 * The source files under a folder that an installed tool can run.
 * @param folder the folder, from the root
 */
function installedSources(folder: string): string[] {
  const files = readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" }).map((file) => `${folder}/${file}`);
  return files.filter((file) => file.endsWith(".ts") && !file.includes(".test.") && !file.startsWith(TEST_RUN_ONLY));
}

test("the packages of a file are what it loads as it runs: not a type, not a module of node, not a file beside it", () => {
  const source = 'import ts from "typescript";\nimport type { Node } from "estree";\nimport { join } from "node:path";\nimport { a } from "./a.ts";\nimport {\n  select,\n} from "@clack/prompts/more";\nimport "yaml";\n  const { chromium } = await import("playwright-core");\n';
  assert.deepEqual(packagesOf(source), ["typescript", "@clack/prompts", "yaml", "playwright-core"]);
});

test("every package the installed tool's code loads is one it is installed with, not a development one", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as Record<"dependencies" | "optionalDependencies", Record<string, string>>;
  const installed = new Set(Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies }));
  const loads = ["src", "plugins"].flatMap(installedSources).flatMap((file) => packagesOf(readFileSync(join(ROOT, file), "utf8")).map((name) => ({ file, name })));
  assert.ok(loads.some(({ name }) => name === "yaml"), "the reading finds the packages that are there");
  assert.deepEqual(loads.filter(({ name }) => !installed.has(name)).map(({ file, name }) => `${file} loads ${name}`), []);
});
