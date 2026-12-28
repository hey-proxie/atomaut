/**
 * module: the fixtures that put code after a comment marker inside a string (HEY-81), shared by the two files that test `blank-comments.ts`'s readers. The calls are spelled in two
 * halves, so no scan of a file holding them reads them as its own.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../temporary-fixture.ts";

/** `code` between a string that opens a block comment for a reader that cannot tell, and the comment whose closer ends it. */
export const afterGlobString = (code: string): string => `const glob = "agent/*";\n${code}\n/* the closer */\n`;

/** A temporary tree holding `files`, and its root. */
export function tree(files: Record<string, string>): string {
  const root = temporaryDirectory("blank-comments-");
  for (const [path, text] of Object.entries(files)) write(join(root, path), text);
  return root;
}

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

const SPAWN = "execFileSync";
const PROGRAM = "gh";
/** The text of a call that spawns `gh`, whose parts are named apart so no scan of this file reads it as a call. */
export const ghSpawn = `${SPAWN}("${PROGRAM}", []);`;
/** The word before an import's path, named apart so no scan of a file that writes one in a fixture reads it as its own import. */
export const FROM = "from";
/** The word a bare import starts with, named apart for the same reason. */
export const IMPORT = "import";
