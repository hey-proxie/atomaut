/** `messaging:selftest`: one made-up message sent through the chairman's whole path, judged and printed; `--tick` is the work tick's call, which never waits. */
import { homedir } from "node:os";
import { parseArgs } from "node:util";

import { liveToolVersion } from "../../lib/versions/tool-version.ts";
import { describeError } from "../ledger/ledger.ts";
import { formatReading } from "./format-reading.ts";
import { judgeWaiting } from "./judge.ts";
import type { CommandDependencies } from "./selftest.types.ts";
import { sendSelftest } from "./send.ts";
import { tickSelftest } from "./tick.ts";

export const EXIT = Object.freeze({ ok: 0, red: 1, refused: 2, degraded: 3 });

/**
 * Runs the self-test, or the work tick's call with `--tick`, and returns the exit code. It catches everything it throws, so the bottom-of-file caller has no
 * rejection to leave unhandled. It is not awaited at top level: `realQueue()` loads modules with `import()`, and a cycle back to this file made such an await wait on itself and exit 13.
 * @param argv the command-line arguments after the script name: `--tick` or nothing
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
  const { values } = parseArgs({ args: argv, options: { tick: { type: "boolean" } } });
  if (values.tick) {
    out(await tickAnswer(ports));
    return EXIT.ok;
  }
  const reading = await sendSelftest(ports);
  const verdict = await judgeWaiting(reading, { now: ports.now, sleep });
  for (const text of formatReading(verdict, reading)) out(text);
  return { pass: EXIT.ok, degraded: EXIT.degraded, red: EXIT.red, pending: EXIT.red }[verdict.result];
}

/**
 * The tick's outcome as the line its caller reads back.
 * @param ports the seams of the tick
 */
async function tickAnswer(ports: Omit<Parameters<typeof tickSelftest>[0], "current">): Promise<string> {
  const outcome = await tickSelftest({ ...ports, current: liveToolVersion() });
  return JSON.stringify(outcome);
}
