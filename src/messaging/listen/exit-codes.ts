/**
 * How the listener's run ends: its exit codes, the flags that end it before it starts, and the line a failure leaves.
 *
 * EXIT CODES: 0 stopped when told to (or messaging is off, or `--help`), 1 failed while running, 2 REFUSED to start or told to stop by Telegram (a flag it
 * does not have, config, secrets, no chairman paired yet, the lock, a 409). The unit does not restart a 2: a refusal does not mend itself, and restarting one
 * that is a 409 makes this listener the second poller in a fight.
 */

import { parseArgs } from "node:util";

import { REFUSED_EXIT } from "../../install/service/refused-exit.ts";
import type { LineSink } from "../chats.types.ts";
import { MessagingConfigRefusalError } from "../config/refusal.ts";
import type { RefusalMarked, Streams } from "../listen.types.ts";
import { SecretFileRefusalError } from "../providers/secret.ts";
import { ListenerLockHeldError } from "./listener-lock.ts";

export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: REFUSED_EXIT });

export const USAGE = [
  "usage: messaging:listen [-h | --help]",
  "  Long-running: hands what the project's provider hears (Telegram's updates, or a microphone) to the inbound core. One listener per host; the `chairman-listen` unit runs it.",
  "  It takes no flags but --help: the project comes from $ATOMAUT_HOST, and a second instance is refused.",
  "  -h, --help    print this and exit: nothing is read, no lock is taken and no request is made",
].join("\n");

/** The exit code when the flags in `argv` already decide it (`--help`, or one this command does not have), written through `streams`; undefined to carry on. */
export function exitForFlags(argv: string[], streams: Streams): number | undefined {
  try {
    return exitForHelp(argv, streams.out);
  } catch (error) {
    return refuseFlags(error, streams);
  }
}

/** The ok exit code once `--help` in `argv` has printed the usage on `out`; undefined without it. Throws on a flag this command does not have. */
function exitForHelp(argv: string[], out: LineSink): number | undefined {
  const { values } = parseArgs({ args: argv, options: { help: { type: "boolean", short: "h" } } });
  if (values.help !== true) return undefined;
  return exitSaying(EXIT.ok, out, USAGE);
}

/** Says on `streams` which flag `parseArgs` rejected; any other `error` is thrown on. */
function refuseFlags(error: unknown, streams: Streams): number {
  if (!(error instanceof TypeError)) throw error;
  return exitRefusing(`messaging:listen: ${error.message}\n${USAGE}`, streams);
}

/** Says `line`, a refusal, on `err`, and returns its exit code. Under launchd `bin.ts` turns it into 0, so it is not restarted (`install/service/refused-exit.ts`). */
export function exitRefusing(line: string, { err }: Streams): number {
  return exitSaying(EXIT.refused, err, line);
}

/** Writes `line` with `say` and returns `code`. */
export function exitSaying(code: number, say: LineSink, line: string): number {
  say(line);
  return code;
}

/** The line for `error` on `streams` and its exit code; what is not an `Error` is thrown on. */
export function reportFailure(error: unknown, streams: Streams): number {
  if (!(Error.isError(error))) throw error;
  const line = `messaging:listen: ${error instanceof MessagingConfigRefusalError ? "MALFORMED -- " : ""}${error.message}`;
  if (exitCodeFor(error) === EXIT.refused) return exitRefusing(line, streams);
  return exitSaying(EXIT.failed, streams.err, line);
}

/**
 * The exit code: a refusal that restarting cannot mend is `refused`, anything else `failed`.
 * A provider says a failure restarting cannot mend with `refusal: true` (messaging contract 1.1): two pollers on one bot is one.
 * @param error the failure
 */
function exitCodeFor(error: unknown): number {
  const isRefusal = error instanceof MessagingConfigRefusalError || error instanceof SecretFileRefusalError || error instanceof ListenerLockHeldError
    || (error as RefusalMarked | null)?.refusal === true;
  return isRefusal ? EXIT.refused : EXIT.failed;
}
