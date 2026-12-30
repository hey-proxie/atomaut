/**
 * The fixtures `verify.test.ts` shares with the test files of the modules split out of its subject.
 */
import type { CheckRecord, ChecksFile } from "./checks.ts";

export const DAY = 24 * 60 * 60 * 1000;
export const NOW = 100 * DAY;
export const check = (id: string, over: Partial<CheckRecord> = {}): CheckRecord => ({
  id, key: id.split("#", 1)[0], url: `https://linear.app/a11ign/issue/${id.split("#", 1)[0]}`, line: "Chairman session: re-running onboard on the laptop reads cleanly.", owner: "Chairman session", runner: "session", listedAt: NOW - 10 * DAY, state: "open", ...over,
});
export const fileOf = (...checks: CheckRecord[]): ChecksFile => ({ checks: Object.fromEntries(checks.map((one) => [one.id, one])) });
export const ENTRIES = { kind: "migrated", checks: [
  { id: "A11-294#1", runner: "board", observe: "run-log finished \"lost in a restart\"", pass: "absent", window: "7d", evidence: "the run log, quoted if a run was lost" },
  { id: "A11-225#1", runner: "agent", evidence: "run the command on the host and quote its steps" },
  { id: "A11-233#1", runner: "person", escalation: "legal", evidence: "the person's choice, recorded on the ticket" },
  { id: "A11-186#1", runner: "superseded", reason: "the laptop is not in use, so its onboarding is not run" },
] };
