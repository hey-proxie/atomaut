import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { claudeTurns } from "../../accounts/token-audit/transcript-turns.ts";
import type { LastTurn } from "./index.types.ts";
import type { LiaisonContext } from "./seat-transcript.types.ts";

/**
 * How long the seat is seen idle before the board compacts it: two sweeps, so a seat between the replies of one conversation is not compacted under the
 * person, and a compaction lands while nobody is waiting rather than in front of their next message (2026-12-17: the board compacted it before a spoken order, and the person heard nothing for most of a minute).
 */
export const LIAISON_IDLE_BEFORE_COMPACT_MS = 2 * 60_000;

/** The seat's last turn (cache read, model) from the newest transcript for its `folder`; not the order path's reader, which loads the reviewer gate. A test replaces it. */
export const LIAISON_CONTEXT: LiaisonContext = { lastTurn: (folder) => lastTurnIn(transcriptsOf(folder)) };

/** Claude Code's transcript folder for a session working in `folder`: every character but a letter or digit becomes `-`, under the `projects` of its `config` folder. */
export function transcriptsOf(folder: string, config: string = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")): string {
  return join(config, "projects", folder.replaceAll(/[^a-zA-Z0-9]/g, "-"));
}

/** The last turn of the newest transcript in `directory`, or null when it has none. */
export function lastTurnIn(directory: string): LastTurn | null {
  const newest = (existsSync(directory) ? readdirSync(directory) : []).filter((name) => name.endsWith(".jsonl")).map((name) => join(directory, name)).toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  const turn = newest === undefined ? undefined : claudeTurns(readFileSync(newest, "utf8"), "liaison").at(-1);
  return turn === undefined ? null : { cacheRead: turn.cacheRead, model: turn.model };
}
