import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { PackageFiles, PathCheck } from "./readme-pages.types.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const GUIDE = "docs/guide";
const README_MAX_LINES = 150;
const TASK_PAGES = ["install", "onboard", "services", "ticket-mode", "plugins", "troubleshooting"].map((name) => `${GUIDE}/${name}.md`);
/** Every guide page, spelled out: check:changed selects a test that names a changed file's path, and selects none for a docs/ file a test only lists (scripts/rstest/select-tests.ts). */
const GUIDE_PAGES = [
  "docs/guide/install.md", "docs/guide/onboard.md", "docs/guide/services.md", "docs/guide/ticket-mode.md", "docs/guide/configuration.md",
  "docs/guide/plugins.md", "docs/guide/other-machines.md", "docs/guide/troubleshooting.md", "docs/guide/development.md", "docs/guide/voice-cut-over.md", "docs/guide/monitoring.md",
  "docs/guide/elastic-commands.md", "docs/guide/evaluation.md", "docs/guide/instruction-audit.md", "docs/guide/project-guidance.md",
  "docs/guide/improvements.md", "docs/guide/skill-cost.md", "docs/guide/triage.md",
];
/** The files npm puts in every package, listed in `files` or not. */
const ALWAYS_SHIPPED = ["package.json", "README.md", "LICENSE"];

const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/**
 * Each relative link of a file that names no file or folder, as `<file>: <target>`.
 * @param file the page's path, from the repository root
 * @param markdown the page's text
 * @param isPresent whether a path names a file or folder
 */
function brokenLinks(file: string, markdown: string, isPresent: PathCheck): string[] {
  return relativeLinkTargets(markdown)
    .filter((target) => !isPresent(join(dirname(file), target)))
    .map((target) => `${file}: ${target}`);
}

/**
 * The targets of a page's relative markdown links, without their `#anchor`: web, mail and in-page links are not files.
 * @param markdown the text of the page
 */
function relativeLinkTargets(markdown: string): string[] {
  const targets = markdown.matchAll(/\]\(([^)\s]+)\)/g).map(([, target = ""]) => target).toArray();
  return targets.filter((target) => !/^(?:[a-z]+:|#)/.test(target)).map((target) => target.split("#", 1)[0] ?? "");
}

/**
 * The paths the package ships, as prefixes: what npm always includes, and `package.json`'s `files`, where an entry ships itself and everything under it. Its `!` entries only drop test files, which no README links to.
 * @param packageJson the text of `package.json`
 */
const shippedPrefixes = (packageJson: string): string[] =>
  [...ALWAYS_SHIPPED, ...(JSON.parse(packageJson) as PackageFiles).files.filter((entry) => !entry.startsWith("!"))];

/**
 * Each link target the package does not ship: a README installed into a project's `node_modules` would link to nothing there.
 * @param targets the link targets to check
 * @param shipped the prefixes the package ships, from `shippedPrefixes`
 */
function unshippedTargets(targets: readonly string[], shipped: readonly string[]): string[] {
  return targets.filter((target) => shipped.every((entry) => !(target === entry || target.startsWith(`${entry}/`))));
}

const guidePagesOnDisk = (): string[] => readdirSync(join(ROOT, GUIDE)).filter((name) => name.endsWith(".md")).map((name) => `${GUIDE}/${name}`).toSorted(compareCodeUnits);

test(`the README is under ${README_MAX_LINES} lines and links to a page for each task`, () => {
  const readme = read("README.md");
  const lines = readme.split("\n").length;
  assert.ok(lines < README_MAX_LINES, `README.md is ${lines} lines`);
  const linked = new Set(relativeLinkTargets(readme));
  assert.deepEqual(TASK_PAGES.filter((page) => !linked.has(page)), [], "a task page the README does not link to");
});

test("the list of guide pages is the folder's pages, so a new page is named and its links are checked", () => {
  assert.deepEqual(guidePagesOnDisk(), [...GUIDE_PAGES].toSorted(compareCodeUnits));
});

const isPresent = (path: string): boolean => existsSync(join(ROOT, path));

test("every relative link in the README and the guide pages names a file that exists", () => {
  assert.deepEqual(["README.md", ...GUIDE_PAGES].flatMap((file) => brokenLinks(file, read(file), isPresent)), []);
});

test("every page the README links to is in the package, so an installed README's links resolve", () => {
  const shipped = shippedPrefixes(read("package.json"));
  const targets = relativeLinkTargets(read("README.md"));
  assert.deepEqual(unshippedTargets(targets, shipped), []);
});

test("a target is shipped by an entry that is it or a folder above it, and a `!` entry ships nothing", () => {
  const shipped = shippedPrefixes(JSON.stringify({ files: ["src", "!src/**/*.test.ts", "docs/guide", "README.md"] }));
  assert.deepEqual(unshippedTargets(["docs/guide/install.md", "README.md", "docs/guide-old.md", "docs/other.md"], shipped), ["docs/guide-old.md", "docs/other.md"]);
});

test("a link is resolved from the folder of the page it is on, and a web or in-page link is not a file", () => {
  const files = new Set(["src/a.ts", "docs/guide/b.md"]);
  const isPresent = (path: string): boolean => files.has(path);
  const page = "[a](../../src/a.ts) [b](b.md#part) [c](c.md) [web](https://example.com) [here](#top) [root](src/a.ts)";
  assert.deepEqual(brokenLinks("docs/guide/x.md", page, isPresent), ["docs/guide/x.md: c.md", "docs/guide/x.md: src/a.ts"]);
});
