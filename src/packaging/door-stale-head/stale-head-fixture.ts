/**
 * The commits, diffs and checkout folder `door-refuses-stale-head.e2e.test.ts` runs the verdict door against. Nothing here starts a program.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { DiffShape } from "./stale-head-fixture.types.ts";

/** #3623's shape: the head a reviewer read, the head after the author pushed more work, and a head that is the first plus a merge of `main`. */
export const REVIEWED = "61389c15aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const MOVED_ON = "0af5fe4abbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
export const REVIEWED_PLUS_MAIN = "9c2e77d1cccccccccccccccccccccccccccccccc";

const diffOf = ({ hunkStart, index, added }: DiffShape): string =>
  [
    "diff --git a/src/x.mjs b/src/x.mjs", `index ${index} 100644`, "--- a/src/x.mjs", "+++ b/src/x.mjs",
    `@@ -${hunkStart},3 +${hunkStart},${3 + added.length} @@`,
    " one",
    ...added.map((line) => `+${line}`),
    " three",
    " four",
    "",
  ].join("\n");

export const DIFFS: Record<string, string> = {
  [REVIEWED]: diffOf({ hunkStart: 1, index: "1111111..2222222", added: ["two"] }),
  [MOVED_ON]: diffOf({ hunkStart: 1, index: "1111111..3333333", added: ["two", "five"] }),
  [REVIEWED_PLUS_MAIN]: diffOf({ hunkStart: 41, index: "aaaaaaa..bbbbbbb", added: ["two"] }),
};

/**
 * Makes `folder` a checkout at `commit`, as far as `git rev-parse HEAD` reads one, or a bare folder when `commit` is null.
 *
 * @param folder the folder to make
 * @param commit the full commit its `HEAD` holds, or null for no checkout
 */
export function writeCheckout(folder: string, commit: string | null): void {
  mkdirSync(folder);
  if (commit === null) return;
  for (const part of [".git/objects", ".git/refs"]) mkdirSync(join(folder, part), { recursive: true });
  writeFileSync(join(folder, ".git", "HEAD"), `${commit}\n`);
}
