import { readFileSync } from "node:fs";
import { readSwitches } from "../decisions/decision-provider.ts";
import { printDiagnostic, processState } from "../routes/triage-provider.ts";

/** agent-org#1573: THE KEY IN A PROJECT'S `.agent-org/decisions.json` THAT LETS AGENT-ORG ARM THAT PROJECT'S PULL REQUESTS FROM OUTSIDE IT. Absent is off; the project's own arming job runs beside it either way. */
export const OUTSIDE_ARM_FLAG = "outside.arm";

/**
 * agent-org#1573: IS THE OUTSIDE HOME OF ARMING SWITCHED ON for the project whose `decisions.json` is at `switchesPath`? Read through `readSwitches`, so an absent file is off
 * and a file that is not an object of booleans is off with one line naming it. Only the literal `true` is on: a string, a number or a missing key is not a switch.
 * The workflow asks this through `--outside-arm-state` before it mints a token.
 * @param switchesPath the project's `decisions.json`
 * @param args the readers, replaced in a test
 * @param args.read the file reader
 * @param args.diagnostic the seam a diagnostic line is said through
 * @param args.state the process state the reader consults
 */
export function outsideArmOn(switchesPath: string, { read = readFileSync, diagnostic = printDiagnostic, state = processState }: { read?: typeof readFileSync; diagnostic?: (line: string) => void; state?: typeof processState; } = {}): boolean {
  return (readSwitches(switchesPath, { diagnostic, state, read }) as Record<string, boolean | undefined>)[OUTSIDE_ARM_FLAG] === true;
}
