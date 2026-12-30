import { kernelNotes } from "../host-kernel/host-kernel-program.ts";
import { agreementReport } from "../lib/versions/tool-version-agreement-program.ts";
import { compileCacheNotes } from "./host-drift-findings-and-notes/compile-cache-checks.ts";
import { hostIdentityNotes } from "./host-drift-findings-and-notes/git-identity-notes.ts";
import type { Finding } from "./host-drift-findings-and-notes/index.types.ts";
import { seatWrapperNotes } from "./host-drift-findings-and-notes/seat-wrapper-notes.ts";
import type { readToolVersionAgreement } from "./host-drift-findings-and-notes/tool-version-findings.ts";
import { persistentSeatNotes } from "./session-drift/persistent-seat-notes.ts";
import { sessionModelNotes } from "./session-drift/session-model-reading.ts";

export { identityProofFile, identityProofs, isProof, recordIdentityProof, widenIdentity } from "./identity-proof-readings.ts";
export type { IdentityProofReading, WideningDecision } from "./identity-proof-readings.types.ts";
export { writeOwnedFile } from "./owned-file-write.ts";
export { persistentSeatNotes, readSeats } from "./session-drift/persistent-seat-notes.ts";
export { lastModelIn, liveClaudeSessions, readSessionModels, sessionModelNotes } from "./session-drift/session-model-reading.ts";
export type { SessionModelDependencies } from "./session-drift/session-model-reading.types.ts";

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
  return [...hostIdentityNotes(), ...compileCacheNotes(), ...seatWrapperNotes(), ...sessionModelNotes(), ...persistentSeatNotes(), ...kernelNotes()];
}
