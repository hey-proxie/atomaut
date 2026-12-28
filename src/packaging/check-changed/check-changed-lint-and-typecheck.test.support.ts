/** What `check-changed-lint-and-typecheck.test.ts` and `check-changed-lint-and-typecheck.e2e.test.ts` both use. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Tree } from "./check-changed-checkout.test.support.types.ts";

export const configWith = (rule: string): string => `export default [{ files: ["**/*.ts"], rules: { "no-debugger": ${JSON.stringify(rule)} } }];\n`;

/**
 * A project whose only lint input is `eslint.config.ts`, and one file that fails `no-debugger` when the rule is on.
 *
 * @param config the text of the `eslint.config.ts` the project lints with
 */
export function lintProject(config: string): string {
  const root = temporaryDirectory("check-changed-lint-");
  write(root, {
    "eslint.config.ts": config,
    "package.json": JSON.stringify({ name: "fixture", type: "module", devDependencies: { "eslint-plugin-fake": "1.0.0", "left-pad": "1.0.0" } }),
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    "node_modules/eslint-plugin-fake/package.json": JSON.stringify({ name: "eslint-plugin-fake", version: "1.0.0" }),
    "src/a.ts": "debugger;\n",
  });
  return root;
}

export function write(root: string, files: Tree): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
