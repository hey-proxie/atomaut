import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { claudeTurns } from "../../token-audit.ts";

/** Claude Code's transcript folder for a session working in `folder`: every character but a letter or digit becomes `-`, under the `projects` of its `config` folder. */
export function transcriptsOf(folder: string, config: string = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")): string {
  return join(config, "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"));
}

/** The last turn of the newest transcript in `dir`, or null when it has none. */
export function lastTurnIn(dir: string): { cacheRead: number; model: string } | null {
  const newest = (existsSync(dir) ? readdirSync(dir) : []).filter((name) => name.endsWith(".jsonl")).map((name) => join(dir, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  const turn = newest === undefined ? undefined : claudeTurns(readFileSync(newest, "utf8"), "liaison").at(-1);
  return turn === undefined ? null : { cacheRead: turn.cacheRead, model: turn.model };
}
