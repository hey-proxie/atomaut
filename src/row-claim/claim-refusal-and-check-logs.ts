/**
 * Records what a claim refused and what a check or a conflict found, in the logs the next run reads, and names the failure a command reports.
 */
import { readFileSync } from "node:fs";
import { gitCommonDir, appendJsonl } from "../pulls/merge-guard.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { CLAIM_GUARD_HELD_KIND, CLAIM_REFUSED_KIND, FAILURE_LEDGER_FILE, recordFailure } from "../failures/failure-ledger.ts";

/**
 * Exit 4 means the command wrote something before it failed, so a caller must not read the row as untouched.
 * Distinct from 0 (clean), 1 (refused, nothing written), 2 (could not determine) and 3 (claimed, but the status view could not follow).
 */
export const LANDED_WRITE_EXIT = 4;

/**
 * The refusal texts this file can print, each listed once beside its kind, matched by the text it prints.
 * A refusal matching a `claim-guard-held` entry is the claim guard working, with no class and no repeat; one matching `claim-refused` is a failure of the claim path.
 * The entries are matched in order and the guard entries come first, so a rate-limited read is held and not a failure; a refusal no entry matches still counts as `claim-refused`, since the default errs toward the signal.
 * `row-claim-refusal-kind.test.ts` makes an unlisted refusal a red build by reading every refusal literal this file builds against this list.
 */
export const CLAIM_REFUSAL_TEXTS: readonly { pattern: RegExp; kind: string; }[] = [
  { pattern: /live worktrees, at or over the cap of/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /ALREADY EXISTS/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /\boverlaps (?:the Region of )?#\d+/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /\brate limit\b/i, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /BEHIND THE RELEASE THE HOST RUNS/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /is already claimed by /, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /`Waiting-for: .+` is not yet true/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /^CANNOT ASK whether this checkout's copy of the rule is current: .* is not inside a git work tree/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /^row-claim: could not read issue #/, kind: CLAIM_REFUSED_KIND },
  { pattern: /^B4 COULD NOT BE ASKED/, kind: CLAIM_REFUSED_KIND },
  { pattern: /^no tracker with key `/, kind: CLAIM_REFUSED_KIND },
  { pattern: /^lost a race to /, kind: CLAIM_REFUSED_KIND },
  { pattern: /^a claim in tracker .* creates its worktree from that repository's clone/, kind: CLAIM_REFUSED_KIND },
  { pattern: /^CANNOT ASK whether (?:this checkout's copy|the INSTALLED copy) of the rule is current/, kind: CLAIM_REFUSED_KIND },
];

/**
 * The catch of every claim and decline: names a thrown error on stderr, records it as a refusal unless a write landed, and returns the exit code to set.
 * Only the could-not-determine outcome is recorded as a refusal, since a partial write is not one; a failure after a landed write exits `LANDED_WRITE_EXIT` and names the writes.
 * @param error the thrown error
 * @returns the exit code
 */
export function reportFailure(error: unknown): number {
  const report = failureReport(error);
  process.stderr.write(`${report.text}\n`);
  if (report.exitCode !== LANDED_WRITE_EXIT) recordClaimRefusal((error as Error).message);
  return report.exitCode;
}

/**
 * What a claim, dispatch or decline prints, and exits with, for a thrown error. One function, so the three catches cannot drift apart.
 * @param error the thrown error
 */
export function failureReport(error: unknown): { exitCode: number; text: string; } {
  const message = (error as Error).message;
  if (landedWritesOf(error) === null) return { exitCode: 2, text: `COULD NOT DETERMINE: ${message}` };
  return { exitCode: LANDED_WRITE_EXIT, text: `PARTIALLY WRITTEN (exit ${LANDED_WRITE_EXIT}, NOT "could not determine" `
    + `-- the row has changed): ${message}. Read the row by REST before retrying or editing it by hand.` };
}

/**
 * Every refusal this file prints is also one failure-ledger line: `claim-refused` for a failure of the claim path, `claim-guard-held` for the guard working.
 * It is written after the verdict is printed and never throws into the claim, and a landed claim is never passed here. The reason is the refusal's first line, with tabs spaced out so the line parses.
 * @param refusal the text after the prefix
 * @param where the ledger (the host's, by default) and the time (now, by default)
 * @param where.logPath the ledger file
 * @param where.now the time in milliseconds
 */
export function recordClaimRefusal(refusal: string, { logPath = stateEntryPath(FAILURE_LEDGER_FILE), now = Date.now() }: { logPath?: string; now?: number; } = {}): void {
  try {
    const ref = refusal.split("\n")[0].replace(/\t/g, " ").trim() || "no reason given";
    recordFailure({ logPath, classKey: claimRefusalKind(refusal), ref, now });
  } catch (cause) {
    process.stderr.write(`row-claim: could not record a refusal in the failure ledger (${String((cause as Error)?.message ?? cause).split("\n")[0]}) -- the verdict stands.\n`);
  }
}

/**
 * The failure-ledger kind a refusal is written under.
 * @param refusal the whole refusal text
 * @returns the failure-ledger kind it is written under
 */
export function claimRefusalKind(refusal: string): string {
  return CLAIM_REFUSAL_TEXTS.find(({ pattern }) => pattern.test(refusal))?.kind ?? CLAIM_REFUSED_KIND;
}

/**
 * The writes a `withLandedWrites` failure carries, or `null` for an error that landed nothing.
 * @param error the thrown error
 */
export function landedWritesOf(error: unknown): string[] | null {
  const landed = (error as { landed?: unknown } | null)?.landed;
  return Array.isArray(landed) ? landed : null;
}

/**
 * Appends ONE `conflict`: a worker's own finding, paired with the tool's most recently recorded verdict for the same issue. This is the log's numerator. `recordedVerdict` is `null` when nobody ran `check` on this issue first, which is itself worth keeping rather than inventing a verdict that was never given.
 * A conflict found on another tracker's row cannot be counted against the first tracker's `check`, so `tracker` is present only for a non-empty key, as in {@link recordCheck}.
 * @param logPath the check log
 * @param entry the conflict
 * @param entry.issueNumber the row
 * @param entry.tracker the tracker key, present only when one is named
 * @param entry.recordedVerdict the verdict `check` last recorded, or `null`
 * @param entry.found what the worker found
 */
export function recordConflict(logPath: string, entry: { issueNumber: number; tracker?: string; recordedVerdict: object | null; found: string; }) {
  appendJsonl(logPath, { kind: "conflict", at: new Date().toISOString(), ...entry });
}

/**
 * The most recently recorded `check` entry for an issue, or `null` if `check` was never run against it --
 * mirrors `merge-guard.ts`'s `latestVerdictFor` exactly, one field renamed.
 *
 * A check of another tracker's row of this number is not this row's verdict; `key` says which tracker the row is in.
 *
 * @param logPath the check log
 * @param issueNumber the row
 * @param key the tracker the row is in, the first one when empty
 * @returns the row's latest check, or `null` when none was logged
 */
export function latestCheckFor(logPath: string, issueNumber: number, key: string = ""): Record<string, any> | null {
  const text = readLogIfPresent(logPath);
  if (text === null) return null;
  const entries = text.split("\n").filter(Boolean).map((line) => JSON.parse(line))
    .filter((entry) => entry.kind === "check" && entry.issueNumber === issueNumber && (entry.tracker ?? "") === key);
  return entries.length > 0 ? entries[entries.length - 1] : null;
}

function readLogIfPresent(logPath: string): string | null {
  try {
    return readFileSync(logPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Records the `check` verdict without letting a logging failure read as a claim-determination failure, the same distinction {@link reportReachability} draws. A full disk should not turn a correctly-answered `check` into `COULD NOT DETERMINE`.
 * @param entry the verdict to log
 * It never sets the exit code.
 */
export function recordCheckSafely(entry: Parameters<typeof recordCheck>[1]) {
  try {
    recordCheck(checkLogPath(), entry);
  } catch (error) {
    process.stderr.write(`row-claim: could not record this check to the log -- the answer above is still `
      + `correct. ${(error as Error).message}\n`);
  }
}

/** @returns the check/conflict log's path -- shared across every worktree, per `gitCommonDir`. */
export function checkLogPath(): string {
  return `${gitCommonDir()}/row-claim-check-log.jsonl`;
}

/**
 * Appends ONE `check` verdict, called on every `check` whatever it found. This is the log's denominator: without an entry for every ask, a reader cannot tell "asked N times and wrong M of them" from "only asked when someone suspected it".
 * A second tracker's `check 7` cannot be read as the first's, so `tracker` is present only for a non-empty key, and a first-tracker entry is the line it always was.
 * @param logPath the check log
 * @param entry the verdict
 * @param entry.claimed whether the row is claimed
 * @param entry.started whether work has started
 * @param entry.sessions the sessions holding the row
 * @param entry.reachability the reachability verdict, when it was asked
 * @param entry.issueNumber the row
 * @param entry.tracker the tracker key, present only when one is named
 */
export function recordCheck(logPath: string, entry: {
        issueNumber: number; tracker?: string; claimed: boolean; started: boolean; sessions: string[];
        reachability: { code: number | null; output: string; } | null;
    }) {
  appendJsonl(logPath, { kind: "check", at: new Date().toISOString(), ...entry });
}
