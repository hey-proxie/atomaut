// @ts-check
/** The next names of a directory after the cursor, read from a stream and no further. */

import { opendir } from "node:fs/promises";

import type { NameReadOptions,NamesRead, NamesReadOptions } from "./directory-cursor.types.ts";

/**
 * The next `take` names of `root` after the first `skip`, read from a stream and no further, and whether the directory ended inside them.
 * The cursor moves on because tmpfs lists the newest first, and a sweep that always began at the front would look only at the entries it must leave for ever.
 * @param root the directory the sweep takes entries of
 * @param skip how many names the cursor has passed
 * @param take how many names to read
 */
export async function namesFrom(root: string, skip: number, take: number): Promise<NamesRead> {
  await using stream = await opendir(root);
  return await readNames({ stream, skip, take });
}

async function readNames({ stream, skip, take }: NamesReadOptions): Promise<NamesRead> {
  const names: string[] = [];
  for (let seen = 0; seen < skip + take; seen++) {
    if (await didReadNameInto({ stream, names, keep: seen >= skip })) return { names, ended: true };
  }
  return { names, ended: false };
}

async function didReadNameInto({ stream, names, keep }: NameReadOptions): Promise<boolean> {
  const entry = await stream.read();
  if (entry === null) return true;
  if (keep) names.push(entry.name);
  return false;
}
