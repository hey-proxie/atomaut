import { withinTime } from "../install/time-limit.ts";
import { attempt, attemptAsync } from "../lib/attempt.ts";
import { describeError } from "./ledger.ts";
import { INTENT_KINDS, INTERRUPT_DEADLINE_MS, type Intent, type MessagingProvider } from "./provider-contract.ts";

type IntentPorts = {
  provider: Pick<MessagingProvider, "interrupt">;
  ledger: { append: (entry: Record<string, unknown>) => unknown };
  log: (line: string) => void;
};

/**
 * The `onIntent` of a listener: each intent is one ledger line, and a stop interrupts the provider of `ports`. It never throws, since a provider's inbound
 * loop must not end over a stop that failed. An intent must never reach the liaison's queue, so this module imports nothing that leads there.
 */
export function createIntentHandler(ports: IntentPorts): (intent: Intent) => Promise<void> {
  return async (intent) => {
    const kind = INTENT_KINDS.find((known) => known === intent?.kind);
    record(kind === undefined ? { intent: null, reason: "malformed" } : { intent: kind, ...await carryOut(kind, ports) }, ports);
  };
}

/** What carrying out `kind` did: a stop interrupts `provider`, and says on `log` why when it could not. `wake` and `sleep` are only written down. */
async function carryOut(kind: Intent["kind"], { provider, log }: IntentPorts): Promise<{ interrupted: boolean; error?: string }> {
  if (kind !== "stop" || provider.interrupt === undefined) return { interrupted: false };
  const stopped = await attemptAsync(() => withinTime(INTERRUPT_DEADLINE_MS, "interrupt()", Promise.resolve(provider.interrupt?.())));
  if (stopped.ok) return { interrupted: true };
  log(`messaging:listen: the provider could not be interrupted: ${describeError(stopped.error)}`);
  return { interrupted: false, error: describeError(stopped.error) };
}

/** Writes `line` to the `ledger`; one that cannot be written is said on `log`. It has no `status`, so no reader of sent messages counts it. */
function record(line: Record<string, unknown>, { ledger, log }: IntentPorts): void {
  const written = attempt(() => ledger.append({ direction: "intent", ...line }));
  if (!written.ok) log(`messaging:listen: an intent could not be written to the ledger: ${describeError(written.error)}`);
}
