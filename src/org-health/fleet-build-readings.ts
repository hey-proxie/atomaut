import { FIRST_READERS, OFFERED_TO, isoOf } from "./thresholds.ts";
import type { Reading } from "./index.types.ts";
import type { OrgHealthOrder } from "./fleet-build-readings.types.ts";
import { MACHINERY_SIGNALS } from "./hold-and-rerun-readings.ts";
export type { CanarySample, CanaryState, FlagRecord, SignalReading } from "../ticket-mode/seat-prompt/canary-state.types.ts";
export { emptyCanaryState, machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";
import { REMEDY } from "./org-health-remedies.ts";

/**
 * @param signal the signal that tripped
 * @returns who is ordered: the signal's first reader if it has one, then `ceo`, who takes every signal
 */
const readersOf = (signal: string): string[] => {
  const first = FIRST_READERS[signal];
  return [...(first ? [first] : []), OFFERED_TO];
};

/**
 * ONE ORDER PER TRIPPED SIGNAL, to `ceo` (and to the signal's first reader where `FIRST_READERS` names one), the numbers in the prompt. THE PROMPT CARRIES THE OTHER TRIPPED SIGNALS, because a
 * session is delivered one order per tick (`repeating-lines.ts`' reason). An unknown or clear reading emits nothing here, and an incident-only reading is raised as an incident and orders no one.
 * @param readings every reading the tick made
 */
export function orgHealthOrders(readings: Reading[]): OrgHealthOrder[] {
  const tripped = readings.filter((r) => r.status === "tripped" && r.incidentOnly !== true);
  return tripped.flatMap((reading) => readersOf(reading.signal).map((session) => orgHealthOrder(session, reading, tripped)));
}

function orgHealthOrder(session: string, reading: Reading, tripped: Reading[]): OrgHealthOrder {
  return {
    session,
    cause: "org-health",
    subject: reading.signal,
    discriminator: (reading.discriminator as string),
    prompt: orgHealthPrompt(reading, tripped),
    causeKey: `${session}/org-health/${reading.discriminator}`,
  };
}

function orgHealthPrompt(reading: Reading, tripped: Reading[]): string {
  const others = tripped.filter((o) => o !== reading).map((o) => o.signal);
  const when = reading.firstTrippedAt ? ` It first tripped at ${isoOf(reading.firstTrippedAt)}.` : "";
  return `ORG HEALTH: \`${reading.signal}\` HAS TRIPPED. ${reading.detail}.${when}\n${REMEDY[reading.signal]}\n`
    + "This is asked because the org fixes what it is told about and does not look (the chairman, 2026-10-01): leave the place "
    + "better than you found it, and say on #928 what you found and did. It holds for two hours unchanged and stops when the "
    + `condition clears.${others.length > 0 ? `\nALSO TRIPPED (${others.length}): ${others.join(", ")}.` : ""}`;
}

export const STANDARD_MACHINERY_SIGNALS: readonly string[] = Object.freeze(Object.values(MACHINERY_SIGNALS));
/** The signals no source in this tool reads yet: recorded as `null` every tick, so a change that names one is told it is UNKNOWN and not that it passed. */
export const UNSOURCED_MACHINERY_SIGNALS: readonly string[] = Object.freeze([MACHINERY_SIGNALS.INCIDENTS_NOT_REAL, MACHINERY_SIGNALS.RATE_LIMIT_REFUSALS]);
