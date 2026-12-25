/**
 * The fixtures the `update-primary` tests share: a primary checkout that builds, and a temporary directory that is removed after the test's steps.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Makes `root` a primary that builds: a `.git` directory and a root `package.json` declaring `scripts.build`. A checkout without one is moved and not built (HEY-224). */
export const buildablePrimary = (root: string) => {
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { build: "true" } }));
};

/** Runs `body` with a fresh directory made from `prefix`, and removes it. */
export function inTemporaryDirectory(prefix: string, body: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
