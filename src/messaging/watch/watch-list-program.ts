/** `chairman:watch add|list|remove`: the things the chairman is told about when their state changes. */
import { homedir } from "node:os";
import { parseArgs } from "node:util";

import { hostFilePath } from "../../install/paths.ts";
import { hostMessagingConfig, messagingOffPlace, messagingSiteOf } from "../config.ts";
import { MessagingConfigRefusalError } from "../config/refusal.ts";
import { createLedger, describeError } from "../ledger/ledger.ts";
import { defaultLedgerPath, isAccountDeclared, trackerRepository } from "../ledger/state.ts";
import type { Readers } from "../placeholders.types.ts";
import { EXIT, exitCodeFor,RefusalError } from "./watch-list/exit-codes.ts";
import type { LineSink } from "./watch-list/host-files.types.ts";
import { createWatchList } from "./watch-list/list.ts";
import { createWatchReaders } from "./watch-list/real-readers.ts";
import { performVerb } from "./watch-list/verbs.ts";

/** What a caller may leave out. A spread and not parameter defaults, as `record.ts` does. */
const DEFAULT_DEPS = () => ({
  root: process.cwd(), env: process.env as Record<string, string | undefined>, home: homedir(), now: Date.now,
  readers: undefined as Readers | undefined,
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/**
 * Runs one command and returns its exit code.
 * @param argv the command's arguments, after the script's name
 * @param dependencies what the command reads and writes, overriding the defaults
 */
export async function main(argv: string[], dependencies: Partial<ReturnType<typeof DEFAULT_DEPS>> = {}): Promise<number> {
  const resolved = { ...DEFAULT_DEPS(), ...dependencies };
  try {
    return await runVerb(argv, resolved);
  } catch (error) {
    return reportError(error, resolved.err);
  }
}

/**
 * Messaging being OFF is a refusal and not a silent success, as `chairman:record`'s: a caller believes it is recording something.
 * @param argv the command's arguments, after the script's name
 * @param deps the environment the command runs in
 * @param deps.root the project's root directory
 * @param deps.env the environment variables
 * @param deps.home the home directory
 * @param deps.now the clock, in epoch milliseconds
 * @param deps.readers the placeholder readers, or undefined for the real ones
 * @param deps.out the function that prints a line of output
 * @param deps.err the function that prints a line of trouble
 */
async function runVerb(argv: string[], { root, env, home, now, readers, out, err }: ReturnType<typeof DEFAULT_DEPS>): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { message: { type: "string" } } });
  const site = messagingSiteOf({ cwd: root, hostPath: hostFilePath(env, home) });
  if (!hostMessagingConfig({ ...site, home }).enabled) throw new RefusalError(`messaging is OFF (${messagingOffPlace(site)}); nothing was written`);
  if (!isAccountDeclared(env)) throw new RefusalError("no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to read as whoever `gh` last logged in as (#1967)");
  const watches = createWatchList({ ledger: createLedger({ path: defaultLedgerPath(home, env), now }), readers: readers ?? createWatchReaders(site.ticketOnly ? undefined : trackerRepository(site.root), { now }), now });
  const [verb = "", ...rest] = positionals;
  const { lines, code } = await performVerb({ watches, verb, positionals: rest, ref: values.message });
  for (const line of lines) (code === EXIT.ok ? out : err)(code === EXIT.ok ? line : `chairman:watch: ${line}`);
  return code;
}

function reportError(error: unknown, sayError: LineSink): number {
  if (!(Error.isError(error))) throw error;
  sayError(`chairman:watch: ${error instanceof MessagingConfigRefusalError ? "MALFORMED -- " : ""}${describeError(error)}`);
  return exitCodeFor(error);
}
