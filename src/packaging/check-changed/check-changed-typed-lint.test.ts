/**
 * THE `lint:types` STAGE OF `check:changed` (HEY-449): which files it lints, with what, and that it starts no program when there is none. That it fails a run on a typed report is in
 * `check-changed-typed-lint.e2e.test.ts`, and that it lints with CI's config is in `ci-workflow/ci-lint-commands.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { eslintEntryOf } from "../../../scripts/lint-cache.ts";
import { describeTypedLint, typedLintCommand, typedLintFiles, typedLintStage } from "../../../scripts/typed-lint.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Manifest } from "./check-changed-typed-lint.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));

const COVERED = ["src/a.ts", "src/deep/er/b.mts", "plugins/p/c.cts", "scripts/d.ts", "ui/src/e.tsx", "eslint.config.ts"];
const NOT_COVERED = ["README.md", "package.json", "other/a.ts", "eslint.types.config.ts", "ui/src/f.astro", "src/g.mjs", "docs/src/h.ts"];

/** A checkout holding an empty file at each of `paths`. */
function checkout(paths: readonly string[]): string {
  const root = temporaryDirectory("check-changed-typed-");
  for (const path of paths) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), "");
  }
  return root;
}

test("the typed lint takes the changed files the typed run covers, and passes over one the change removed", () => {
  const root = checkout([...COVERED, ...NOT_COVERED]);
  assert.deepEqual(typedLintFiles(root, [...COVERED, ...NOT_COVERED, "src/removed.ts"]), COVERED);
});

test("every path the `lint:types` script names holds files the stage takes", () => {
  const script = (JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as Manifest).scripts["lint:types"];
  const targets = script.slice(script.indexOf(" src ") + 1).split(" ");
  const files = targets.map((target) => (target.endsWith(".ts") ? target : `${target}/x.ts`));
  assert.ok(files.length > 1, script);
  assert.deepEqual(typedLintFiles(checkout(files), files), files);
});

test("the typed lint runs this checkout's ESLint with the typed config, no cache, and the files", () => {
  const { command, args, cwd } = typedLintCommand(REPO, ["src/a.ts", "scripts/b.ts"], {});
  assert.equal(command, process.execPath);
  assert.equal(cwd, REPO);
  assert.deepEqual(args, [eslintEntryOf(REPO), "--no-config-lookup", "--config", "eslint.types.config.ts", "--concurrency", "off", "--no-warn-ignored", "--no-error-on-unmatched-pattern", "src/a.ts", "scripts/b.ts"]);
});

test("the typed lint states its heap before the caller's NODE_OPTIONS, which wins, and says it is a single run", () => {
  assert.deepEqual(typedLintCommand(REPO, [], { PATH: "p" }).env, { PATH: "p", TSESTREE_SINGLE_RUN: "true", NODE_OPTIONS: "--max-old-space-size=4096" });
  assert.equal(typedLintCommand(REPO, [], { NODE_OPTIONS: "--max-old-space-size=6144" }).env?.NODE_OPTIONS, "--max-old-space-size=4096 --max-old-space-size=6144");
});

test("with no file to lint the stage passes and starts no program, in a checkout that has no ESLint to start", () => {
  const stage = typedLintStage({ root: checkout(["README.md"]), changed: ["README.md"], after: ["typecheck"] });
  assert.equal(stage.kind, "inline");
  assert.equal(stage.kind === "inline" && stage.run(-1), 0);
});

test("the plan's line counts the files, and says when CI checks more than them", () => {
  const root = checkout(["src/a.ts", "src/b.ts"]);
  assert.equal(describeTypedLint(root, ["src/a.ts"]), "lint:types: 1 changed file");
  assert.equal(describeTypedLint(root, ["src/a.ts", "src/b.ts"]), "lint:types: 2 changed files");
  for (const input of ["eslint.config.ts", "eslint.types.config.ts", "tsconfig.json", "tsconfig.lint.json", "ui/tsconfig.json", "package.json", "pnpm-lock.yaml"]) {
    assert.match(describeTypedLint(root, [input]), /CI lints the whole tree with them/, input);
  }
});
