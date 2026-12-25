// @ts-check
import type { TicketSource } from "../ticket-source/source.ts";
import type { CallLedger } from "../outside-calls/call-outcomes.types.ts";

/** The status a faulty tracker answers with: Linear's "service unavailable". */
export const FAULT_STATUS = 503;

/** A fault that a scenario turns on and off between the board's passes. */
export type FaultSwitch = { on: boolean };

/**
 * The error a 5xx from Linear is thrown as, after the plugin's own retries: its message and its status as data. PURE.
 * @param status the HTTP status the error carries, 503 when none is given
 */
export const linearServerError = (status = FAULT_STATUS): Error => Object.assign(new Error(`Linear answered ${status}`), { status });

/**
 * `tracker`, with every operation refused as Linear refuses it while `fault.on` is set, and each call counted in `calls` as a call to Linear. Members that are not functions (`keywords`) are kept as they are. The wrapper
 * holds no state of its own: what the tracker holds is the wrapped one's. With the fault off the wrapper is the fake it wraps, and it passes the tracker contract suite as that fake does (`fault-tracker.test.ts` runs the suite on it).
 * @param tracker the ticket source to wrap, its operations and its keywords
 * @param fault the switch that turns the 5xx on and off
 * @param calls the ledger that counts each call as a call to Linear
 */
export function faultyTracker<T extends TicketSource>(tracker: T, fault: FaultSwitch, calls: CallLedger): T {
  const wrapped: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(tracker)) {
    if (typeof member !== "function") {
      wrapped[name] = member;
      continue;
    }
    wrapped[name] = operationOf({ member, tracker, fault, calls });
  }
  return wrapped as T;
}

function operationOf({ member, tracker, fault, calls }: Readonly<{ member: unknown; tracker: unknown; fault: FaultSwitch; calls: CallLedger }>): (...args: unknown[]) => Promise<unknown> {
  return async (...args: unknown[]): Promise<unknown> => {
    if (fault.on) {
      calls.record("linear", true);
      throw linearServerError();
    }
    calls.record("linear", false);
    return (member as (...given: unknown[]) => unknown).apply(tracker, args);
  };
}
