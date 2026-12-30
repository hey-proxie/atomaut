// @ts-check
/**
 * The verifier run of an After-merge check: the request it is queued with, and its outcome as read.
 */
import { type CheckRecord, evidenceRefusal } from "./checks.ts";
import { WAITS_FOR_SHAPE, waitsForOf } from "./due/wait-event.ts";
import type { VerifyOutcome } from "./verify.types.ts";
import { CAPABILITY_CHARS, capabilityOf } from "./verify/capability.ts";
import { WORK_TITLE_CHARS, workTitleOf } from "./work.ts";

const VERIFY_KINDS: readonly unknown[] = ["passed", "failed", "superseded", "cannot-run-here", "read-again", "needs-work"] satisfies readonly VerifyOutcome["kind"][];

/**
 * Whether a verifier run's outcome kind is one of the six it may end on.
 * @param kind the outcome kind the run wrote
 */
const isVerifyKind = (kind: unknown): kind is VerifyOutcome["kind"] => VERIFY_KINDS.includes(kind);

/**
 * The request a verifier run is queued with: the check's id and line, which is all a person sees of it. PURE.
 * @param check the check the run is for
 */
export const verifierRequest = (check: Pick<CheckRecord, "id" | "line">): string => `Verify ${check.id}: ${check.line}`.slice(0, 400);

/**
 * A verifier run's outcome read from its parsed file: its kind and one line of evidence (or the reason, for superseded), or why it is not one. PURE.
 * @param outcome the outcome as the run wrote it, parsed
 */
export function verifyOutcomeOf(outcome: Readonly<Record<string, unknown>>): VerifyOutcome | string {
  const { kind, evidence } = outcome;
  if (!isVerifyKind(kind)) return `a verifier run ends on "passed", "failed", "superseded", "cannot-run-here", "read-again" or "needs-work", not ${JSON.stringify(kind)}`;
  if (typeof evidence !== "string") return `its ${kind} outcome gives no evidence: one line saying what was seen, why the check is superseded, or what this host lacks`;
  const refusal = evidenceRefusal(evidence);
  if (refusal !== null) return `its evidence is refused: ${refusal}`;
  if (kind === "read-again") return readAgainOutcome(outcome, evidence.trim());
  if (kind === "needs-work") return needsWorkOutcome(outcome.ticket, evidence.trim());
  if (kind !== "cannot-run-here") return { kind, evidence: evidence.trim() };
  const needs = capabilityOf(outcome.needs);
  return needs === null ? `its cannot-run-here outcome names no \`needs\`: the one thing this host lacks, in lower case words joined by hyphens (at most ${CAPABILITY_CHARS} characters), such as "chairman-mac" or "board-key"` : { kind, needs, evidence: evidence.trim() };
}

/** A `needs-work` outcome: the title of the work as the run wrote it in `ticket`, with what has to be made or switched first as its `evidence`, or why it is not one. PURE. */
function needsWorkOutcome(ticket: unknown, evidence: string): VerifyOutcome | string {
  const title = workTitleOf(ticket);
  return title === null ? `its needs-work outcome names no \`ticket\`: the title of the work on one line of at most ${WORK_TITLE_CHARS} characters, as in { "kind": "needs-work", "ticket": "Record the start page twice on the new release", "evidence": "no recording of this release exists yet" }` : { kind: "needs-work", ticket: title, evidence };
}

/** An ISO 8601 date or date and time (`2026-12-27`, `2026-12-27T00:00:00Z`, `2026-12-27T00:00+01:00`): what `Date.parse` alone would also stretch to "12/27/2026" or "Dec 27". */
export const ISO_TIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** A `read-again` outcome: when to read the check again, as the ISO time `at` the run wrote, with its `evidence` and the event it names (`raw`, its `waitsFor`) when it does, or why it is not one. PURE. */
function readAgainOutcome({ readAgainAt: at, waitsFor: raw }: Readonly<Record<string, unknown>>, evidence: string): VerifyOutcome | string {
  const readAgainAt = typeof at === "string" && ISO_TIME.test(at.trim()) ? Date.parse(at.trim()) : NaN;
  if (!Number.isFinite(readAgainAt)) return "its read-again outcome names no `readAgainAt`: the ISO time to read the check again, such as \"2026-12-27T00:00:00Z\"";
  if (raw === undefined) return { kind: "read-again", readAgainAt, evidence };
  const waitsFor = waitsForOf(raw);
  return waitsFor === null ? WAITS_FOR_SHAPE : { kind: "read-again", readAgainAt, evidence, waitsFor };
}
