// @ts-check
/** module: a finished `gh` or `herdr` program counted as a call to its service */
import { basename } from "node:path";

import { callOutcomes } from "../call-outcomes.ts";
import type { CallLedger } from "../call-outcomes.types.ts";
import type { OutsideService, ProgramExit } from "../outside-client.types.ts";
import { programKindOf, RETRIED } from "./failure-kind.ts";

/** The programs that are calls to a service, by name: `gh` calls GitHub, and `herdr` calls this host's herdr server. */
const PROGRAM_SERVICES: ReadonlyMap<string, OutsideService> = new Map([["gh", "github"], ["herdr", "herdr"]]);

/**
 * Counts a finished program into `ledger` when it is `gh` or `herdr` ({@link PROGRAM_SERVICES}), by the one rule: a failure is an answer {@link programKindOf} classes as a kind another try could get past (it
 * could not start, was cut, or printed that the network or the service failed it), and a refusal (`gh pr checks` while checks are pending, a 404, herdr's `agent_not_found`) is the service answering. Any other
 * program is not a call to a service. A call the client made is counted by the client, once, and not here (`ExecOptions.countedByCaller`).
 * @param file the path of the program that finished
 * @param answer what the program answered
 * @param ledger the ledger the call is counted in
 */
export function countProgram(file: string, answer: ProgramExit, ledger: CallLedger = callOutcomes): void {
  const service = PROGRAM_SERVICES.get(basename(file));
  if (service === undefined) return;
  const kind = programKindOf(answer);
  ledger.record(service, kind !== null && RETRIED.has(kind));
}
