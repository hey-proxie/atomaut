/** Test support: what `wake-limited-session.test.ts` and its end-to-end file both use. */
import { writeFileSync, mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { OverDirectory } from "../wake-budget/wake-busy-seat-deferral.test.types.ts";
import type { SayOptions } from "./wake-limited-session.test.support.types.ts";

export const HOUR = 3_600_000;
export const SESSION = "5f0c8e3a-1b2d-4c6e-9a7f-0123456789ab";

/**
 * `herdr agent get` for one session, as the real CLI shapes it.
 * @param label the session's name in the pane
 * @param over fields that replace the defaults of the agent
 */
export const agentGet = (label: string, over: object = {}) => JSON.stringify({ result: { agent: {
  agent: "claude", agent_session: { kind: "id", value: SESSION }, agent_status: "idle", name: label, ...over } } });

/**
 * A home directory whose `.claude/projects/<directory>/<id>.jsonl` holds these lines.
 * @param directory the scratch directory that becomes the home
 * @param lines the transcript lines, one entry each
 * @param id the session id that names the transcript file
 */
export function homeWith(directory: string, lines: string[], id = SESSION) {
  const project = join(directory, ".claude", "projects", "-home-agent-repos-a11y-witness");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${id}.jsonl`), `${lines.join("\n")}\n`);
  return directory;
}

export function scratch<T>(body: OverDirectory<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "limited-session-"));
  try {
    return body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export const CAUSE = "worker-capture/verdict-not-convinced/pr-2253/a308b8b6";
export const orderTo = (session: string, causeKey = CAUSE) => ({ session, causeKey, prompt: "PR #2253 has a Region line to correct" });

export const say = ({ role, text, at, extra = {} }: SayOptions) => JSON.stringify(
  { type: role, timestamp: new Date(at).toISOString(), message: { role, content: role === "user" ? text : [{ type: "text", text }] }, ...extra });
