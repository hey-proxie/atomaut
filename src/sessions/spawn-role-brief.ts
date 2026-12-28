/**
 * a11ign/agent-org#828 (Phase 1b of a11ign/a11ign#4505, CAPABILITY ONLY): WHICH ROLE BRIEF A SPAWNED SEAT IS SENT TO READ.
 *
 * A spawned seat knows nothing, so its first message carries one sentence that sends it to a role brief. The sentence lives here, beside
 * the one list of briefs a spawned seat may be sent to: the default is the engineer's, and an order that carries a `briefRole` asks for another.
 *
 * AN UNKNOWN ROLE IS REFUSED BY NAME, never defaulted to the engineer's: a seat briefed for the wrong role is told the wrong
 * resource rules, and the list is a rule rather than a path test (`"../engineer"` is not a role).
 */
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { HOME_SETTINGS } from "../project/project-config.ts";
import { roleBriefPath } from "../project/project-roles.ts";

/** The briefs a spawned seat can be sent to, by role name (the brief is `<role>.md` in the project's roles directory). */
export const SPAWN_BRIEF_ROLES: readonly string[] = Object.freeze(["engineer", "orchestrator", "ceo"]);

/** What each role's brief holds, as the sentence says it. */
const BRIEF_CONTENTS: Readonly<Record<string, string>> = Object.freeze({
  engineer: "the resource ban, the acceptance standard and the habits every engineer is held to",
  orchestrator: "what the role owns, the judgements that cannot be delegated and the habits every orchestrator is held to",
  ceo: "what the role owns, how it decides and the standing rules it enforces",
});

/**
 * THE BRIEF IS NAMED BY ITS ABSOLUTE PATH IN THE HOME PROJECT, NEVER RELATIVE TO THE WORKTREE (#850, chairman a11ign#4957 cause 1).
 * A spawned seat starts in a worktree of whichever repository its row is in, and an atomaut one holds no `.agent-org/roles`, so
 * a relative path sent the seat to a stray copy in a sibling worktree or to none, and it never learned that opening its pull
 * request was its job. A relative `brief` is resolved against the home project's settings root HERE (its checkout unless the host keeps them apart, HEY-2), so no caller can send one.
 */
const absoluteBrief = (brief: string) => (isAbsolute(brief) ? brief : join(HOME_SETTINGS, brief));

const sentenceFor = (role: string, brief: string) =>
  `Before you start, read \`${absoluteBrief(brief)}\`: ${BRIEF_CONTENTS[role]}. Nothing else tells you them.`;

/**
 * The engineer's sentence for a brief path the caller already holds, made absolute; no file is read.
 * @param brief the engineer's brief path, relative or absolute
 */
export const engineerBriefSentence = (brief: string): string => sentenceFor("engineer", brief);

/**
 * The sentence that sends a spawned seat to `role`'s brief.
 * @param role one of {@link SPAWN_BRIEF_ROLES}; anything else throws, naming it and the list
 * @param root the project root the brief is looked up under; a parameter so a test can hand it a fixture
 * @throws when `role` is not in the list, or its brief file does not exist (the path is named)
 */
export function briefRoleSentence(role: string = "engineer", root?: string): string {
  if (!SPAWN_BRIEF_ROLES.includes(role)) {
    throw new Error(`briefRole ${JSON.stringify(role)} is not a role a spawned seat can be briefed as (allowed: ${SPAWN_BRIEF_ROLES.join(", ")})`);
  }
  const brief = roleBriefPath(`${role}.md`, root);
  if (!existsSync(brief.absolute)) {
    throw new Error(`briefRole ${JSON.stringify(role)} has no brief file: ${brief.absolute} does not exist`);
  }
  return sentenceFor(role, brief.absolute);
}
