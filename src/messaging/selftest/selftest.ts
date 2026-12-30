/** `messaging:selftest`: one made-up message sent through the chairman's whole path, judged and printed. */
import { homedir } from "node:os";
import { parseArgs } from "node:util";

import { describeError } from "../ledger/ledger.ts";
import { formatReading } from "./format-reading.ts";
import { judgeWaiting } from "./judge.ts";
import type { CommandDependencies } from "./selftest.types.ts";
import { sendSelftest } from "./send.ts";

export const EXIT = Object.freeze({ ok: 0, red: 1, refused: 2, degraded: 3 });

/**
 * Runs the self-test and returns the exit code. It catches everything it throws, so the script that starts it has no rejection to leave unhandled.
 * @param argv the command-line arguments after the script name: none is accepted
 * @param options the ports and the output, all optional
 * @param options.home the home directory the ledger and state are under
 * @param options.now returns the current time in ms
 * @param options.out receives each line of output
 * @param options.err receives the error text
 * @param options.sleep waits between polls of the queue
 * @param options.queue the queue port, the real one when left out
 * @param options.agents returns the seats' labels and statuses, or null when the roster cannot be read
 */
export async function main(argv: string[], { home = homedir(), now = Date.now, out = console.log, err: writeError = console.error, sleep, queue, agents }: CommandDependencies = {}): Promise<number> {
  try {
    return await runSelftest(argv, { home, now, out, sleep, queue, agents });
  } catch (error) {
    writeError(`messaging:selftest: ${describeError(error)}`);
    return EXIT.refused;
  }
}

async function runSelftest(argv: string[], { out, sleep, ...ports }: Required<Pick<CommandDependencies, "home" | "now" | "out">> & CommandDependencies): Promise<number> {
  parseArgs({ args: argv, options: {} });
  const reading = await sendSelftest(ports);
  const verdict = await judgeWaiting(reading, { now: ports.now, sleep });
  for (const text of formatReading(verdict, reading)) out(text);
  return { pass: EXIT.ok, degraded: EXIT.degraded, red: EXIT.red, pending: EXIT.red }[verdict.result];
}
