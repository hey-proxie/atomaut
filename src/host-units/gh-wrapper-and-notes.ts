import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync, renameSync, chmodSync, openSync, fstatSync, readSync, closeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { activeCodeHost } from "../plugins/active.ts";
import type { CodeHostWrapper, VerdictDoor } from "../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import { reviewerDoorPath } from "../reviewer-door-path.ts";
import { appRoleSilent, appRoleSilentEvents, type LedgerSource, type MintFailure, type SilentRole } from "../app-role-silent.ts";
import { FAILURE_LEDGER_FILE, recordFailures } from "../failure-ledger.ts";
import { readAgents, herdrRun } from "../herdr-agents.ts";
import { persistentRoles } from "../project-roles.ts";
import { kernelNotes } from "../host-kernel.ts";
import { type AppIdentity, GITHUB_ROLES, type GithubRole, HostConfigRefusal, homeHostConfig, roleIdentity, stateEntryPath } from "../host-config.ts";
import {
  compileCacheNotes, hostIdentityNotes, ownedIdentityFiles, seatWrapperNotes, type Finding,
  wrapperFile, wrapperOf,
} from "./host-drift-findings-and-notes.ts";
import { textOf, type HostConfig } from "./shipped-unit-texts-and-declarations.ts";
import { changedLines, textIfThere } from "./keep-previous.ts";
import { ghWrapperDivergence, installOwnedFile, lastModelIn, noteRefusal, parsedOrRefused, windowEndNotes, writeOwnedFile, writeShippedWrapper } from "./gh-wrapper-notes-reading.ts";
import type { IdentityInstall, WrapperWrite } from "./gh-wrapper-notes-reading.ts";
export { ghWrapperDivergence, lastModelIn, rerenderGhWrapper, tickRerenderGhWrapper, toolVersionNotes, windowEndNotes, writeGhWrapper, writeOwnedFile } from "./gh-wrapper-notes-reading.ts";

/** Every note `host:check` reports beside its findings; none of them is a failure. @returns {Finding[]} */
export function hostNotes(): Finding[] {
  return [...hostIdentityNotes(), ...compileCacheNotes(), ...seatWrapperNotes(), ...sessionModelNotes(), ...persistentSeatNotes(), ...windowEndNotes(), ...kernelNotes()];
}

/**
 * Write every owned identity file, each ATOMICALLY (a temp file in the same directory, then a rename): `gh`
 * is executed by every agent, so a half-written copy is a broken `gh` for the whole org for as long as the
 * write takes. IDEMPOTENT, like `hostUnitsInstall`. Refuses rather than writing an unreadable source, and refuses the `gh` wrapper that
 * `writeGhWrapper` refuses (A11-84), unless `allowNoApps` says the host really dropped its Apps.
 * @param [deps]
 * @param deps.mkdir the mkdir
 * @param deps.write the write
 * @param deps.chmod the chmod
 * @param deps.rename the rename
 * @param deps.out the out
 * @param deps.allowNoApps Refuses rather than writing an unreadable source, and refuses the `gh` wrapper that `writeGhWrapper` refuses (A11-84), unless `allowNoApps` says the host really dropped its Apps.
 * @param deps.onlyChanged the onlyChanged
 * @returns the paths it wrote
 */
export function hostIdentityInstall({ mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync,
  rename = renameSync, out = (line) => process.stdout.write(line), allowNoApps = false, onlyChanged = false, ...where }: Parameters<typeof ownedIdentityFiles>[0] & {
        mkdir?: typeof mkdirSync; write?: typeof writeFileSync;
        chmod?: typeof chmodSync; rename?: typeof renameSync; out?: (line: string) => void; allowNoApps?: boolean; onlyChanged?: boolean;
    } = {}): string[] {
  const wrapper = wrapperOf(where);
  const gh = wrapper === null ? null : wrapperFile(wrapper, where).target;
  const install: IdentityInstall = { where, wrapper, gh, onlyChanged, allowNoApps, mkdir, write, chmod, rename, out };
  const refused: string[] = [];
  const written = ownedIdentityFiles(where).flatMap((file) => {
    try {
      return installOwnedFile(file, install);
    } catch (error) {
      // A person's install stops at the first refusal, as it always did. The org's own pass goes on to the next file: a `gh` wrapper that is refused must not keep the launcher from being installed.
      if (!onlyChanged) throw error;
      return noteRefusal(refused, error);
    }
  });
  if (refused.length > 0) throw new Error(refused.join("; "));
  return written;
}

// --- A11-84: THE ROUTING WRAPPER HAS ONE WRITER, AND THAT WRITER REFUSES A WRAPPER THAT NAMES NO APP
//
// INCIDENT 2026-10-17: from 19:39Z to 20:59Z `~/.local/bin/gh` held a rendering whose App role table was empty, so no App token was minted for any role and every
// call went out as the account or unauthenticated (agent-org#1738's two verdicts did not post). The rendering came from a host declaration that named no App, and the
// tick wrote it over a wrapper that named four, because `rerenderGhWrapper` rewrites any identity block that differs. So every path that puts this file on the host
// goes through `writeGhWrapper`, which asks the code host plugin's wrapper whether the write may happen (`refusal`: A11-160 moved the rules there, with the text), and
// refuses, writes nothing and says why. A test run may not write the real home's bin directory at all (`ATOMAUT_UNDER_TEST`, set by the rstest config).

/**
 * THE INSTANCE'S START-UP (A11-84): the detector's reading, LOUDLY (an `ERROR` line), then a re-render of the whole wrapper through `writeGhWrapper` when it has
 * diverged, logged as a re-render. A refused re-render is logged and returned, and the instance stays up: it must never run silent, and it need not die for it.
 * Every declared role whose mint fails is logged with its reason, on every start.
 * @param [deps]
 * @param deps.err the err
 * @returns
 */
export function startupGhWrapper({ err = (line) => process.stderr.write(line), ...deps }: Parameters<typeof ghWrapperDivergence>[0] & { err?: (line: string) => void } = {}) {
  const wrapper = wrapperOf(deps);
  if (wrapper === null) return { divergence: null, rerendered: null, refused: null, mints: [] };
  const host = deps.host ?? homeHostConfig();
  const divergence = ghWrapperDivergence({ ...deps, host, wrapper });
  const { rerendered, refused } = divergence === null ? { rerendered: null, refused: null }
    : rerenderAtStart(divergence, { ...deps, host, wrapper, err });
  const inputs = wrapperInputsOf(host);
  const mints = appRolesOf(host).map((role) => ({ role, failure: wrapper.mintFailure(inputs, role) }));
  for (const { role, failure } of mints) {
    if (failure !== null) err(`ERROR app role ${role}: its token mint failed: ${failure}\n`);
  }
  return { divergence, rerendered, refused, mints };
}

type StartRerender = NonNullable<Parameters<typeof ghWrapperDivergence>[0]> & { host: Readonly<HostConfig>; wrapper: CodeHostWrapper; err: (line: string) => void };

type RerenderOutcome = { rerendered: string | null; refused: string | null };

function rerenderAtStart(divergence: string, { err, wrapper, ...deps }: StartRerender): RerenderOutcome {
  err(`ERROR gh wrapper: ${divergence}\n`);
  const outcome = rewriteInstalledWrapper(wrapper, deps, (target) => err(`re-rendered ${target} from host.json: ${divergence}\n`));
  if (outcome.refused !== null) err(`ERROR gh wrapper NOT re-rendered: ${outcome.refused}. The instance starts anyway, and no App token is minted until \`atomaut host:install\` is run.\n`);
  return outcome;
}

function rewriteInstalledWrapper(wrapper: CodeHostWrapper, deps: Omit<StartRerender, "err" | "wrapper">, announce: (target: string) => void): RerenderOutcome {
  const file = wrapperFile(wrapper, deps);
  // A start never CREATES the wrapper: a missing file is what `host:install` is for, as the tick has always said (`rerenderGhWrapper`).
  if (textOf(file.target, deps.read ?? readFileSync) !== null) return rewriteWrapper(file, { host: deps.host, read: deps.read, wrapper }, announce);
  return { rerendered: null, refused: `there is no wrapper at ${file.target}, and a start does not create the file every agent's PATH resolves` };
}

function rewriteWrapper(file: ReturnType<typeof wrapperFile>, writeDeps: WrapperWrite, announce: (target: string) => void): RerenderOutcome {
  let rerendered: string | null = null;
  try {
    rerendered = writeShippedWrapper(file, writeDeps);
    return announced(rerendered, announce);
  } catch (cause) {
    return { rerendered, refused: String((cause as Error)?.message ?? cause).split("\n")[0] };
  }
}

function announced(target: string, announce: (target: string) => void): RerenderOutcome {
  announce(target);
  return { rerendered: target, refused: null };
}

/** The Apps a host declares, as the roles `GITHUB_ROLES` names that are `github-apps`. */
function appRolesOf(host: Readonly<HostConfig>): GithubRole[] {
  return GITHUB_ROLES.filter((role) => roleIdentity(host, role).mode === "github-apps");
}

// --- agent-org#790: A MERGED `github.identity` SWITCH TAKES EFFECT ON THE NEXT TICK, NOT WHEN SOMEBODY REMEMBERS `host:install`
//
// MEASURED 2026-10-10 (a11ign#4906): the switch merged at 22:18:30Z; the installed wrapper had been rendered at 22:05Z, so `app_declared()` was empty and every call kept
// going to the shared account until a session re-ran `host:install` at 22:20Z. `host:check` said `gh: DIVERGED` the whole time and nothing reads it after a merge. A declared
// app role that is not in effect is the one drift whose cost is silent and immediate (the workers' gate sees through the app's pool or it does not), so it is the one
// drift the tick mends itself, and ONLY that file: the unit files, the other owned files and every service are left alone, so a tick never restarts anything for this.

// --- agent-org#1247: A NEW IDENTITY GOES LIVE ON THE CANARY REPOSITORY FIRST, AND WIDENS ONLY ON A PROOF READING
//
// A `github-apps` role the host declares is installed for the canary repository and no wider until a proof reading says its effect was there. A proof is ONE reading, written
// once and never rewritten: who, repository, PR, reviewDecision before and after the approval, and the time. It counts only when the approval MOVED the PR to APPROVED, by the
// role's own machine identity, on the canary repository. A reading that ends at REVIEW_REQUIRED does not count, and neither does a grant read from a permission field: the
// thing proven is the effect on the PR, not the permission.

/** One reading of a canary's effect. `reviewDecisionBefore` and `reviewDecisionAfter` are the PR's `reviewDecision` either side of the approval. */
export type IdentityProofReading = { who: string; repository: string; pr: number; reviewDecisionBefore: string | null;
  reviewDecisionAfter: string | null; at: string; };

/** Where the readings are kept on this host: one file, a map from role to its readings in the order they were written. */
export function identityProofFile(where: { host?: HostConfig; home?: string; env?: Record<string, string | undefined>; } = {}): string {
  return stateEntryPath("identity-canary-proofs.json", where);
}

/** Either the role may widen, or it stays on `scope` and `missing` names the proof it lacks. */
export type WideningDecision = { widen: true; } | { widen: false; scope: string; missing: string; };

/**
 * WHETHER A ROLE'S IDENTITY MAY WIDEN, and where it stays until it may. A `user-accounts` role is not a new identity and widens as it always has. A `github-apps` role stays
 * on the canary repository, and widens only when a reading on record for THAT role counts. The refusal names the proof it lacks, so the one who reads it knows what to produce.
 * @param role @param {{ host: HostConfig, canary: string, file: string, read?: typeof readFileSync }} deps @returns {WideningDecision}
 */
export function widenIdentity(role: GithubRole, { host, canary, file, read = readFileSync }: { host: HostConfig; canary: string; file: string; read?: typeof readFileSync; }): WideningDecision {
  const identity = roleIdentity(host, role);
  if (identity.mode === "user-accounts") return { widen: true };
  const readings = identityProofs(file, read)[role] ?? [];
  if (readings.some((reading) => countsAsProof(reading, { canary, identity }))) return { widen: true };
  const why = readings.length === 0 ? `none is on record in ${file}`
    : `${readings.length} on record in ${file}, and none moved the PR from not-APPROVED to APPROVED by ${identity.slug ?? "the role's app"}[bot] on ${canary}`;
  return { widen: false, scope: canary, missing: `refused: github.identity.${role} stays on ${canary} until a proof reading counts for it; ${why}` };
}

/**
 * Whether ONE reading proves the identity's effect on the canary: a real PR on the canary repository, `who` the role's own `[bot]` (its slug when the host names one),
 * and a move from not-APPROVED to APPROVED. Anything else is a reading of the record, not a proof.
 * @param reading @param {{ canary: string, identity: Readonly<AppIdentity> }} where @returns {boolean}
 */
export function countsAsProof(reading: IdentityProofReading, { canary, identity }: { canary: string; identity: Readonly<AppIdentity>; }): boolean {
  const bot = identity.slug === undefined ? /\[bot\]$/i.test(reading.who) : reading.who.toLowerCase() === `${identity.slug}[bot]`.toLowerCase();
  return reading.repository === canary && Number.isInteger(reading.pr) && reading.pr > 0 && bot
    && reading.reviewDecisionBefore !== "APPROVED" && reading.reviewDecisionAfter === "APPROVED";
}

/**
 * The readings on record. A file that is missing is an EMPTY record: nothing has been proven. A file that is present and does not parse is a REFUSAL, not an empty
 * record, because writing over it would lose every reading it holds.
 * @param file @param {typeof readFileSync} [read] @returns {Partial<Record<GithubRole, IdentityProofReading[]>>}
 */
export function identityProofs(file: string, read: typeof readFileSync = readFileSync): Partial<Record<GithubRole, IdentityProofReading[]>> {
  const text = textOf(file, read);
  if (text === null) return {};
  const refusal = new HostConfigRefusal("identity-canary-proofs", "the proof file is present and does not parse as a map of role to readings, so it is refused rather than overwritten", file);
  const parsed = parsedOrRefused(text, refusal);
  // A role's value must be an array of readings, and each reading must have the fields it is read by: any other shape is refused here, so nothing downstream reads a value it cannot use.
  const shaped = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
    && Object.values(parsed).every((readings) => Array.isArray(readings) && readings.every(isIdentityProofReading));
  if (!shaped) throw refusal;
  return parsed as Partial<Record<GithubRole, IdentityProofReading[]>>;
}

/** Whether a parsed value has every field of an `IdentityProofReading`, each of its type. A `null` or a partial object is not a reading. */
function isIdentityProofReading(value: unknown): value is IdentityProofReading {
  if (value === null || typeof value !== "object") return false;
  const reading = value as Record<string, unknown>;
  const decision = (field: unknown) => field === null || typeof field === "string";
  return typeof reading.who === "string" && typeof reading.repository === "string" && typeof reading.pr === "number"
    && decision(reading.reviewDecisionBefore) && decision(reading.reviewDecisionAfter) && typeof reading.at === "string";
}

/**
 * Write one reading for a role, ATOMICALLY, as the file's next entry. Written ONCE: the same reading (same PR, time and bot) already on record is refused rather than written
 * again. A reading that does not count is still recorded: it is the record of what happened, and it does not widen anything.
 * @param role @param {IdentityProofReading} reading
 * @param reading the identity proof reading to write for the role, refused when the same PR, time and bot are already on record
 * @returns the file written
 */
export function recordIdentityProof(role: GithubRole, reading: IdentityProofReading, { file, read = readFileSync, mkdir = mkdirSync, write = writeFileSync,
  chmod = chmodSync, rename = renameSync }: { file: string; read?: typeof readFileSync; mkdir?: typeof mkdirSync; write?: typeof writeFileSync;
  chmod?: typeof chmodSync; rename?: typeof renameSync; }): string {
  const proofs = identityProofs(file, read);
  const held = proofs[role] ?? [];
  if (held.some((on) => on.pr === reading.pr && on.at === reading.at && on.who === reading.who)) {
    throw new HostConfigRefusal(`github.identity.${role}`, `the reading for PR ${reading.pr} at ${reading.at} is already on record, and a proof is written once`, file);
  }
  const text = `${JSON.stringify({ ...proofs, [role]: [...held, reading] }, null, 2)}\n`;
  writeOwnedFile({ target: file, mode: 0o644, text, mkdir, write, chmod, rename });
  return file;
}

/** The mint's reason as the report names it: the failed mint's time, reason and exit status, or the reading that the ledger holds none (an absence, not a failure). */
const mintReport = (mint: MintFailure | null): string => mint === null ? "no app-token incident in the ledger"
  : `the mint failed at ${mint.at}: ${mint.reason}${mint.exit === null ? "" : ` (exit ${mint.exit})`}`;

/**
 * THE DETECTOR FOR THE CASE WHERE THE RE-RENDER DID NOT TAKE EFFECT (agent-org#790): a role `host.json` declares `github-apps` whose calls, for ten minutes, were none of them as its app
 * (a mint that fails falls back to the shared account by design, so the wrapper works and the app is silently not in use). Reads each account's call ledger, asks `appRoleSilent`, and
 * files each role through `recordFailures`, which skips an episode it already holds: a standing one is one line however many ticks see it. A host that declares no app reads nothing at all.
 *
 * AN UNREADABLE LEDGER IS SAID AND NOT COUNTED: no file is a role that made no call (`appRoleSilent` returns nothing for it), and a file that fails to read is reported on `err`, never a
 * silent role. Never throws: a recorder can only ever be missing an event, never stop the tick that called it.
 * @param [deps]
 * @param deps.host the HostConfig
 * @param deps.now the number
 * @param deps.read the read
 * @param deps.logPath the string
 * @param deps.record the record
 * @param deps.err AN UNREADABLE LEDGER IS SAID AND NOT COUNTED: no file is a role that made no call (`appRoleSilent` returns nothing for it), and a file that fails to read is reported on `err`, never a silent role.
 * @returns the roles it found silent, recorded or not
 */
export function tickAppRoleSilent({ host = homeHostConfig(), now = Date.now(), read = readFileSync, logPath, record = recordFailures,
  err = (line) => process.stderr.write(line) }: { host?: HostConfig; now?: number; read?: typeof readFileSync; logPath?: string;
    record?: typeof recordFailures; err?: (line: string) => void; } = {}): SilentRole[] {
  try {
    return recordSilentRoles({ host, now, read, logPath, record, err });
  } catch (cause) {
    err(`app-role-silent: could not read the declaration: ${String((cause as Error)?.message ?? cause).split("\n")[0]}\n`);
    return [];
  }
}

type SilentRoleTick = { host: HostConfig; now: number; read: typeof readFileSync; logPath?: string; record: typeof recordFailures; err: (line: string) => void };

function recordSilentRoles({ host, now, read, logPath, record, err }: SilentRoleTick): SilentRole[] {
  const declared = GITHUB_ROLES.filter((role: GithubRole) => roleIdentity(host, role).mode === "github-apps");
  if (declared.length === 0) return [];
  const silent = appRoleSilent(ledgerSources(host, { read, err }), declared, now);
  for (const { role, calls, lastApp, mint } of silent) {
    err(`app-role-silent: ${role} is declared github-apps and made ${calls} call(s) in 10 minutes, none as app:${role} (its last app line: ${lastApp ?? "none in the ledger"}); ${mintReport(mint)}\n`);
  }
  if (silent.length > 0) record({ logPath: logPath ?? stateEntryPath(FAILURE_LEDGER_FILE, { host }), events: appRoleSilentEvents(silent), now });
  return silent;
}

function ledgerSources(host: HostConfig, { read, err }: Pick<SilentRoleTick, "read" | "err">): LedgerSource[] {
  return ([["workers", host.gh.workers], ["managers", host.gh.leads]] as const).flatMap(([role, dir]) => {
    const path = join(dir, "gh", "gh-calls.tsv");
    try {
      return [{ role, lines: String(read(path, "utf8")).split("\n") }];
    } catch (cause) {
      if ((cause as { code?: string }).code !== "ENOENT") err(`app-role-silent: could not read ${path}: ${String((cause as Error)?.message ?? cause).split("\n")[0]}\n`);
      return [];
    }
  });
}

// --- #3316: THE REVIEWERS' DOOR IS A COPY ON THE HOST, SO IT IS COMPARED AND INSTALLED LIKE THE WRAPPER
//
// MEASURED 2026-10-03 on #3311. `reviewer-3311` finished a review and could not post it: the installed
// `~/reviewer/bin/pr-review-verdict` was 7,227 bytes against a 15,704-byte source. It PREDATED #3030 (one write per
// verdict) and #3050/#3199 (refuse a second review at an equal patch), so the door the reviewers RAN was not the
// one that was reviewed and tested. `install-reviewer-bin.sh` (#2193) existed and nothing called it; #2972's
// cut-over moved the source out of the repository that carried the install and reopened the drift #2193 closed.

/** The door as the code host ships it, and the installer that puts it where it runs (A11-160: the door posts verdicts through GitHub, so it is the GitHub plugin's), or undefined for a code host that ships none. */
const verdictDoor = (): VerdictDoor | undefined => activeCodeHost().verdictDoor;

/**
 * The door against the repository's: nothing when CURRENT. `host:install` runs the installer, so its remedy line is honest here.
 * @param [deps]
 * @returns
 */
export function reviewerDoorDrift(deps: Parameters<typeof reviewerDoorState>[0] = {}): Finding[] {
  if (deps.source === undefined && verdictDoor() === undefined) return [];
  const { state, target, shippedBytes, installedBytes } = reviewerDoorState(deps);
  if (state === "CURRENT") return [];
  const detail = {
    "SOURCE UNREADABLE": "the repository's pr-review-verdict.sh could not be read, so the installed door cannot be compared to it.",
    "NOT INSTALLED": `the repository ships the reviewers' door and this host has none at ${target}: a reviewer cannot post a verdict.`,
    DRIFTED: `the installed door is ${installedBytes} bytes and the shipped one ${shippedBytes}: reviewers run a door that was not the one `
      + "reviewed and tested (#3316). `host:install` runs install-reviewer-bin.sh, which keeps the previous copy beside it as `.bak-<stamp>`.",
  }[state];
  return [{ unit: target, problem: state, detail }];
}

/**
 * Is the installed door the shipped one: `CURRENT`, `DRIFTED` (present and different), `NOT INSTALLED`, or `SOURCE UNREADABLE` --
 * which is NOT the same as drifted, because two unreadable files must not compare equal.
 * @param [deps]
 * @returns
 */
export function reviewerDoorState(deps: Parameters<typeof reviewerDoorPath>[0] & { read?: typeof readFileSync; source?: string; } = {}): { state: "CURRENT" | "DRIFTED" | "NOT INSTALLED" | "SOURCE UNREADABLE"; target: string; shippedBytes: number; installedBytes: number | null; } {
  const { read = readFileSync, source = verdictDoor()?.source } = deps;
  const target = reviewerDoorPath(deps);
  const shipped = source === undefined ? null : textOf(source, read);
  const installed = textOf(target, read);
  const bytes = (text: string | null) => (text === null ? null : Buffer.byteLength(text));
  const state = shipped === null ? "SOURCE UNREADABLE" : installed === null ? "NOT INSTALLED" : installed === shipped ? "CURRENT" : "DRIFTED";
  return { state, target, shippedBytes: bytes(shipped) ?? 0, installedBytes: bytes(installed) };
}

/**
 * Install the door by running the installer the repository ships, with the destination THIS file decided so the check and the install
 * cannot name two places. The installer reads the copy back and fails unless it is byte-identical, which is why this does not reimplement it.
 * `onlyChanged` leaves a door that is CURRENT alone (the org's own unattended pass, A11-354), and a door it replaces has its changed lines said before the installer keeps the previous copy.
 * @param [deps]
 * @returns the path it installed, or null when the code host ships no door or the door was already current and `onlyChanged` was given
 */
export function reviewerDoorInstall(deps: Parameters<typeof reviewerDoorPath>[0] & { run?: (file: string, args: string[]) => string; out?: (line: string) => void; onlyChanged?: boolean; read?: typeof readFileSync; } = {}): string | null {
  const { run = (file, args) => execFileSync("bash", [file, ...args], { encoding: "utf8" }), out = (line) => process.stdout.write(line), onlyChanged = false, read = readFileSync } = deps;
  const door = verdictDoor();
  if (door === undefined) return null;
  const target = reviewerDoorPath(deps);
  const { state } = reviewerDoorState({ ...deps, read, source: door.source });
  if (onlyChanged && state === "CURRENT") return null;
  if (state === "DRIFTED") for (const line of changedLines(textIfThere(target, read) ?? "", textIfThere(door.source, read) ?? "")) out(`  ${target}: ${line}\n`);
  out(run(door.installer, [target]));
  return target;
}

// --- agent-org#1268: THE SKILL THE REVIEWER REVIEWS WITH
//
// The reviewer is a Codex session, and Codex loads a skill from `~/.codex/skills/<name>/` and runs one when the prompt NAMES it. The skill is shipped in
// this repository (`src/skills/row-review/`) and `host:install` copies it there, so the order's sentence and the file it names cannot be two things: `host:check`
// reports a copy that is missing or differs from the shipped one, the way it reports the reviewers' door. The ORDER names it only behind `review.rowReviewSkill`
// (`pr-orders.ts`); installing it changes nothing a reviewer reads until that flag is on.

/** The skill as the repository ships it: a directory, copied whole. `LICENSE` is upstream's MIT text, which the adaptation must carry. */
export const ROW_REVIEW_SKILL_SOURCE = fileURLToPath(new URL("../skills/row-review/", import.meta.url));
/** The files of the skill, by name: a file there that is not listed is not the skill's and is neither compared nor written. */
export const ROW_REVIEW_SKILL_FILES: readonly string[] = Object.freeze(["SKILL.md", "LICENSE"]);

/**
 * The transcript directory Claude Code keeps for a working directory: every `/` and `.` becomes `-`.
 */
const transcriptDir = (cwd: string) => cwd.replace(/[/.]/g, "-");

/** The tail of a transcript is enough to say what model answered last, and a transcript can run to megabytes. */
const TRANSCRIPT_TAIL_BYTES = 262_144;

export type SessionModelDeps = { sessions?: ReturnType<typeof liveClaudeSessions>, projectsDir?: string, tail?: (path: string) => string, declared?: Record<string, { id: string }>, rowLabels?: (row: number) => readonly string[] | null, seatModels?: () => Readonly<Record<string, string>> | null,
  /** The keys of the trackers beyond the first that the project declares: the only keys a `worker-<key>-<n>` can carry. Defaults to the declaration's own, {@link readTrackerKeys}. */
  trackerKeys?: () => readonly string[] };

/** Sessions whose model could not be read: reported, never counted. @param {SessionModelDeps} [deps] @returns {Finding[]} */
export function sessionModelNotes(deps: SessionModelDeps = {}): Finding[] {
  return readSessionModels(deps).filter((r) => r.model === null).map(({ name, path }) => ({
    unit: `session ${name}`, problem: "MODEL UNKNOWN",
    detail: `no assistant message could be read from ${path}, so its model is unknown rather than correct.` }));
}

/**
 * A RESUMED SESSION KEEPS ITS SAVED MODEL (#2783). 2026-09-29: the chairman moved the org to Sonnet 5.5 and the three
 * standing sessions, restarted with `--resume`, came back on Sonnet 5 -- `settings.json`'s `model` is read for a FRESH
 * session and herdr resumes as a bare `claude --resume <uuid>`, so no launch flag can hold it (the wall `permissionModeDrift`
 * met). The org launches no resume of its own (`git grep -e --resume -- packages/agent-org` finds only comments and
 * the tmp pruner's read of one), so there is no `--model` to add.
 *
 * SO IT READS, AND SAYS SO: each live Claude session's transcript (`~/.claude/projects/<cwd>/<session id>.jsonl`) names
 * the model of its last answer. A session whose model is not one `DECLARED_CLAUDE_MODELS` names is a finding (a worker on a `tier:haiku`
 * row is expected on Haiku instead, {@link expectedModels}). THE REMEDY
 * IS `/model <alias>` IN THAT SESSION, which this cannot do.
 *
 * TWO LIMITS, STATED. A session switched with `/model` still reads as its old model until its next answer, so a finding
 * on a session that has just been switched clears itself on the next turn. A session with no assistant message yet (one
 * just cleared, as `product-manager` was when this was first run against the live host) is NOT a finding -- the gate wakes
 * a session on any finding, and "has not answered yet" is nothing to wake anybody for -- but it is reported as a NOTE
 * ({@link sessionModelNotes}), because absence of a reading is not a clean one.
 * @param [deps]
 * @param deps.sessions the sessions
 * @param deps.projectsDir the projectsDir
 * @param deps.tail the tail
 * @returns
 */
export function readSessionModels({ sessions = liveClaudeSessions(), projectsDir = `${process.env.HOME ?? ""}/.claude/projects`,
  tail = readTail }: SessionModelDeps = {}): { name: string; path: string; model: string | null; }[] {
  return (sessions ?? []).map(({ name, cwd, sessionId }) => {
    const path = join(projectsDir, transcriptDir(cwd), `${sessionId}.jsonl`);
    try {
      return { name, path, model: lastModelIn(tail(path)) };
    } catch {
      return { name, path, model: null };  // no transcript yet: the same state as one with no answer in it
    }
  });
}

/** @param path @returns {string} the last {@link TRANSCRIPT_TAIL_BYTES} bytes */
function readTail(path: string): string {
  const fd = openSync(path, "r");
  try {
    return tailOf(fd);
  } finally {
    closeSync(fd);
  }
}

function tailOf(fd: number): string {
  const { size } = fstatSync(fd);
  const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
  const buffer = Buffer.alloc(length);
  readSync(fd, buffer, 0, length, size - length);
  return buffer.toString("utf8");
}

/**
 * Every live Claude session herdr knows, as `{ name, cwd, sessionId }`, or `null` when herdr could not be asked --
 * never `[]`, which would read as "nothing is running". Codex reviewers are a different product and are left out.
 * @param [run]
 * @returns
 */
export function liveClaudeSessions(run: (args: string[]) => string = (args) => herdrRun(args)): { name: string; cwd: string; sessionId: string; }[] | null {
  try {
    return claudeSessionsIn(JSON.parse(run(["--session", "org", "agent", "list"]))?.result?.agents);
  } catch {
    return null;
  }
}

function claudeSessionsIn(agents: unknown): ReturnType<typeof liveClaudeSessions> {
  if (!Array.isArray(agents)) return null;
  return agents.filter((a) => a.agent === "claude" && a.agent_session?.value)
    .map((a) => ({ name: String(a.name ?? a.pane_id), cwd: String(a.cwd ?? ""), sessionId: String(a.agent_session.value) }));
}

export type SeatDeps = { seats?: string[] | null, agents?: ReturnType<typeof readAgents> };

/** What could not be read, named: an unknown is a note and never a clean reading. @param {SeatDeps} [deps] @returns {Finding[]} */
export function persistentSeatNotes(deps: SeatDeps = {}): Finding[] {
  const { seats, agents } = readSeats(deps);
  const unread = [...seats === null ? ["the roster (sessions.json)"] : [], ...agents === null ? ["herdr's workspace listing"] : []];
  return unread.length === 0 ? [] : [{ unit: "persistent seats", problem: "UNKNOWN",
    detail: `${unread.join(" and ")} could not be read, so whether every persistent seat is running is unknown rather than yes.` }];
}

/**
 * A PERSISTENT SEAT THE ROSTER NAMES AND HERDR DOES NOT LIST (#3539). A roster entry is not a process: the routing sends the chairman's
 * messages to `liaison` the moment its entry exists, and on 2026-10-04 the seat was absent and his message was refused. The work tick
 * starts an absent seat ({@link startAbsentSeats}); this is the reading that says one is not running, and the gate offers a finding.
 *
 * `roster` and `agents` are what was read, or `null` for what could not be: THEY ARE NOTHING HERE, never `[]`, so a roster or a herdr that
 * could not be asked reads as unknown ({@link persistentSeatNotes}) and never as every seat present.
 * @param [deps]
 * @param deps.seats the seats
 * @param deps.agents `roster` and `agents` are what was read, or `null` for what could not be: THEY ARE NOTHING HERE, never `[]`, so a roster or a herdr that could not be asked reads as unknown ({@link persistentSeatNotes}) and never as every seat present.
 * @returns
 */
export function readSeats({ seats, agents }: SeatDeps = {}): { seats: string[] | null; agents: ReturnType<typeof readAgents>; } {
  /** @returns */
  const rosterSeats = (): string[] | null => { try { return persistentRoles(); } catch { return null; } };
  return { seats: seats === undefined ? rosterSeats() : seats, agents: agents === undefined ? readAgents() : agents };
}
