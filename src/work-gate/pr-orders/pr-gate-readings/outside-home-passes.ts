/**
 * The host gate's two passes over outside pull requests, each behind its switch in the project's decisions file: the arming pass that arms what
 * the project's own job would, and the refusals shadow that records what the home says beside the job's verdict.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_SETTINGS } from "../../../project/project-config.ts";
import { decisionSwitchesPath } from "../../../decisions/decision-provider.ts";
import { outsideArmPass, type OutsideArmPr } from "../../../pulls/auto-arm-sweep.ts";
import type { OutsideArmResult } from "../../../pulls/auto-arm-sweep.types.ts";
import { deliberateRefusalVerdict, outsideRefusalsOn, type DeliberateRefusal } from "../../../decisions/deliberate-refusal.ts";
import { ORG_LOGINS } from "../../../messaging/sources/readers.ts";
import { refusalsJobVerdict } from "./pr-check-readings.ts";

/** How many shadow verdicts one tick may compute: each is several `gh` reads, and a pull request not reached waits for the next tick. */
export const MAX_REFUSAL_SHADOWS_PER_TICK = 3;
/** The record file, in the gate's state directory: one JSON line per pull request head, which is what the canary counts. */
export const REFUSALS_SHADOW_FILE = "outside-refusals-shadow.jsonl";

export type RefusalsShadow = {
  repo: string; number: number; head: string; at: string;
  /** What the home says, and the reason line it would give (`clear` when it passes). */
  home: "pass" | "refuse"; reason: string;
  /** What the project's job said at this head. */
  job: "pass" | "refuse";
  agreement: "agree" | "disagree";
};

/**
 * agent-org#1573: THE HOST GATE'S HALF OF THE OUTSIDE HOME OF ARMING -- the PR event and the approval, behind `outside.arm` in the project's `decisions.json` (shipped OFF).
 *
 * The project's `arm` job arms a pull request on the event that opens, readies or pushes it, and `arm-approved` readies and arms a draft an approving review has reached. The gate sees both
 * as STATE on its next tick (two minutes): an open, unarmed, unheld, non-fork pull request against `main`, or the same draft with `reviewDecision == APPROVED`. `settleUnarmedPrs` is not
 * that: it arms only a GREEN candidate and only when another candidate is armed, so a pull request whose checks are still running (the job armed it at once) waits for them, and an
 * approved draft is nobody's. This is the pass `outsideArmVerdict` describes, over the list the tick already holds, and it asks the API once for the armed state.
 *
 * IDEMPOTENT BY STATE: a pull request the project's job armed first reads armed here, and the pass writes nothing for it. Off, absent, or unreadable: no read and no write at all.
 *
 * @param openPrs the tick's open list (`gh pr list` objects)
 * @param seams the repository, the command and log seams, and the switch
 * @param seams.scope the repository these pull requests are in
 * @param seams.run the command seam, run in the project's shell
 * @param seams.log the log seam, one line at a time
 * @param seams.switchesPath the project's `decisions.json` the `outside.arm` switch is read from
 * @param seams.on the `outside.arm` switch, when the caller states one
 */
export function settleOutsideArm(openPrs: any[], { scope, run, log, switchesPath = decisionSwitchesPath(HOME_SETTINGS), on }: {
  scope: string; run: (args: string[]) => string; log: (line: string) => void; switchesPath?: string; on?: boolean;
}): OutsideArmResult {
  const prs: OutsideArmPr[] = openPrs.map((pr) => ({ number: pr.number, isDraft: pr.isDraft, baseRefName: pr.baseRefName, isCrossRepository: pr.isCrossRepository, reviewDecision: pr.reviewDecision, labels: pr.labels }));
  return outsideArmPass({ repo: scope, switchesPath, prs, run, log: (line) => log(`${line}\n`), ...(on === undefined ? {} : { on }) });
}

/**
 * agent-org#1578: THE HOST GATE'S HOME OF a11ign's `deliberateRefusals` JOB, behind `outside.refusals` in the project's `decisions.json` (shipped OFF). ON IS SHADOW.
 *
 * For each open, same-repository pull request by an org identity (ADR 0045 D4: an outside contributor never meets the org's process) whose job has SETTLED at its current head, the
 * home asks the verdict the arming doors already ask (`deliberateRefusalVerdict`: `mergeSafetyVerdict` and `closesVerdictOf`, the job's own commands) and appends it to
 * {@link REFUSALS_SHADOW_FILE} beside the job's. It returns nothing the gate acts on: a disagreement is a line in the log and a record, never a hold, a label or a refusal to arm.
 * IDEMPOTENT BY RECORD: a head already in the file is not asked again, so the second pass over the same tick writes nothing. Off or unreadable: no read and no write at all.
 * @param openPrs the open pull requests of the tick
 * @param seams the repository, the command and log seams, and the switch
 * @param seams.scope the repository these pull requests are in
 * @param seams.run the command seam, run in the project's shell
 * @param seams.log the log seam, one line at a time
 * @param seams.stateDir the gate's state directory the shadow file is in
 * @param seams.switchesPath the project's decisions file the switch is read from
 * @param seams.on the switch, when the caller states one
 * @param seams.now the timestamp for each record
 * @param seams.verdictOf the verdict the arming doors give
 */
export function settleOutsideRefusals(openPrs: any[], { scope, run, log, switchesPath = decisionSwitchesPath(HOME_SETTINGS), on, stateDir, now = () => new Date().toISOString(), verdictOf = deliberateRefusalVerdict }: {
  scope: string; run: (args: string[]) => string; log: (line: string) => void; stateDir: string; switchesPath?: string; on?: boolean; now?: () => string; verdictOf?: typeof deliberateRefusalVerdict;
}): { recorded: RefusalsShadow[]; } {
  const result: { recorded: RefusalsShadow[]; } = { recorded: [] };
  if (!(on ?? outsideRefusalsOn(switchesPath))) return result;
  const seen = readSeenHeads(join(stateDir, REFUSALS_SHADOW_FILE), log);
  if (seen === null) return result;
  for (const asking of askingsOf(openPrs, scope, seen)) {
    keepShadow(asking, { scope, run, log, stateDir, now, verdictOf }, result);
  }
  return result;
}

/** A pull request the home asks about this tick: its head and author, and the job's verdict at that head. */
type Asking = { pr: any; head: string; author: string | undefined; job: "pass" | "refuse"; };

/** The steps one shadow record is built from and written with. */
type ShadowSeams = {
  scope: string; run: (args: string[]) => string; log: (line: string) => void; stateDir: string; now: () => string; verdictOf: typeof deliberateRefusalVerdict;
};

function askingsOf(openPrs: any[], scope: string, seen: Set<string>): Asking[] {
  const askings: Asking[] = [];
  for (const pr of openPrs) {
    const asking = askingOf(pr, scope, seen);
    if (asking !== null && askings.length < MAX_REFUSAL_SHADOWS_PER_TICK) askings.push(asking);
  }
  return askings;
}

function askingOf(pr: any, scope: string, seen: Set<string>): Asking | null {
  const { head, author } = headAuthorOf(pr);
  if (isExternalPull(pr, head, author) || seen.has(`${scope}#${pr.number}@${head}`)) return null;
  const job = refusalsJobVerdict(pr);
  return job === null ? null : { pr, head, author, job };
}

function keepShadow(asking: Asking, seams: ShadowSeams, result: { recorded: RefusalsShadow[]; }): void {
  const { log } = seams;
  const record = shadowRecordOf(asking, seams);
  if (!writeShadow(record, asking.pr.number, seams)) return;
  result.recorded.push(record);
  log(`OUTSIDE-REFUSALS: #${asking.pr.number}@${asking.head.slice(0, 8)} home=${record.home} job=${record.job} ${record.agreement.toUpperCase()}${refusalDetail(record.home, record.reason)}\n`);
}

function shadowRecordOf({ pr, head, author, job }: Asking, { scope, run, now, verdictOf }: ShadowSeams): RefusalsShadow {
  const { home, reason } = verdictWords(verdictOf({ number: pr.number, repo: scope, run, author }));
  return { repo: scope, number: Number(pr.number), head, at: now(), home, reason, job, agreement: home === job ? "agree" : "disagree" };
}

function writeShadow(record: RefusalsShadow, number: unknown, { stateDir, log }: ShadowSeams): boolean {
  try {
    appendShadowRecord(stateDir, record);
    return true;
  } catch (cause) {
    log(`OUTSIDE-REFUSALS: COULD NOT RECORD #${number} (${errorLine(cause)}).\n`);
    return false;
  }
}

function appendShadowRecord(stateDir: string, record: RefusalsShadow): void {
  mkdirSync(stateDir, { recursive: true });
  appendFileSync(join(stateDir, REFUSALS_SHADOW_FILE), `${JSON.stringify(record)}\n`);
}

/**
 * The heads already in the refusals shadow file `file`, as `repo#number@head` keys, so a head is not asked again. Null when the file could not be read
 * for a reason other than its absence -- the line is `log`ged and nothing is recorded. `file` is the shadow file's path and `log` where a read failure is said.
 */
function readSeenHeads(file: string, log: (line: string) => void): Set<string> | null {
  const seen = new Set<string>();
  try {
    readFileSync(file, "utf8").split("\n").forEach((line) => { if (line !== "") seen.add(seenKeyOf(line)); });
    return seen;
  } catch (cause) {
    if ((cause as { code?: string; })?.code !== "ENOENT") { log(`OUTSIDE-REFUSALS: COULD NOT READ ${file} (${errorLine(cause)}), so nothing was recorded this tick.\n`); return null; }
    return seen;
  }
}

/** The `repo#number@head` key one line of the refusals shadow file records. `line` is the JSON line. */
function seenKeyOf(line: string): string {
  const entry = JSON.parse(line);
  return `${entry.repo}#${entry.number}@${entry.head}`;
}

/** The pull request `pr`'s head oid and its author's login, each empty or undefined when the pull request does not say them. `pr` is the open pull request. */
function headAuthorOf(pr: any): { head: string; author: string | undefined } {
  return { head: String(pr?.headRefOid ?? ""), author: pr?.author?.login };
}

/**
 * Whether the pull request `pr` is one the outside refusals never ask about: one with no head, one from a fork, or one whose `author` is not an org
 * identity (`ORG_LOGINS`). `head` is its head oid and `author` its author's login.
 */
function isExternalPull(pr: any, head: string, author: string | undefined): boolean {
  return head === "" || pr?.isCrossRepository !== false || typeof author !== "string" || !ORG_LOGINS.includes(author);
}

/**
 * The home verdict's words for the shadow record: `home` is "pass" when the verdict is clear and "refuse" otherwise, and `reason` the verdict's why,
 * marked "CANNOT ASK" when it could not be asked. `verdict` is what the arming doors said.
 */
function verdictWords(verdict: DeliberateRefusal): { home: "pass" | "refuse"; reason: string } {
  const home = verdict.kind === "clear" ? "pass" : "refuse";
  const reason = verdict.kind === "clear" ? "clear" : `${verdict.kind === "cannot-ask" ? "CANNOT ASK: " : ""}${verdict.why}`;
  return { home, reason };
}

/** The first line of `cause`'s message, cut to 120 characters, for a log line. `cause` is whatever a read or a write threw. */
function errorLine(cause: unknown): string {
  return String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 120);
}

/**
 * The detail a refusal's log line carries: the reason's first line when `home` is "refuse", and nothing otherwise. `home` is the home verdict and
 * `reason` its why.
 */
function refusalDetail(home: "pass" | "refuse", reason: string): string {
  return home === "refuse" ? ` -- ${reason.split("\n")[0].slice(0, 200)}` : "";
}
