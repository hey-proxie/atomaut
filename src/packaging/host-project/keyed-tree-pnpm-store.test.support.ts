/** A pnpm-installed clone and a keyed tree beside it, for the two `keyed-tree-pnpm-store` files. */
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** pnpm's POSIX shim shape: `basedir` from `$0` as written, so a symlinked `.bin` resolves relative to the symlink's own directory. */
const SHIM = `#!/bin/sh
basedir=$(dirname "$0")
exec node "$basedir/../.pnpm/tool@1.0.0/node_modules/tool/cli.mjs" "$@"
`;

/**
 * A clone with one declared package `tool`, installed the way pnpm does: the store under `.pnpm`, a link to it, and a shim in `.bin`.
 *
 * @param root the clone's directory, which gets the store, the link and the shim
 */
export function pnpmClone(root: string) {
  const store = join(root, "node_modules/.pnpm/tool@1.0.0/node_modules/tool");
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, "cli.mjs"), `console.log("tool ran");\n`);
  symlinkSync(store, join(root, "node_modules/tool"));
  mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(root, "node_modules/.bin/tool"), SHIM);
  chmodSync(join(root, "node_modules/.bin/tool"), 0o755);
}

export function keyedTree(root: string) {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ devDependencies: { tool: "1.0.0" } }));
}
