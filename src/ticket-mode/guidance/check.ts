// @ts-check
/**
 * `atomaut guidance check`: what of a checkout's guidance a brief would not carry, and why.
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { ALL_BYTES, DOCUMENT_BYTES } from "./bounded.ts";
import { folderSourceOf } from "./folder-source.ts";
import { GUIDANCE_FOLDER } from "./git-source.ts";
import type { Checked, GuidanceSource, LeftOut, Part, Unused } from "./guidance.types.ts";
import { documentParts } from "./guidance-text.ts";

/**
 * Reads the guidance in the files at `root` as a brief would, with every label's decisions, and says each file's size and what is stale, conflicting, unreadable or left out.
 * @param root the checkout's folder
 * @param today today, `YYYY-MM-DD`
 */
export async function checkGuidance(root: string, today: string): Promise<Checked> {
  const source = await folderSourceOf(root);
  if (await isLinked(root)) return { lines: [`${GUIDANCE_FOLDER} in ${root} is a symbolic link: no run reads through it.`], isSound: false };
  if (source === null) return { lines: [`No ${GUIDANCE_FOLDER}/ folder in ${root}: nothing to check.`], isSound: true };
  return checkedOf(source, await documentParts({ source, left: ALL_BYTES }, { today, labels: null }));
}

/** Whether the guidance folder of `root` is a symbolic link. */
async function isLinked(root: string): Promise<boolean> {
  const held = await attemptAsync(() => lstat(join(root, GUIDANCE_FOLDER)));
  return held.ok && held.value.isSymbolicLink();
}

/** What the `parts` come to in lines, after the `files` that were read. PURE. */
function checkedOf({ files }: GuidanceSource, parts: readonly Part[]): Checked {
  const problems = problemsIn(parts);
  const isSound = problems.length === 0;
  const verdict = isSound ? "Nothing is stale, conflicting, unreadable or over a limit." : `A brief takes at most ${DOCUMENT_BYTES} bytes of each document (the decisions count as one) and ${ALL_BYTES} in all.`;
  const lines = [...files.map(({ path, bytes }) => `${path}  ${bytes} bytes`), ...problems, verdict,
    "These are the checkout's files. Briefs read origin's default branch, as last fetched: commit and push a change for runs to see it."];
  return { lines, isSound };
}

/** A line for each file the `parts` do not use, and for each they cut. PURE. */
const problemsIn = (parts: readonly Part[]): string[] => [
  ...parts.flatMap((part) => part.unused).map((found) => unusedLine(found)),
  ...parts.flatMap((part) => part.leftOut ?? []).map((found) => leftOutLine(found)),
];

const unusedLine = ({ path, why }: Unused): string => `Not used: ${path}: ${why}`;

const leftOutLine = ({ path, names }: LeftOut): string => `Left out of a brief, from ${path}: ${names.join(", ")}`;
