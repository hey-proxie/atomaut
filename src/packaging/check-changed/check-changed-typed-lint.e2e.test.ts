/**
 * END TO END (HEY-449): a changed file with the fault that turned #2922 red fails `check:changed`, whose own acts run this repository's lint configs over a repository of one source file.
 *
 * `node_modules` is a directory with one link for each package, never a link to this repository's: `check:changed` removes stale caches under `node_modules/.cache/eslint`, and through a link it
 * would remove this checkout's.
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { main } from "../../../scripts/check-changed/check-changed-program.ts";
import { runStages } from "../../../scripts/check-changed/check-stages.ts";
import { typedLintStage } from "../../../scripts/lint/typed-lint.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { gitOutput } from "../../lib/test-runs/check-stamp.ts";
import type { Manifest } from "./check-changed-typed-lint.types.ts";
import { capture } from "./check-stages-capture.test.support.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const TIMEOUT_MS = 120_000;
const COPIED = ["eslint.config.ts", "eslint.types.config.ts", "lint-rules-to-adopt.json", "blocking-calls.baseline.json", "test-spawns.baseline.json", "tsconfig.json", "tsconfig.lint.json"];

/** ESLint's config loader is to keep no transpile cache in TMPDIR, where this run's teardown refuses to find one left. */
function keepNoTranspileCache(): void {
  process.env.JITI_FS_CACHE = "false";
}

keepNoTranspileCache();

/** `src/options.ts` with `signature`, `asked` and `from` around the same body. */
const source = (signature: string, asked: string, from: string): string => `const DEFAULT_MINUTES = 5;

export function checked(${signature}: Partial<Record<"base" | "minutes", string>>): string {
  const asked = Number(${asked});
  return \`\${${from}} \${asked}\`;
}
`;

/** A repository on `main` with this repository's lint configs, a `typecheck` that passes, and one uncommitted `src/options.ts` that holds `text`. */
function repository(text: string): string {
  const root = temporaryDirectory("check-changed-typed-e2e-");
  gitOutput(root, ["init", "-q", "-b", "main"]);
  for (const file of COPIED) copyFileSync(join(REPO, file), join(root, file));
  const manifest = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as Manifest;
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ ...manifest, scripts: { ...manifest.scripts, typecheck: "exit 0" } }, null, 2)}\n`);
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  mkdirSync(join(root, "node_modules"));
  const packages = readdirSync(join(REPO, "node_modules")).filter((name) => name !== ".cache");
  for (const name of packages) symlinkSync(join(REPO, "node_modules", name), join(root, "node_modules", name));
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "options.ts"), text);
  return root;
}

test("end to end: a changed file with the fault of #2922 fails check:changed, in the typed lint alone", { timeout: TIMEOUT_MS }, async () => {
  const root = repository(source("{ base, minutes }", "minutes ?? DEFAULT_MINUTES", 'base ?? "origin/main"'));
  const { printed, answer } = await capture(() => main([], root));
  assert.equal(answer, 1, printed);
  assert.match(printed, /== lint:types == [^]*unicorn\/prefer-default-parameters/);
  assert.match(printed, /check:changed: FAILED: lint:types in /);
});

test("end to end: the same file with the default in the destructuring passes the typed lint", { timeout: TIMEOUT_MS }, async () => {
  const root = repository(source('{ base = "origin/main", minutes = DEFAULT_MINUTES }', "minutes", "base"));
  const { printed, answer } = await capture(() => runStages([typedLintStage({ root, changed: ["src/options.ts"], after: [] })]));
  assert.deepEqual(answer.stages.map(({ status }) => status), [0], printed);
});

test("end to end: a typed lint that is killed, as one out of memory is, has failed", { timeout: TIMEOUT_MS }, async () => {
  const root = temporaryDirectory("check-changed-typed-killed-");
  mkdirSync(join(root, "node_modules", "eslint", "bin"), { recursive: true });
  writeFileSync(join(root, "node_modules", "eslint", "package.json"), JSON.stringify({ name: "eslint" }));
  writeFileSync(join(root, "node_modules", "eslint", "bin", "eslint.js"), 'process.kill(process.pid, "SIGKILL");\n');
  writeFileSync(join(root, "eslint.config.ts"), "");
  const stage = typedLintStage({ root, changed: ["eslint.config.ts"], after: [] });
  const { answer } = await capture(() => runStages([stage]));
  assert.deepEqual(answer.stages.map(({ status }) => status), [1]);
});
