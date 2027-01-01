/** Test support: a small repository with one of each thing the audit reads, in a temporary directory that borrows this checkout's installed packages. */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Enforcer, Entry } from "./audit.types.ts";

const PACKAGES = fileURLToPath(new URL("../../../node_modules", import.meta.url));

const CONFIG = `export default [{ rules: { "no-debugger": "error", "no-var": "warn", "no-eval": "off" } }];`;

const WORKFLOW = `on: [push, pull_request]
jobs:
  lint:
    steps:
      - run: pnpm run lint
  suite:
    steps:
      - run: node_modules/.bin/rstest run --config rstest.config.ts
  extra:
    steps:
      - run: pnpm run extra
  soft:
    steps:
      - run: pnpm run soft || true
  strict:
    continue-on-error: false
    steps:
      - run: pnpm run strict
  drafts:
    if: github.event_name == 'pull_request'
    steps:
      - run: pnpm run drafts
  unread:
    steps:
      - run: pnpm run unread
  gate:
    needs: [lint, suite, soft, strict, drafts, unread]
    if: always()
    steps:
      - run: test "\${{ needs.lint.result }} \${{ needs.suite.result }} \${{ needs.soft.result }} \${{ needs.drafts.result }} \${{ needs.strict.result }}" = "success success success success success"
`;

const TESTS = `import { writeFileSync } from "node:fs";
import { describe, test } from "node:test";
writeFileSync(new URL("ran", import.meta.url), "the audit ran a test");
test("holds", () => {});
test.skip("left out", () => {});
test("turned off", { skip: true }, () => {});
test("on some hosts", { skip: process.platform === "win32" }, () => {});
const options = { skip: true };
test("options elsewhere", options, () => {});
test("options spread", { ...options }, () => {});
test("only timed", { timeout: 5 }, () => {});
test("skips itself", (context) => { context.skip(); });
if (process.env.SOMETIMES) test("registered sometimes", () => {});
process.env.SOMETIMES && test("registered by a short circuit", () => {});
test("skips itself by name", ({ skip }) => { skip(); });
describe.skip("a suite left out", () => { test("inside it", () => {}); });
`;

/** The fixture's files. `.git` makes it a checkout of its own: the command takes the nearest one for the repository, and the temporary folder may lie inside one. */
const FILES: Record<string, string> = {
  ".git": "gitdir: elsewhere",
  "package.json": `{ "type": "module" }`,
  "eslint.config.js": CONFIG,
  ".github/workflows/ci.yml": WORKFLOW,
  "rstest.config.ts": `export default { coverage: { include: ["other/**"] }, include: ["src/**/*.test.ts"], exclude: ["src/excluded/**"] };`,
  "src/a.test.ts": TESTS,
  "other/b.test.ts": TESTS,
  "src/excluded/c.test.ts": TESTS,
};

/**
 * An entry that quotes the rule of the same name, as {@link fixtureRepository} writes it.
 * @param id the entry's id, and the word its rule ends with
 * @param enforcer what is said to hold it
 */
export const entryFor = (id: string, enforcer: Enforcer): Entry => ({ id, source: "AGENTS.md", quote: ruleFor(id), enforcer });

export const ruleFor = (id: string): string => `Always hold ${id}.`;

/**
 * A repository whose AGENTS.md has one rule for each entry, with those entries as its register.
 * @param entries the register's entries
 * @param more further files, by their paths
 */
export function fixtureRepository(entries: readonly Entry[], more: Record<string, string> = {}): string {
  const register = { requiredCheck: { workflow: ".github/workflows/ci.yml", job: "gate" }, entries };
  const files = {
    ...FILES,
    "AGENTS.md": entries.map(({ id }) => `- ${ruleFor(id)}`).join("\n"),
    "instruction-enforcement.json": JSON.stringify(register),
    ...more,
  };
  return directoryHolding(files);
}

/** A temporary directory holding `files`, with this checkout's packages linked in. */
function directoryHolding(files: Record<string, string>): string {
  const root = temporaryDirectory("instruction-audit-");
  for (const [path, content] of Object.entries(files)) writeAt(join(root, path), content);
  symlinkSync(PACKAGES, join(root, "node_modules"));
  return root;
}

function writeAt(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
