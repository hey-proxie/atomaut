/**
 * `chairman:reply`: one message from the liaison to the chairman, checked before it goes.
 *
 * Text that looks like a flag is refused wherever it arrived, because a `--` separator or stdin hands words over unparsed, so the check sits on the text and not in the parser.
 * Off is a refusal and not a success, because a caller of this command believes it is speaking to the chairman, so exit 0 would be a lie.
 * Exit 2 also covers a command that could not start, since none of those mends itself by retrying.
 * The only provider is the configured one, with read-only readers, so a placeholder cannot become a write.
 */
import { homedir } from "node:os";

import { MessagingConfigRefusalError } from "../config/refusal.ts";
import { describeError } from "../ledger/ledger.ts";
import { isSpokenProvider, pluginProviders } from "../providers/plugin.ts";
import type { CommandDependencies, LineWriter, ProviderFactory } from "./reply-cli.types.ts";
import { parseCommandLine, readStdin } from "./reply-cli/command-line.ts";
import { commandReaders, hostWakeLedgerPath } from "./reply-cli/command-readers.ts";
import { dryRunLimits, sendChecked } from "./reply-cli/configured-send.ts";
import { EXIT, exitCodeFor } from "./reply-cli/exit-codes.ts";
import { assertReadOnlySystemctl, guardedGh, guardedRunner } from "./reply-cli/read-only-commands.ts";
import { dryRun } from "./reply-cli/report-outcome.ts";
import { checkStart } from "./reply-cli/start-check.ts";

/** The providers this command can reach, keyed by `messaging.provider`: the messaging plugins the registry holds (A11-162), each building through its plugin. */
const PROVIDERS: Record<string, ProviderFactory> = pluginProviders({ announcements: false });

/** What a caller may leave out. A spread and not parameter defaults, as `watch.ts` does. */
const DEFAULT_DEPS = (): CommandDependencies => ({
  root: process.cwd(), env: process.env as Record<string, string | undefined>, home: homedir(), now: Date.now, fetch: globalThis.fetch,
  providers: PROVIDERS, isSpoken: isSpokenProvider, readStdin, wakeLedgerPath: hostWakeLedgerPath, gh: guardedGh, systemctl: guardedRunner("systemctl", assertReadOnlySystemctl),
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/**
 * Returns the exit code
 * @param argv the arguments after the script: the text (or stdin), `--to <message ref>` and `--dry-run`
 * @param dependencies the command's dependencies, replacing the defaults for any it names
 */
export async function main(argv: string[], dependencies: Partial<CommandDependencies> = {}): Promise<number> {
  const resolved = { ...DEFAULT_DEPS(), ...dependencies };
  try {
    return await replyFromCommandLine(argv, resolved);
  } catch (error) {
    return reportFailure(error, resolved.err);
  }
}

/**
 * What `main` does with `argv` and `dependencies` once nothing throws. A dry run builds no written provider: that reads the token and the chairman's chat id, and a probe has no business holding either.
 * @param argv the arguments after the script
 * @param dependencies the command's dependencies
 */
async function replyFromCommandLine(argv: string[], dependencies: CommandDependencies): Promise<number> {
  const { readStdin: stdin, now, out, err } = dependencies;
  const { text: given, replyTo, dryRun: isDryRun } = parseCommandLine(argv);
  const text = given ?? await stdin();
  const start = checkStart({ text, replyTo }, dependencies);
  if ("refusal" in start) return refuseSaying(err, start.refusal);
  const readers = await commandReaders(dependencies);
  if (isDryRun) return await dryRun(text, { readers, now, ...(await dryRunLimits(start.config, dependencies)) }, { out, err });
  return await sendChecked({ text, replyTo }, { config: start.config, readers }, dependencies);
}

/**
 * Writes `line` with `err` and returns the refused code.
 * @param writeError the function that writes an error line
 * @param line the line to write
 */
function refuseSaying(writeError: LineWriter, line: string): number {
  writeError(line);
  return EXIT.refused;
}

/**
 * The line for `error` on `err` and its exit code; what is not an `Error` is thrown on.
 * @param error the failure to report
 * @param writeError the function that writes an error line
 */
function reportFailure(error: unknown, writeError: LineWriter): number {
  if (!(Error.isError(error))) throw error;
  writeError(`chairman:reply: ${error instanceof MessagingConfigRefusalError ? "MALFORMED -- " : ""}${describeError(error)}`);
  return exitCodeFor(error);
}
