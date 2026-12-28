import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG, writeAccountLimits } from "../accounts/account-limit.ts";
import { withMachineryFlag } from "../org-health.ts";
import { CANARY_STATE_FILE } from "../ticket-mode/seat-prompt/canary-state.ts";
import { emptyCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";
import type { PauseOptions, Thunk } from "./allowance-fixture.types.ts";

/** A pause that holds for an hour from when the file that imports this loads. */
export const PAUSE = { limitedUntil: Date.now() + 3_600_000, seenOn: "ceo", text: "You've hit your session limit" };

/** Writes into `directory` a record holding {@link PAUSE} on this account, or the text `record` in its place, with the pause `flag` on unless said. */
export function writePause(directory: string, { flag = true, record }: PauseOptions = {}): void {
  const state = withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: flag });
  writeFileSync(join(directory, CANARY_STATE_FILE), JSON.stringify(state));
  const path = join(directory, ACCOUNT_LIMIT_FILE);
  if (record === undefined) writeAccountLimits(path, { [homedir()]: PAUSE });
  else writeFileSync(path, record);
}

/** Writes into the directory `home` a transcript for the session `sessionId` that ends on the limit message, and returns `home`. */
export function limitedHome(home: string, sessionId: string): string {
  const project = join(home, ".claude", "projects", "p");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${sessionId}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: "You've hit your session limit · resets 11am (UTC)" } })}\n`);
  return home;
}

/** Runs `body` with `$HOME` set to `home`, and puts the real one back. */
export function withHome<T>(home: string, body: Thunk<T>): T {
  const real = process.env.HOME;
  try {
    process.env.HOME = home;
    return body();
  } finally {
    process.env.HOME = real;
  }
}
