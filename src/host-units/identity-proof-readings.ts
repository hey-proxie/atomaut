/**
 * The readings that prove a `github-apps` identity takes effect on the canary repository, kept one file per host, and the decision whether a role may widen on them.
 */
import { mkdirSync, readFileSync, renameSync, chmodSync, writeFileSync } from "node:fs";
import { type AppIdentity, type GithubRole, HostConfigRefusal, roleIdentity, stateEntryPath } from "../host/host-config.ts";
import { textOf, type HostConfig } from "./shipped-unit-texts-and-declarations.ts";
import { writeOwnedFile } from "./owned-file-write.ts";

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
  const refusal = new HostConfigRefusal("identity-canary-proofs", "the proof file is present and does not parse as a map of role to readings, so it is refused rather than overwritten", { source: file });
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
    throw new HostConfigRefusal(`github.identity.${role}`, `the reading for PR ${reading.pr} at ${reading.at} is already on record, and a proof is written once`, { source: file });
  }
  const text = `${JSON.stringify({ ...proofs, [role]: [...held, reading] }, null, 2)}\n`;
  writeOwnedFile({ target: file, mode: 0o644, text, mkdir, write, chmod, rename });
  return file;
}
