import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync, renameSync, chmodSync, openSync, fstatSync, readSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { activeCodeHost } from "../plugins/active.ts";
import type { CodeHostWrapper, VerdictDoor } from "../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import { reviewerDoorPath } from "../reviewer/reviewer-door-path.ts";
import { agreementReport } from "../lib/tool-version-agreement.ts";
import { appRoleSilent, appRoleSilentEvents, type LedgerSource, type MintFailure, type SilentRole } from "../app-role-silent.ts";
import { FAILURE_LEDGER_FILE, recordFailures } from "../failure-ledger.ts";
import { readAgents, herdrRun } from "../herdr-agents.ts";
import { persistentRoles } from "../project-roles.ts";
import { kernelNotes } from "../host-kernel.ts";
import { type AppIdentity, GITHUB_ROLES, type GithubRole, HostConfigRefusal, homeHostConfig, roleIdentity, stateEntryPath } from "../host-config.ts";
import { compileCacheNotes, endedOnPurpose, hostIdentityNotes, ownedIdentityFiles, readToolVersionAgreement, requiredWrapper, seatWrapperNotes, type Finding, unitState, wrapperFile, wrapperOf } from "./host-drift-findings-and-notes.ts";
import { shippedUnitNames, textOf, type HostConfig } from "./shipped-unit-texts-and-declarations.ts";
import { changedLines, keepPrevious, textIfThere } from "./keep-previous.ts";

/**
 * The reading when no runner is behind: reported, never a failure, and never silent (an unreadable runner is named).
 * @param reading the atomaut versions reading, or null when none was taken
 * @returns the findings
 */
export function toolVersionNotes(reading: ReturnType<typeof readToolVersionAgreement>): Finding[] {
  if (reading === null || reading.result.signals.length > 0) return [];
  return [{ unit: "atomaut versions", problem: "READING", detail: agreementReport(reading.result, reading.now) }];
}

/** Every note `host:check` reports beside its findings; none of them is a failure. @returns the findings */
export function hostNotes(): Finding[] {
  return [...hostIdentityNotes(), ...compileCacheNotes(), ...seatWrapperNotes(), ...sessionModelNotes(), ...persistentSeatNotes(), ...windowEndNotes(), ...kernelNotes()];
}

/**
 * A disabled timer is quiet on purpose: `unitDrift` says nothing about it, and silence would read the same as a timer nobody looked at.
 * @param deps the unit reads, as `unitState` takes them
 * @returns the findings
 */
export function windowEndNotes(deps: Parameters<typeof unitState>[1] = {}): Finding[] {
  return shippedUnitNames(deps).filter((unit) => unit.endsWith(".timer")).map((unit) => unitState(unit, deps))
    .filter(endedOnPurpose).map((state) => ({ unit: state.unit, problem: "EXPECTED DISABLED -- ITS WINDOW ENDED",
      detail: `its window record holds a \`stop\` row (${state.windowEnded?.cause}, ${state.windowEnded?.ticks} ticks, ${state.windowEnded?.at}) `
        + "and no marker newer than it, so `disabled` is where it was meant to end. Not a failure: `host:install` skips it "
        + "(`SKIPPED -- its window ended`), and it is armed again by `shadow-window.ts --arm`, after which this note goes and `NOT ENABLED` returns if it is still off." }));
}

/**
 * Write every owned identity file, each ATOMICALLY (a temp file in the same directory, then a rename): `gh`
 * is executed by every agent, so a half-written copy is a broken `gh` for the whole org for as long as the
 * write takes. IDEMPOTENT, like `hostUnitsInstall`. Refuses rather than writing an unreadable source, and refuses the `gh` wrapper that
 * `writeGhWrapper` refuses, unless `allowNoApps` says the host really dropped its Apps. The org's own pass (`onlyChanged`) goes on past a refusal,
 * so a refused `gh` wrapper does not keep the launcher from being installed.
 * @param deps where the identity files go, and the file system calls that write them
 * @param deps.mkdir creates the directory the files are in
 * @param deps.write writes each temp file
 * @param deps.chmod sets the mode on each temp file
 * @param deps.rename moves each temp file over its target
 * @param deps.out where progress lines go, stdout by default
 * @param deps.allowNoApps lets a wrapper that names no App be written, when the host really dropped its Apps
 * @param deps.onlyChanged leaves a file that is already current alone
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
      if (!onlyChanged) throw error;
      return noteRefusal(refused, error);
    }
  });
  if (refused.length > 0) throw new Error(refused.join("; "));
  return written;
}

type IdentityInstall = {
  where: NonNullable<Parameters<typeof ownedIdentityFiles>[0]>; wrapper: CodeHostWrapper | null; gh: string | null; onlyChanged: boolean; allowNoApps: boolean;
  mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; out: (line: string) => void;
};

/**
 * Writes one owned file and keeps its previous copy only after the write, so a `gh` wrapper that `writeGhWrapper` refuses leaves no copy beside a file that was not replaced.
 * @param file the owned file: its label, target path, mode, expected text and any move note
 * @param file.label the name the file is reported by
 * @param file.target the path the file is written to
 * @param file.mode the file mode
 * @param file.expected the text the file must hold, or null when the shipped copy could not be read
 * @param file.moved a line printed after the install, when set
 * @param install the install's writers and options
 */
function installOwnedFile({ label, target, mode, expected, moved }: ReturnType<typeof ownedIdentityFiles>[number], install: IdentityInstall): string[] {
  if (expected === null) throw new Error(`cannot install ${label}: the shipped copy could not be read`);
  const { where, write, out } = install;
  const previous = textIfThere(target, where.read);
  if (install.onlyChanged && previous === expected) return [];
  writeIdentityFile({ target, mode, text: expected }, install);
  keepPrevious(target, { previous, next: expected }, { read: where.read, write, mode, out: (line) => out(`${line}\n`) });
  out(`installed ${target}\n`);
  if (moved !== undefined) out(`${moved}\n`);
  return [target];
}

function writeIdentityFile(file: { target: string; mode: number; text: string; }, { where, wrapper, gh, allowNoApps, mkdir, write, chmod, rename }: IdentityInstall): void {
  const writers = { mkdir, write, chmod, rename };
  if (wrapper !== null && file.target === gh) writeGhWrapper({ ...file, ...writers, host: where.host ?? homeHostConfig(), allowNoApps, read: where.read, wrapper });
  else writeOwnedFile({ ...file, ...writers });
}

function noteRefusal(refused: string[], error: unknown): string[] {
  refused.push(String((error as Error)?.message ?? error));
  return [];
}

/**
 * One file, ATOMICALLY: a temp file in the same directory, then a rename. `hostIdentityInstall` and `rerenderGhWrapper` write through this one, so there is one definition of "installed".
 * @param options what is written, and the file system calls that write it
 * @param options.target the file to replace
 * @param options.mode the file mode set on the new copy
 * @param options.text the text the file holds
 * @param options.mkdir creates the directory the file is in
 * @param options.write writes the temp file
 * @param options.chmod sets the mode on the temp file
 * @param options.rename moves the temp file over the target
 */
export function writeOwnedFile({ target, mode, text, mkdir, write, chmod, rename }: { target: string; mode: number; text: string;
    mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; }): void {
  mkdir(dirname(target), { recursive: true });
  const temp = `${target}.installing`;
  write(temp, text);
  chmod(temp, mode);
  rename(temp, target);
}

/**
 * THE ONE WRITER OF `gh`: write the routing wrapper `text` to `target`, ATOMICALLY, or refuse and write nothing. Every path that puts this file on the host goes through here.
 * The wrapper of the activated code host says whether the write may happen (`refusal`: the text names no App
 * while `host` declares `github-apps` roles, would drop the Apps the installed copy names unless `allowNoApps`, runs its minter from a temporary directory, or, in a test run, is inside the real home's bin
 * directory). A test run may not write the real home's bin directory at all (`ATOMAUT_UNDER_TEST`, set by the rstest config).
 * A refusal is a `HostConfigRefusal` and never a partial write. The tick turns it into a note, and the instance's start-up and `doctor` say it.
 * @param options what to write and where, and the file system calls that write it
 * @param options.target the path of the `gh` wrapper
 * @param options.mode the file mode
 * @param options.text the routing wrapper's text
 * @param options.host the host declaration the text is rendered from
 * @param options.allowNoApps lets a wrapper that names no App be written
 * @param options.under flags a test run, which may not write under the real home's bin directory
 * @param options.realBin the real home's bin directory, for the test-run check
 * @param options.wrapper the activated code host's wrapper, which decides the refusal
 * @param options.mkdir creates the directory the wrapper is in
 * @param options.write writes the temp file
 * @param options.chmod sets the mode on the temp file
 * @param options.rename moves the temp file over the target
 * @param options.read reads the installed wrapper
 */
export function writeGhWrapper({ target, mode, text, host, allowNoApps = false, under, realBin, wrapper = requiredWrapper(),
  mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync, rename = renameSync, read = readFileSync }: {
    target: string; mode: number; text: string; host: Readonly<HostConfig>; allowNoApps?: boolean; under?: boolean; realBin?: string; wrapper?: CodeHostWrapper;
    mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; read?: typeof readFileSync;
  }): void {
  const refusal = wrapper.refusal({ inputs: wrapperInputsOf(host), target, text, installed: textOf(target, read), allowNoApps, ...(under === undefined ? {} : { under }), ...(realBin === undefined ? {} : { realBin }) });
  if (refusal !== null) throw new HostConfigRefusal("gh", `${refusal}, so ${target} is not written`, target);
  writeOwnedFile({ target, mode, text, mkdir, write, chmod, rename });
}

/**
 * THE INSTANCE'S START-UP: the detector's reading, LOUDLY (an `ERROR` line), then a re-render of the whole wrapper through `writeGhWrapper` when it has
 * diverged, logged as a re-render. A refused re-render is logged and returned, and the instance stays up: it must never run silent, and it need not die for it.
 * Every declared role whose mint fails is logged with its reason, on every start.
 * @param given the start-up's host and wrapper inputs
 * @param given.err writes each ERROR and re-render line, stderr by default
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

/**
 * Re-renders the installed wrapper when there is one. A start never creates the wrapper, since a missing file is what `host:install` is for.
 * @param wrapper the activated code host's wrapper
 * @param deps the host, and the reader the wrapper is found and read with
 * @param announce called with the path of each file it re-renders
 */
function rewriteInstalledWrapper(wrapper: CodeHostWrapper, deps: Omit<StartRerender, "err" | "wrapper">, announce: (target: string) => void): RerenderOutcome {
  const file = wrapperFile(wrapper, deps);
  if (textOf(file.target, deps.read ?? readFileSync) !== null) return rewriteWrapper(file, { host: deps.host, read: deps.read, wrapper }, announce);
  return { rerendered: null, refused: `there is no wrapper at ${file.target}, and a start does not create the file every agent's PATH resolves` };
}

type WrapperWrite = Pick<Parameters<typeof writeGhWrapper>[0], "host" | "read" | "wrapper">;

function rewriteWrapper(file: ReturnType<typeof wrapperFile>, writeDeps: WrapperWrite, announce: (target: string) => void): RerenderOutcome {
  let rerendered: string | null = null;
  try {
    rerendered = writeShippedWrapper(file, writeDeps);
    return announced(rerendered, announce);
  } catch (cause) {
    return { rerendered, refused: String((cause as Error)?.message ?? cause).split("\n")[0] };
  }
}

function writeShippedWrapper({ target, mode, expected }: ReturnType<typeof wrapperFile>, writeDeps: WrapperWrite): string {
  if (expected === null) throw new Error("the shipped copy could not be read");
  writeGhWrapper({ target, mode, text: expected, ...writeDeps });
  return target;
}

function announced(target: string, announce: (target: string) => void): RerenderOutcome {
  announce(target);
  return { rerendered: target, refused: null };
}

/**
 * What is wrong with the installed `gh` wrapper, said as a reason, or `null` when it is the one `host.json` declares: no file, a file that is not the shipped
 * rendering of the declaration, or a table that names no App while the host declares one. The reason says which, so `doctor` and the start-up can name the fix.
 * A code host with no wrapper has nothing to diverge from.
 * @param deps where the wrapper is found, and the host and reader it is compared with
 * @returns the reason, or null
 */
export function ghWrapperDivergence(deps: Parameters<typeof ownedIdentityFiles>[0] & { read?: typeof readFileSync } = {}): string | null {
  const wrapper = wrapperOf(deps);
  if (wrapper === null) return null;
  const host = deps.host ?? homeHostConfig();
  const { read = readFileSync } = deps;
  const { target } = wrapperFile(wrapper, { ...deps, host });
  return wrapper.divergence(wrapperInputsOf(host), { target, installed: textOf(target, read) });
}

/**
 * The Apps a host declares, as the roles `GITHUB_ROLES` names that are `github-apps`.
 * @param host the host config whose role modes are read
 */
function appRolesOf(host: Readonly<HostConfig>): GithubRole[] {
  return GITHUB_ROLES.filter((role) => roleIdentity(host, role).mode === "github-apps");
}

/**
 * THE TICK'S TURN AT IT, as `host:check --json` notes: `[]` when nothing was written. A render that REFUSES (a `host.json` the tool cannot read, a template with a placeholder no value
 * fills) is said as a note and never thrown, because the gate reads this process and an exception here would make every tick report the host as unaskable.
 * A declared app role that is not in effect is the one drift whose cost is silent, so the tick mends that one file and restarts nothing for it.
 * @param given the tick's re-render inputs
 * @param given.err writes each note line, stderr by default
 * @returns the findings
 */
export function tickRerenderGhWrapper({ err = (line) => process.stderr.write(line), ...deps }: Parameters<typeof rerenderGhWrapper>[0] & { err?: (line: string) => void; } = {}): Finding[] {
  try {
    return rerenderFindings(rerenderGhWrapper(deps), err);
  } catch (cause) {
    err(`could not re-render the gh wrapper: ${String((cause as Error)?.message ?? cause).split("\n")[0]}\n`);
    return [];
  }
}

function rerenderFindings(target: string | null, err: (line: string) => void): Finding[] {
  if (target === null) return [];
  err(`re-rendered ${target}: its identity block was not the one host.json declares (agent-org#790)\n`);
  return [{ unit: target, problem: "RE-RENDERED -- ITS IDENTITY DID NOT MATCH host.json",
    detail: "the installed `gh` carried a `github.identity` block other than the declared one, so this tick wrote it again from the shipped template (the same render `host:install` does "
      + "for this file) and touched no other file. Not a failure: it is what lets a merged switch take effect without anybody re-running `host:install`." }];
}

/**
 * Re-render `~/.local/bin/gh` when its identity block is not the one `host.json` declares, and say whether it did. The WHOLE wrapper is written, as `host:install` writes it (a half-patched
 * file is a wrapper nobody reviewed), but only when the identity block differs: any other divergence is still `host:check`'s to report and `host:install`'s to fix, so a release
 * that changed an unrelated line of the template does not have every tick racing to write it.
 *
 * NOT WRITTEN, each for its own reason: no wrapper installed (that is `NOT INSTALLED`, and a tick has no business creating the file every agent's PATH resolves); a shipped copy or a
 * template that cannot be rendered (`hostIdentityDrift` says `SHIPPED COPY UNREADABLE`, and an empty `gh` on every PATH is worse than a stale one); a wrapper with no identity block
 * on a host that declares no app (the two behave the same, so there is nothing to take effect). The wrapper says which of these an installed copy is (`identityStale`).
 * The tick never passes `allowNoApps`, so a refused write throws, and `tickRerenderGhWrapper` says it as a note.
 * @param deps where the wrapper is, and the host, reader and file system calls it is written with
 * @param deps.mkdir creates the directory the wrapper is in
 * @param deps.write writes the temp file
 * @param deps.chmod sets the mode on the temp file
 * @param deps.rename moves the temp file over the wrapper
 * @returns the path it wrote, or `null` when it wrote nothing
 */
export function rerenderGhWrapper({ mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync, rename = renameSync, ...where }:
    Parameters<typeof ownedIdentityFiles>[0] & { mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; } = {}): string | null {
  const wrapper = wrapperOf(where);
  if (wrapper === null) return null;
  const { read = readFileSync } = where;
  const host = where.host ?? homeHostConfig();
  const { target, mode, expected } = wrapperFile(wrapper, { ...where, host });
  if (expected === null) return null;
  const installed = textOf(target, read);
  if (installed === null || !wrapper.identityStale(wrapperInputsOf(host), installed)) return null;
  writeGhWrapper({ target, mode, text: expected, host, mkdir, write, chmod, rename, read, wrapper });
  return target;
}

/** One reading of a canary's effect. `reviewDecisionBefore` and `reviewDecisionAfter` are the PR's `reviewDecision` either side of the approval. */
export type IdentityProofReading = { who: string; repository: string; pr: number; reviewDecisionBefore: string | null;
  reviewDecisionAfter: string | null; at: string; };

/**
 * Where the readings are kept on this host: one file, a map from role to its readings in the order they were written.
 * @param where the host, home directory or environment the state file is found by
 * @param where.host the host config the file is found under
 * @param where.home the home directory to use instead of the environment's
 * @param where.env the environment the home directory is read from
 */
export function identityProofFile(where: { host?: HostConfig; home?: string; env?: Record<string, string | undefined>; } = {}): string {
  return stateEntryPath("identity-canary-proofs.json", where);
}

/** Either the role may widen, or it stays on `scope` and `missing` names the proof it lacks. */
export type WideningDecision = { widen: true; } | { widen: false; scope: string; missing: string; };

/**
 * WHETHER A ROLE'S IDENTITY MAY WIDEN, and where it stays until it may. A `user-accounts` role is not a new identity and widens as it always has. A `github-apps` role stays
 * on the canary repository, and widens only when a reading on record for THAT role counts. The refusal names the proof it lacks, so the one who reads it knows what to produce.
 * @param role the role whose identity may widen
 * @param deps the host, canary repository, proof file and reader
 * @param deps.host the host config that declares the role
 * @param deps.canary the canary repository's name
 * @param deps.file the file the proof readings are kept in
 * @param deps.read the file reader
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
 * and a move from not-APPROVED to APPROVED. Anything else is a reading of the record, not a proof. A grant read from a permission field does not count: the thing proven is the effect on the PR, not the permission.
 * @param reading the reading to check
 * @param where the canary repository and the role's identity
 * @param where.canary the canary repository's name
 * @param where.identity the role's app identity
 */
export function countsAsProof(reading: IdentityProofReading, { canary, identity }: { canary: string; identity: Readonly<AppIdentity>; }): boolean {
  const bot = identity.slug === undefined ? /\[bot\]$/i.test(reading.who) : reading.who.toLowerCase() === `${identity.slug}[bot]`.toLowerCase();
  return reading.repository === canary && Number.isInteger(reading.pr) && reading.pr > 0 && bot
    && reading.reviewDecisionBefore !== "APPROVED" && reading.reviewDecisionAfter === "APPROVED";
}

/**
 * The readings on record. A file that is missing is an EMPTY record: nothing has been proven. A file that is present and does not parse is a REFUSAL, not an empty
 * record, because writing over it would lose every reading it holds. Every role's value must be an array of complete readings, so nothing downstream reads a value it cannot use.
 * @param file the file the readings are kept in
 * @param read the file reader
 */
export function identityProofs(file: string, read: typeof readFileSync = readFileSync): Partial<Record<GithubRole, IdentityProofReading[]>> {
  const text = textOf(file, read);
  if (text === null) return {};
  const refusal = new HostConfigRefusal("identity-canary-proofs", "the proof file is present and does not parse as a map of role to readings, so it is refused rather than overwritten", file);
  const parsed = parsedOrRefused(text, refusal);
  const shaped = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
    && Object.values(parsed).every((readings) => Array.isArray(readings) && readings.every(isIdentityProofReading));
  if (!shaped) throw refusal;
  return parsed as Partial<Record<GithubRole, IdentityProofReading[]>>;
}

function parsedOrRefused(text: string, refusal: Error): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw refusal;
  }
}

/**
 * Whether a parsed value has every field of an `IdentityProofReading`, each of its type. A `null` or a partial object is not a reading.
 * @param value the parsed JSON value to check
 */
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
 * @param role the role the reading is for
 * @param reading the identity proof reading to write for the role, refused when the same PR, time and bot are already on record
 * @param options where the readings are kept, and the file system calls that write them
 * @param options.file the readings file
 * @param options.read reads the readings file
 * @param options.mkdir creates the directory the file is in
 * @param options.write writes the temp file
 * @param options.chmod sets the mode on the temp file
 * @param options.rename moves the temp file over the readings file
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

/**
 * The mint's reason as the report names it: the failed mint's time, reason and exit status, or the reading that the ledger holds none (an absence, not a failure).
 * @param mint the failed mint from the ledger, or null when it holds none
 */
const mintReport = (mint: MintFailure | null): string => mint === null ? "no app-token incident in the ledger"
  : `the mint failed at ${mint.at}: ${mint.reason}${mint.exit === null ? "" : ` (exit ${mint.exit})`}`;

/**
 * THE DETECTOR FOR THE CASE WHERE THE RE-RENDER DID NOT TAKE EFFECT: a role `host.json` declares `github-apps` whose calls, for ten minutes, were none of them as its app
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

/**
 * The door as the code host ships it, and the installer that puts it where it runs, or undefined for a code host that ships none.
 * The door posts verdicts through GitHub, so the GitHub plugin owns it.
 */
const verdictDoor = (): VerdictDoor | undefined => activeCodeHost().verdictDoor;

/**
 * The door against the repository's: nothing when CURRENT.
 * @param deps where the shipped door and the installed one are read from, by default the host's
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
 * @param deps where the installed door and its shipped source are read from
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
 * `onlyChanged` leaves a door that is CURRENT alone (the org's own unattended pass), and a door it replaces has its changed lines said before the installer keeps the previous copy.
 * @param deps where the door goes, and the runner, output and reader it uses, all optional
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

/**
 * The skill as the repository ships it: a directory, copied whole. `LICENSE` is upstream's MIT text, which the adaptation must carry.
 * `host:check` reports a copy that is missing or differs from it, so the order's sentence and the file it names cannot be two things.
 * Installing it changes nothing a reviewer reads until `review.rowReviewSkill` is on.
 */
export const ROW_REVIEW_SKILL_SOURCE = fileURLToPath(new URL("../skills/row-review/", import.meta.url));
/** The files of the skill, by name: a file there that is not listed is not the skill's and is neither compared nor written. */
export const ROW_REVIEW_SKILL_FILES: readonly string[] = Object.freeze(["SKILL.md", "LICENSE"]);

/**
 * The transcript directory Claude Code keeps for a working directory: every `/` and `.` becomes `-`.
 * @param cwd the working directory of the session
 */
const transcriptDir = (cwd: string) => cwd.replace(/[/.]/g, "-");

/** The tail of a transcript is enough to say what model answered last, and a transcript can run to megabytes. */
const TRANSCRIPT_TAIL_BYTES = 262_144;

export type SessionModelDeps = { sessions?: ReturnType<typeof liveClaudeSessions>, projectsDir?: string, tail?: (path: string) => string, declared?: Record<string, { id: string }>, rowLabels?: (row: number) => readonly string[] | null, seatModels?: () => Readonly<Record<string, string>> | null,
  /** The keys of the trackers beyond the first that the project declares: the only keys a `worker-<key>-<n>` can carry. Defaults to the declaration's own, {@link readTrackerKeys}. */
  trackerKeys?: () => readonly string[] };

/**
 * Sessions whose model could not be read: reported, never counted.
 * @param deps the same reads {@link readSessionModels} takes
 * @returns the findings
 */
export function sessionModelNotes(deps: SessionModelDeps = {}): Finding[] {
  return readSessionModels(deps).filter((r) => r.model === null).map(({ name, path }) => ({
    unit: `session ${name}`, problem: "MODEL UNKNOWN",
    detail: `no assistant message could be read from ${path}, so its model is unknown rather than correct.` }));
}

/**
 * Reads the model each live Claude session last answered with, from its transcript. A resumed session keeps its saved model, and no launch flag can hold it,
 * since herdr resumes with a bare `claude --resume <uuid>`. A session whose model is not one `DECLARED_CLAUDE_MODELS` names is a finding (see {@link expectedModels}),
 * and only `/model <alias>` in that session changes it, which this cannot do.
 * A session switched with `/model` still reads as its old model until its next answer, so its finding clears itself on the next turn.
 * A session with no assistant message yet, or no transcript, is a note and not a finding: the gate wakes a session on any finding, and "has not answered yet" is nothing to wake anybody for.
 * @param deps the live sessions, the projects directory and the transcript reader
 * @param deps.sessions the live Claude sessions herdr lists
 * @param deps.projectsDir the directory Claude Code keeps its transcripts in
 * @param deps.tail reads the last bytes of a transcript
 */
export function readSessionModels({ sessions = liveClaudeSessions(), projectsDir = `${process.env.HOME ?? ""}/.claude/projects`,
  tail = readTail }: SessionModelDeps = {}): { name: string; path: string; model: string | null; }[] {
  return (sessions ?? []).map(({ name, cwd, sessionId }) => {
    const path = join(projectsDir, transcriptDir(cwd), `${sessionId}.jsonl`);
    try {
      return { name, path, model: lastModelIn(tail(path)) };
    } catch {
      return { name, path, model: null };
    }
  });
}

/**
 * Reads the last {@link TRANSCRIPT_TAIL_BYTES} bytes of a transcript.
 * @param path the transcript file
 * @returns the last bytes as text
 */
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
 * The model a transcript's LAST assistant message names, or `null` when none can be read. `<synthetic>` is Claude
 * Code's own placeholder for a message no model produced, so it never counts as the model that is running.
 * @param text the tail of a `.jsonl` transcript
 */
export function lastModelIn(text: string): string | null {
  const lines = text.split("\n");
  for (let lineIndex = lines.length - 1; lineIndex >= 0; lineIndex--) {
    const model = modelOfLine(lines[lineIndex]);
    if (model !== null) return model;
  }
  return null;
}

/**
 * The first line of a tail can start mid-record, and a line being written may be cut short, so neither counts as a model.
 * @param line one line of a transcript
 */
function modelOfLine(line: string): string | null {
  try {
    const model = JSON.parse(line)?.message?.model;
    return typeof model === "string" && model !== "<synthetic>" ? model : null;
  } catch {
    return null;
  }
}

/**
 * Every live Claude session herdr knows, as `{ name, cwd, sessionId }`, or `null` when herdr could not be asked --
 * never `[]`, which would read as "nothing is running". Codex reviewers are a different product and are left out.
 * @param run runs herdr with the arguments given and returns its output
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

/**
 * What could not be read, named: an unknown is a note and never a clean reading.
 * @param deps the roster and herdr reads, each read when not given
 * @returns the findings
 */
export function persistentSeatNotes(deps: SeatDeps = {}): Finding[] {
  const { seats, agents } = readSeats(deps);
  const unread = [...seats === null ? ["the roster (sessions.json)"] : [], ...agents === null ? ["herdr's workspace listing"] : []];
  return unread.length === 0 ? [] : [{ unit: "persistent seats", problem: "UNKNOWN",
    detail: `${unread.join(" and ")} could not be read, so whether every persistent seat is running is unknown rather than yes.` }];
}

/**
 * A roster entry is not a process, so each seat the roster names is also read from herdr. A roster or herdr that could not be asked is `null`, never `[]`,
 * so it reads as unknown and never as every seat present.
 * @param deps the roster and herdr reads, each read when not given
 * @param deps.seats the seats the roster names, or `null` when it could not be read
 * @param deps.agents herdr's agent listing, or `null` when herdr could not be asked
 */
export function readSeats({ seats, agents }: SeatDeps = {}): { seats: string[] | null; agents: ReturnType<typeof readAgents>; } {
  const rosterSeats = (): string[] | null => { try { return persistentRoles(); } catch { return null; } };
  return { seats: seats === undefined ? rosterSeats() : seats, agents: agents === undefined ? readAgents() : agents };
}
