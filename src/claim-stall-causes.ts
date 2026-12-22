/**
 * Split out of `src/claim-stall.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: AGENT_SESSIONS_FILE, CLAIMED_WORKER_STALLED, MemoryEntry, MemoryMarks, ReleaseRequest, idleMarkOf, killedDeliveries, mergedPrMention, nudgeDeliveredAt, nudgeKey, nudgesMarkOf, openPrMentions, readHerdrRestart, readStallState, recordStalledNudges, restartNoticeKey, stalledNudgeEvents, statMtime, writeJsonObject, writeStallState. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync, writeFileSync, mkdirSync, statSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { recordFailures, type FailureEvent, type RecordResult } from "./failure-ledger.ts";
import {
  CLAIM_STALLED, RESTART_RESEND_WINDOW_MS, prMention, readJsonObject, type ClaimFacts,
  type Reading, type StallState,
} from "./claim-stall/stall-causes-and-claim-readings.ts";

/**
 * The nudge memory, from `claim-stalls.json`.
 * @param path @param {typeof readFileSync} [read] @returns {StallState}
 */
export function readStallState(path: string, read: typeof readFileSync = readFileSync): StallState {
  return readJsonObject(path, read);
}

/** What a reading's marks carry into the memory: whether the holder was idle (#2999), the unanswered-nudge count (agent-org#743), and the tick the holder was first found idle. */
export type MemoryMarks = { idle?: boolean; count?: number; idleSince?: number; };

/** What one reading leaves in the memory: when it was nudged, when it was first found idle or gone, and the marks above. */
export type MemoryEntry = { nudgedAt?: number; goneSince?: number; idleSince?: number; idle?: boolean; nudges?: number; };

/**
 * The idle mark (#2999) a memory keeps when the reading's holder was idle, and nothing otherwise.
 * @param reading the reading's marks
 */
export function idleMarkOf(reading: MemoryMarks): { idle: true } | {} {
  return reading.idle === true ? { idle: true } : {};
}

/**
 * The unanswered-nudge count (agent-org#743) a memory keeps: ABSENT is 1, so the first nudge of a stall writes what it always wrote.
 * @param reading the reading's marks
 */
export function nudgesMarkOf(reading: MemoryMarks): { nudges: number } | {} {
  return reading.count !== undefined && reading.count > 1 ? { nudges: reading.count } : {};
}

/** @param path @param {StallState} state @param {(path: string, data: string) => void} [writer] */
export function writeStallState(path: string, state: StallState, writer: (path: string, data: string) => void = writeFileSync) {
  writeJsonObject(path, state, writer);
}

/**
 * Write a memory ATOMICALLY (a temp file and a rename), because two processes read these files -- the gate and the tick -- and a
 * half-written one must read as the previous one, and never as an empty object.
 * @param path the string
 * @param state the state value
 * @param [writer] a seam, so a test writes nowhere
 */
export function writeJsonObject(path: string, state: object, writer: (path: string, data: string) => void = writeFileSync) {
  mkdirSync(dirname(path), { recursive: true });
  writer(`${path}.tmp`, `${JSON.stringify(state)}\n`);
  renameSync(`${path}.tmp`, path);
}

/**
 * `interrupt` (#3535) is a closed row's per-row instance caught mid-turn: the performer stops it, with no prompt
 *
 * `tracker` (agent-org#834) is the declared key of the tracker the row is in, and ABSENT for the home tracker's: `row` is a number in THAT tracker's
 * repository, so the performer reads its labels, posts its comment and declines it there. The tick that read the row fills it (`claim-stall-tick.ts`).
 */
export type ReleaseRequest = { row: number, tracker?: string, session: string, why: "stalled" | "blocked" | "merged" | "gone" | "closed" | "wait", branch: string | null, worktree: string | null, idleMinutes: number | null, nudgedAt: number | null, edges?: number[], waiting?: string, mergedPr?: number, mergedPrRepoKey?: string, mergedPrHead?: string, openPrs?: number[], openPrRepoKeys?: (string | undefined)[], answer?: string, interrupt?: boolean, nudges?: number };

/**
 * When the wake ledger last recorded `key` as DELIVERED, or `null`: the line `<epochMs>\t<causeKey>[...]` the tick writes once herdr has accepted the
 * prompt, with a `VOIDED` line (a delivery a restart killed) taking one back. THE LEDGER'S FORMAT IS `wake.ts`'s, which this leaf cannot import, so
 * the test writes a line with the real `ledgerLine` and reads it here: a change of format breaks that test and not the release.
 * @param raw the ledger's text @param {string} key @returns {number | null}
 */
export function nudgeDeliveredAt(raw: string, key: string): number | null {
  const times: number[] = [];
  for (const line of raw.split("\n")) {
    const fields = line.trim().split("\t");
    const at = Number(fields[0]);
    if (!Number.isFinite(at)) continue;
    if (fields[1] === "VOIDED" && fields[2] === key) {
      const index = times.lastIndexOf(Number(fields[3]));
      times.splice(index === -1 ? times.length - 1 : index, 1);
    } else if (fields[1] === key) times.push(at);
  }
  return times.length === 0 ? null : Math.max(...times);
}

/**
 * @param release a release whose `why` is "merged" @returns {string}
 * @param release.mergedPr the number
 * @param release.mergedPrRepoKey the string
 */
export function mergedPrMention(release: { mergedPr?: number; mergedPrRepoKey?: string; }): string {
  return prMention(Number(release.mergedPr), release.mergedPrRepoKey);
}

/**
 * @param release @returns {string} its open pull requests, comma-joined, each with its repository
 * @param release.openPrs the list of number
 * @param release.openPrRepoKeys the list of string
 */
export function openPrMentions(release: { openPrs?: number[]; openPrRepoKeys?: (string | undefined)[]; }): string {
  return (release.openPrs ?? []).map((n, i) => prMention(n, release.openPrRepoKeys?.[i])).join(", ");
}

/**
 * The nudge's `causeKey`: one per stall episode. The gate derives it here and reads the wake ledger for it, and `wake.ts` records it on delivery,
 * so the key has ONE spelling. @param {string} session @param {number} row @param {number} nudgedAt
 */
export function nudgeKey(session: string, row: number, nudgedAt: number) {
  return `${session}/${CLAIM_STALLED}/row-${row}/nudge-${nudgedAt}`;
}

/**
 * The failure ledger's class key for a claimed worker that stopped (epic #4437). It is a constant of this file and not an entry of the ledger's seeded
 * `FAILURE_KINDS`: those files are #4452's and #4475's, and adding the key there is a one-line follow-up after they merge.
 */
export const CLAIMED_WORKER_STALLED = "claimed-worker-stalled";

/**
 * Append this tick's nudges to the failure ledger. NEVER THROWS INTO THE TICK (a recorder that stopped the tick would be the outage it records), and a
 * refused append is REPORTED by `recordFailures` and comes back as `refused`, never swallowed. `record` is the seam a test writes nowhere through.
 * @returns
 */
export function recordStalledNudges({ readings, now, logPath, record = recordFailures, report = (line) => process.stderr.write(`${line}\n`) }: {
        readings: { facts: ClaimFacts; reading: Reading; }[] | undefined; now: number; logPath: string; record?: typeof recordFailures; report?: (line: string) => void;
    }): RecordResult {
  try {
    return record({ logPath, events: stalledNudgeEvents(readings, now), now, report });
  } catch (cause) {
    const refused = String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160);
    report(`${CLAIMED_WORKER_STALLED}: NOT RECORDED: ${refused}`);
    return { appended: 0, skipped: 0, refused };
  }
}

/**
 * ONE EVENT PER UNANSWERED NUDGE, `<session>/#<row>/<nudge time>` (the nudge time in epoch ms, the spelling `nudgeKey` and the wake ledger carry, so a line
 * in one finds its line in the other). THE CLASS IS A NUDGE THE HOLDER DID NOT ANSWER, and the observable is the second reading's verdict
 * ({@link secondReading}): a `release` with `why: "stalled"` and a `nudgedAt`, i.e. nothing on the row moved after the nudge either. A FRESH nudge is
 * NOT an event (#4826): it is the guard working, and `repeatsIn` read each firing of it as a repeat of the class, so four nudges that all brought the
 * holder back (3 of the 4 rows closed within minutes) tripped `class-repeat` for a guard that had not failed. The fresh nudge stays recorded where it
 * already was, the wake ledger (`nudgeKey`).
 *
 * THE REF CARRIES `nudgedAt`, NOT `now`: the release is read on the tick it happens, long after the nudge, and a ref that moved with the tick would make
 * one episode two lines. A `nudged` reading is the same episode still inside its grace and is NOT an event, EXCEPT ONE THAT IS `idleAgain` (agent-org#860): the
 * holder was told, and was idle for a full period after the delivery with nothing moved and nothing declared. That is the second idle period the chairman's rule
 * files an incident for, and it is read on the tick, because a holder that is never released (a `Claimed-nothing:` claim, #3407; an open pull request of its own,
 * #2999; a keyed row, agent-org#834) never reaches the release this writer used to wait for. The ref is the same, so the release that may follow is the same line.
 * A second row's unanswered nudge is a different ref, which is what `repeatsIn` counts as a repeat of the class.
 * @param readings @param {number} now @returns {FailureEvent[]}
 */
export function stalledNudgeEvents(readings: { facts: ClaimFacts; reading: Reading; }[] | undefined, now: number): FailureEvent[] {
  return (readings ?? []).flatMap(({ facts, reading }) => {
    // the same ref in both cases: a release later than an `idleAgain` reading is the SAME episode, and `recordFailures` skips a (key, ref) already logged
    // (agent-org#743) a NUDGE THAT SUPERSEDES AN UNANSWERED ONE carries it: the holder with a pull request open is nudged again where it used to read `nudged` and `idleAgain`
    const unanswered = reading.kind === "release" ? (reading.why === "stalled" ? reading.nudgedAt : null)
      : reading.kind === "nudged" && reading.idleAgain === true ? reading.nudgedAt : reading.kind === "nudge" ? (reading.unanswered ?? null) : null;
    return unanswered === null ? [] : [{ classKey: CLAIMED_WORKER_STALLED, ref: `${facts.session}/#${facts.row}/${unanswered}`, at: now }];
  });
}

/** The memory of the restart notice, beside the nudge's: `{ "<session>/<row>": "<agent session id the holder was last told about>" }`. */
export const AGENT_SESSIONS_FILE = "agent-sessions.json";

/** `<session>/claim-stalled/row-<n>/restart-<id>`: one per restart of one holder's session, spelled like {@link nudgeKey} so the ledger reads it the same way. */
export function restartNoticeKey(session: string, row: number, agentSession: string) {
  return `${session}/${CLAIM_STALLED}/row-${row}/restart-${agentSession}`;
}

/**
 * When `herdr.service` last STARTED, as epoch ms -- or `null` for anything that is not a time (the unit is not active, the
 * property is empty, `systemctl` would not answer). It answers only for the LATEST start; what is done for an earlier one
 * is `RESTART_STATE_FILE`, which keeps the last restart already acted on.
 *
 * `--timestamp=utc` because the default prints the host's zone as an abbreviation (`BST`) that no parser here can read.
 * @param run `systemctl`'s stdout
 * @returns
 */
export function readHerdrRestart(run: (args: string[]) => string): number | null {
  try {
    const out = run(["--user", "show", "herdr.service", "-p", "ActiveEnterTimestamp", "--timestamp=utc"]);
    const activeEnterMatch = /^ActiveEnterTimestamp=\w{3} (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC$/m.exec(out);
    return activeEnterMatch === null ? null : Date.UTC(+activeEnterMatch[1], +activeEnterMatch[2] - 1, +activeEnterMatch[3], +activeEnterMatch[4], +activeEnterMatch[5], +activeEnterMatch[6]);
  } catch {
    return null;
  }
}

/**
 * Deliveries a restart (or an interruption) killed: inside `windowMs` before `at`, and whose target made no move from the delivery until
 * `until`. `until` is `at` for an interruption noticed as it happens, and NOW for a restart: a tick that notices a restart LATE (the tick was
 * down, or this shipped after it) must not re-send what the session has since answered, so "no move before the restart" is read through to the
 * moment of asking. `moved` is asked only of a delivery inside the window.
 *
 * @template {{ session: string, at: number }} D
 * @returns
 */
export function killedDeliveries<D extends { at: number; session: string }>({ deliveries, at, until = at, moved, windowMs = RESTART_RESEND_WINDOW_MS }: {
        deliveries: D[]; at: number; until?: number; moved: (session: string, from: number, to: number) => boolean;
        windowMs?: number;
    }): D[] {
  return deliveries.filter((d) => d.at >= at - windowMs && d.at < at && !moved(d.session, d.at, until));
}

/** @param path @returns {number | null} the mtime in ms, `null` for a path that is gone */
export function statMtime(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch (err) {
    if ((err as any)?.code === "ENOENT" || (err as any)?.code === "ENOTDIR") return null;
    throw err;
  }
}
