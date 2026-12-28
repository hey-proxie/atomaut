// @ts-check
/**
 * `review-blocked.json` (HEY-275): what a reviewer that cannot give a verdict writes at the top of its checkout, read for the board
 *
 * On a11ign/control#210 a reviewer whose sandbox stopped the acceptance gave no verdict and tried to say why on a GitHub issue, in a repository with issues disabled, so nobody was told and the board started another. The file is the
 * board's to read. IT IS A REVIEWER'S WORDS, AND A PULL REQUEST CAN COMMIT ONE: the head it names must be the full commit under review, which no commit can hold of itself, and a link or an oversized file is not read.
 */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { BlockedRead, ReviewFault } from "../../src/plugins/contracts/reviewer.types.ts";
import type { BlockedFileWrite } from "./blocked-file.types.ts";

/** The file's name, at the top of the review checkout. */
export const BLOCKED_FILE = "review-blocked.json";

/** The most bytes a file may hold and still be read: a command and two sentences take far less. */
const MAX_BYTES = 64 * 1024;

const FAULTS: readonly ReviewFault[] = ["acceptance", "environment"];

const isFault = (value: unknown): value is ReviewFault => (FAULTS as readonly unknown[]).includes(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const unusable = (why: string): BlockedRead => ({ unusable: `${BLOCKED_FILE} ${why}` });

/**
 * What the file in a checkout says of a review of one commit, or null when there is none or it is of another commit.
 *
 * @param tree the review checkout
 * @param head the full commit under review
 */
export function blockedFileIn(tree: string, head: string): BlockedRead | null {
  try {
    return readBlock(join(tree, BLOCKED_FILE), head);
  } catch (error) {
    return unusable(`cannot be read: ${Error.isError(error) ? error.message : String(error)}`);
  }
}

/** {@link blockedFileIn} for the file at `path`, and the commit `head`. THROWS when it cannot be read. */
function readBlock(path: string, head: string): BlockedRead | null {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return null;
  if (!stat.isFile()) return unusable("is not a plain file");
  if (stat.size > MAX_BYTES) return unusable(`is over ${MAX_BYTES} bytes`);
  return blockIn(readFileSync(path, "utf8"), { head, at: stat.mtimeMs });
}

/** What the `text` of a file written at `at` says of the review of `head`. PURE. */
function blockIn(text: string, { head, at }: BlockedFileWrite): BlockedRead | null {
  const data = objectIn(text);
  if (data === null) return unusable("is not a JSON object");
  if (!isText(data.head)) return unusable("names no `head`");
  if (data.head !== head) return null;
  if (!isFault(data.fault)) return unusable(`has a \`fault\` that is not ${FAULTS.map((fault) => `\`${fault}\``).join(" or ")}`);
  if (!isText(data.command)) return unusable("names no `command`");
  if (!isText(data.reason)) return unusable("gives no `reason`");
  return { fault: data.fault, command: data.command, reason: data.reason, at };
}

/** The JSON object `text` holds, or null when it holds none. PURE. */
function objectIn(text: string): Readonly<Record<string, unknown>> | null {
  try {
    const data: unknown = JSON.parse(text);
    return typeof data === "object" && data !== null && !Array.isArray(data) ? data as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
