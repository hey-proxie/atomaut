/** Pointing what still names the old checkout, the launcher and the host file's `tool`, at the installed link. */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";

import { hasTicketOnlyShape } from "../../../ticket-mode/settings/ticket-only-shape.ts";
import { writeAtomic } from "../../write-atomic.ts";
import type { CheckoutSeams, FileRewrite } from "./leave-checkout.types.ts";

/**
 * Point the launcher in `binDir` and the `tool` of the host file at `hostPath`, which name the checkout `oldRoot` this process runs from, at `entry`. From a version folder there is nothing to do: install.sh
 * wrote the launcher already. Nor on an org host, one that declares a project: its `tool` is left as it is here, and the host file's migration 3 points it at the link (HEY-400). @returns one line per file rewritten
 */
export function leaveCheckout({ oldRoot, entry, binDir, hostPath }: CheckoutSeams): string[] {
  const lines: string[] = [];
  const launcher = join(binDir, "atomaut");
  if (didRewriteFile({ path: launcher, oldRoot, entry, modeOf: (path) => (existsSync(path) ? statSync(path).mode & 0o777 : 0o755) })) lines.push(`pointed ${launcher} at ${entry}`);
  if (didRewriteHostTool(hostPath, oldRoot, entry)) lines.push(`set the host file's tool to ${entry} (${hostPath})`);
  return lines;
}

/**
 * Whether the host file is an org host's: one that reads and is not ticket-only (`hasTicketOnlyShape`), whose `tool` the unit migration leaves as it is. A file that cannot be read or parsed is not.
 * @param hostPath the host file's path
 */
export function isOrgHost(hostPath: string): boolean {
  try {
    return !hasTicketOnlyShape(JSON.parse(readFileSync(hostPath, "utf8")));
  } catch {
    return false;
  }
}

/**
 * Replace `oldRoot` with `entry` in the file at `path`, keeping its mode. False when there is no such file or it does not name `oldRoot`.
 * @param input the file and the names to rewrite
 * @param input.path the file to rewrite
 * @param input.oldRoot the checkout path the file names
 * @param input.entry the path to name instead
 * @param input.modeOf the mode the file is written with, given its path
 */
function didRewriteFile({ path, oldRoot, entry, modeOf }: FileRewrite): boolean {
  if (!existsSync(path)) return false;
  const text = readFileSync(path, "utf8");
  const next = pointAt(text, oldRoot, entry);
  if (next === text) return false;
  writeAtomic(path, next, modeOf(path));
  return true;
}

/** Replace each spelling of `oldRoot` (as given, and real-pathed) in `text` with `entry`. */
function pointAt(text: string, oldRoot: string, entry: string): string {
  let rewritten = text;
  for (const spelling of spellingsOf(oldRoot)) rewritten = rewritten.replaceAll(spelling, () => entry);
  return rewritten;
}

/**
 * The spellings of a checkout's path that the file may name: as given, and as the real path when the checkout still exists.
 * An old checkout that is gone is named by the spelling the file has, so only that one is tried.
 * @param root the checkout's path, as the file names it
 */
function spellingsOf(root: string): Set<string> {
  try {
    return new Set([root, realpathSync(root)]);
  } catch {
    return new Set([root]);
  }
}

const quoted = (value: string): string => JSON.stringify(value);

/**
 * The host file's top-level `"tool": "<oldRoot>"`, set to `entry` in the text as it is written (the file's formatting is kept). False when the file names another tool or none.
 * @param hostPath the host file's path
 * @param oldRoot the checkout path the file's tool names
 * @param entry the path to name instead
 */
function didRewriteHostTool(hostPath: string, oldRoot: string, entry: string): boolean {
  if (!existsSync(hostPath)) return false;
  const text = readFileSync(hostPath, "utf8");
  const oldKey = RegExp.escape(quoted(oldRoot));
  const next = text.replace(new RegExp(String.raw`("tool"\s*:\s*)${oldKey}`), (_match, prefix: string) => `${prefix}${quoted(entry)}`);
  if (next === text) return false;
  writeAtomic(hostPath, next, statSync(hostPath).mode & 0o777);
  return true;
}
