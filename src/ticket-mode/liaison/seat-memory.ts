/**
 * What a liaison seat keeps across starts: its last conversation, which a new start continues, and the style note in its folder, which Claude Code
 * reads at every start (2026-12-17: after each update the seat started a new conversation and had forgotten the last one, and its replies did not
 * sound like a person).
 * @module
 */
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { ParsedHost } from "./index.types.ts";
import type { TicketsWithStyle } from "./seat-memory.types.ts";

/** The file in the seat's folder Claude Code reads at every start, which carries the style note. */
export const STYLE_NOTE_FILE = "CLAUDE.md";

/** A skill name as a host file may give it: letters, digits, `-`, `_` and a plugin's `:`. */
const SKILL_NAME = /^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/;

/**
 * `--continue` when the seat's folder has a conversation to continue, so a restart picks up where the last one stopped; none for a first start,
 * which `--continue` would end with "no conversation found".
 * @param folder the seat's working folder
 * @param environment the environment, for `CLAUDE_CONFIG_DIR`
 */
export function continueFlags(folder: string, environment: Readonly<Record<string, string | undefined>> = process.env): string[] {
  const conversations = conversationsOf(folder, environment);
  const any = existsSync(conversations) && readdirSync(conversations).some((name) => name.endsWith(".jsonl"));
  return any ? ["--continue"] : [];
}

/**
 * Claude Code's folder of conversations for a working folder: every character but a letter or digit becomes `-`, under the config folder's `projects`.
 * @param folder the seat's working folder
 * @param environment the environment, for `CLAUDE_CONFIG_DIR`
 */
export function conversationsOf(folder: string, environment: Readonly<Record<string, string | undefined>> = process.env): string {
  const config = environment.CLAUDE_CONFIG_DIR === undefined || environment.CLAUDE_CONFIG_DIR === "" ? join(homedir(), ".claude") : environment.CLAUDE_CONFIG_DIR;
  return join(config, "projects", folder.replaceAll(/[^a-zA-Z0-9]/g, "-"));
}

/**
 * Write the style note into the seat's folder when the host names a style skill, and remove it when it names none.
 * @param folder the seat's working folder
 * @param host the parsed host file, or null when it could not be read
 */
export function keepStyleNote(folder: string, host: ParsedHost | null): void {
  const skill = styleSkillOf(host);
  const file = join(folder, STYLE_NOTE_FILE);
  if (skill === null) rmSync(file, { force: true });
  else writeFileSync(file, styleNote(skill));
}

/**
 * The style note for `skill`: use it for every reply, chat and spoken included, as the seat itself and not in the person's name.
 * @param skill the skill's name
 */
export function styleNote(skill: string): string {
  return ["# How you speak and write", "",
    `The person wants every reply you give them, spoken or written, in the style of the \`${skill}\` skill. Load it with the Skill tool before your first reply.`,
    "Apply its sentence rules, its grammar rules and its list of things never to use to everything you say, chat and spoken replies included, even where its description says it is for documents only.",
    "Speak as yourself, not as the person: what it says about writing in their voice is for documents written in their name.", ""].join("\n");
}

/**
 * The skill `tickets.liaison.styleSkill` names for how the seat speaks and writes, or null when it names none or not a skill name.
 * @param host the parsed host file, or null when it could not be read
 */
export function styleSkillOf(host: ParsedHost | null): string | null {
  const skill = (host?.tickets as TicketsWithStyle | undefined)?.liaison?.styleSkill;
  return typeof skill === "string" && SKILL_NAME.test(skill) ? skill : null;
}
