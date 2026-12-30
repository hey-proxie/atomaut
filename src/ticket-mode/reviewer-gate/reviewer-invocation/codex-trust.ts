/**
 * The refusal when herdr would not start a reviewer, with codex's trust note when that is the cause (#3264).
 *
 * @module
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { herdrReason,herdrStartRefusal } from "../../../agents/herdr-agents.ts";
import { reviewerInstance } from "../../../review/review-attribution/reviewer-instance.ts";
import { reviewCloneOf } from "../review-tree/review-checkout.ts";
import type { CodexConfigRead } from "../reviewer-invocation.types.ts";

/**
 * The refusal when herdr would not start the agent, with codex's trust note when that is the cause.
 * @param session the session herdr would not start
 * @param error herdr's error for the start
 * @param codexConfig reads the codex config's text, or null when it cannot be read
 */
export const startRefusal = (session: string, error: unknown, codexConfig?: CodexConfigRead): string => `${herdrStartRefusal(session, error)}${codexTrustNote(session, error, codexConfig)}`;

/** Where codex reads its trust entries: `$CODEX_HOME/config.toml`, else `~/.codex/config.toml`. */
const codexConfigPath = () => join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "config.toml");

/**
 * WHAT A KEYED REVIEWER'S START REFUSAL IS MISSING when the cause is codex's trust (#3264). herdr answers `agent_not_ready ... is blocked during
 * startup` for a codex that is waiting to be told it may work in a directory, and says nothing of the directory or the file. A worktree resolves
 * its trust to the CLONE's root, so every new keyed clone needs its own entry in the reviewer's codex config; measured on `screenreader-worker#2`,
 * 45 consecutive ticks said `nowhere to go` for 92 minutes before anybody added it. The note is added ONLY when the refusal says it was blocked
 * during startup AND the config has no trusted entry for the clone, so a refusal for any other reason, and a clone that is trusted, read as before.
 * THE PRIMARY'S INSTANCE GETS NONE BECAUSE IT HAS NO DECLARED CLONE ({@link reviewCloneOf} refuses key `""`), not because of a check of its own.
 * The tick does not write the config: it is the reviewer's own authority, and an entry added by a tick is a permission nobody granted.
 * @param session the session whose start herdr refused
 * @param error herdr's error, whose reason decides whether the note applies
 *   @param [read] the config's text, a seam for a test
 * @returns the sentence to append to the refusal, or `""`
 */
function codexTrustNote(session: string, error: unknown, read: CodexConfigRead = readCodexConfig): string {
  const instance = reviewerInstance(session);
  if (instance === null || !/blocked during startup/i.test(herdrReason(error, Number.MAX_SAFE_INTEGER))) return "";
  const cloned = reviewCloneOf(instance.key);
  if ("refusal" in cloned) return "";
  const config = read();
  if (config !== null && doesCodexTrust(config, cloned.clone)) return "";
  return ` -- codex does not trust \`${cloned.clone}\` yet (${config === null ? `${codexConfigPath()} could not be read` : `${codexConfigPath()} has no trusted entry for it`}): add `
    + `\`[projects."${cloned.clone}"]\` with \`trust_level = "trusted"\` to that file (a worktree resolves trust to the clone's root)`;
}

/**
 * Does `config` hold a `[projects."<dir>"]` table with `trust_level = "trusted"`? Read line by line, because a table's key is a quoted path and
 * the file has no parser here: a header opens the table, any other header closes it, and only a `trust_level` INSIDE it counts.
 * @param config the codex config's text
 * @param directory the clone's path, whose table is looked for
 */
function doesCodexTrust(config: string, directory: string): boolean {
  let table: string | null = null;
  const lines = config.split("\n").map((raw) => raw.trim());
  for (const line of lines) {
    table = tableOf(line, table);
    if (table === directory && /^trust_level\s*=\s*["']trusted["']/.test(line)) return true;
  }
  return false;
}

function tableOf(line: string, table: string | null): string | null {
  const header = /^\[projects\.(?:"([^"]*)"|'([^']*)')\]\s*(?:#.*)?$/.exec(line);
  if (header !== null) return header[1] ?? header[2] ?? null;
  return line.startsWith("[") ? null : table;
}

/** The codex config's text, or `null` when it cannot be read (absent is not the same as unreadable, and a note must not claim the first of the second). */
function readCodexConfig() {
  try {
    return readFileSync(codexConfigPath(), "utf8");
  } catch {
    return null;
  }
}
