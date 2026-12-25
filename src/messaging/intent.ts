import { withinTime } from "../install/time-limit.ts";
import { attempt, attemptAsync } from "../lib/attempt.ts";
import { describeError } from "./ledger/ledger.ts";
import type { Intent, MessagingProvider } from "./providers/provider-contract.types.ts";
import { INTENT_KINDS, INTERRUPT_DEADLINE_MS } from "./providers/provider-contract.ts";

type IntentPorts = {
  provider: Pick<MessagingProvider, "interrupt">;
  ledger: { append: (entry: Record<string, unknown>) => unknown };
  log: (line: string) => void;
  /** Stops the turn of the session a chat message goes to (HEY-69). `outcome` is `interrupt:session`'s. */
  interruptSeat?: () => { outcome: string; error?: string };
};

type Carried = { interrupted: boolean; seat?: string; error?: string };

/** The outcomes of `interruptSeat` that leave a turn the stop should have ended, or may have: said on the journal. */
const SEAT_NOT_STOPPED = ["failed", "absent"];

/**
 * The `onIntent` of a listener: each intent is one ledger line with no content, and a stop interrupts the provider of `ports` and then the seat. It never
 * throws, since a provider's inbound loop must not end over a stop that failed. An intent must never reach the liaison's queue, so this module imports
 * nothing that leads there.
 */
export function createIntentHandler(ports: IntentPorts): (intent: Intent) => Promise<void> {
  return async (intent) => {
    const kind = INTENT_KINDS.find((known) => known === intent?.kind);
    record(kind === undefined ? { intent: null, reason: "malformed" } : { intent: kind, ...(await carryOut(kind, ports)) }, ports);
  };
}

/** What carrying out `kind` over `ports` did. A stop stops the speech first and then the seat, whatever the first gave. `wake` and `sleep` are only written down. */
async function carryOut(kind: Intent["kind"], ports: IntentPorts): Promise<Carried> {
  if (kind !== "stop") return { interrupted: false };
  const speech = await interruptSpeech(ports);
  const seat = stopSeat(ports);
  const errors = [speech.error, seat?.error].filter((error) => error !== undefined);
  return {
    interrupted: speech.interrupted,
    ...(seat === undefined ? {} : { seat: seat.outcome }),
    ...(errors.length === 0 ? {} : { error: errors.join("; ") }),
  };
}

/** Stops the output of `provider`, and says on `log` why when it could not. */
async function interruptSpeech({ provider, log }: IntentPorts): Promise<{ interrupted: boolean; error?: string }> {
  if (provider.interrupt === undefined) return { interrupted: false };
  const stopped = await attemptAsync(() => withinTime(INTERRUPT_DEADLINE_MS, "interrupt()", Promise.resolve(provider.interrupt?.())));
  if (stopped.ok) return { interrupted: true };
  log(`messaging:listen: the provider could not be interrupted: ${describeError(stopped.error)}`);
  return { interrupted: false, error: describeError(stopped.error) };
}

/** What `interruptSeat` answered, a throw being `failed` and said on `log`; undefined with no such port. */
function stopSeat({ interruptSeat, log }: IntentPorts): { outcome: string; error?: string } | undefined {
  if (interruptSeat === undefined) return undefined;
  const asked = attempt(interruptSeat);
  const seat = asked.ok ? asked.value : { outcome: "failed", error: describeError(asked.error) };
  if (SEAT_NOT_STOPPED.includes(seat.outcome)) log(`messaging:listen: the session's turn was not interrupted: ${seat.error ?? seat.outcome}`);
  return seat;
}

/** Writes `line` to the `ledger`; one that cannot be written is said on `log`. It has no `status`, so no reader of sent messages counts it. */
function record(line: Record<string, unknown>, { ledger, log }: IntentPorts): void {
  const written = attempt(() => ledger.append({ direction: "in", kind: "intent", ...line }));
  if (!written.ok) log(`messaging:listen: an intent could not be written to the ledger: ${describeError(written.error)}`);
}
