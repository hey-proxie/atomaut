import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG, writeAccountLimits } from "../account-limit.ts";
import { withMachineryFlag } from "../org-health.ts";
import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { emptyCanaryState } from "../org-health/fleet-build-readings.ts";

/** A pause that holds for an hour from when the file that imports this loads. */
export const PAUSE = { limitedUntil: Date.now() + 3_600_000, seenOn: "ceo", text: "You've hit your session limit" };

/** Writes into `dir` a record holding {@link PAUSE} on this account, or the text `record` in its place, with the pause `flag` on unless said. */
export function writePause(dir: string, { flag = true, record }: { flag?: boolean; record?: string; } = {}): void {
  writeFileSync(join(dir, CANARY_STATE_FILE), JSON.stringify(withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: flag })));
  const path = join(dir, ACCOUNT_LIMIT_FILE);
  if (record === undefined) writeAccountLimits(path, { [homedir()]: PAUSE });
  else writeFileSync(path, record);
}

/** A home directory made under `parent`, whose transcript for the session `sessionId` ends on the limit message. */
export function limitedHome(parent: string, sessionId: string): string {
  const home = mkdtempSync(join(parent, "home-"));
  const project = join(home, ".claude", "projects", "p");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${sessionId}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: "You've hit your session limit · resets 11am (UTC)" } })}\n`);
  return home;
}

/** Runs `body` with `$HOME` set to `home`, and puts the real one back. */
export function withHome<T>(home: string, body: () => T): T {
  const real = process.env.HOME;
  try {
    process.env.HOME = home;
    return body();
  } finally {
    process.env.HOME = real;
  }
}
