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

// eslint-disable-next-line unicorn/no-useless-template-literals -- the split spelling keeps this fixture from holding the text the repository scanner reads as a real call or import, so the template is not useless
export const ghSpawn = `execFile${"Sync"}("g${"h"}", []);`;
