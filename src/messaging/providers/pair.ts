import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { hostFilePath } from "../../install/paths.ts";
import { hostMessagingConfig, MessagingConfigRefusal, messagingOffPlace, messagingSiteOf } from "../config.ts";
import type { MessagingSite } from "../config.types.ts";
import { loadMessagingModule, messagingPluginDeps } from "./plugin.ts";

export const EXIT = Object.freeze({ paired: 0, notPaired: 1, refused: 2 });

export const USAGE = [
  "usage: messaging:pair [--root=<dir>]",
  "  Prints a one-time code; send `/pair <code>` to the bot from your private chat with it within 10 minutes, and the chairman file is written.",
  "  --root=<dir>  the project root (default: the current directory)",
  "  -h, --help    print this and exit: nothing is read and no request is made",
].join("\n");

/**
 * The exit code: 0 paired, 1 not, 2 refused to start (a flag it does not have). `cwd` and `env` say where the host file is looked for.
 * @param argv the arguments after the program name
 * @param options the injected places and ports, all optional
 * @param options.fetch the fetch the provider's requests go through
 * @param options.home the home directory the host file is looked for in
 * @param options.cwd the directory the project is read from when no --root is given
 * @param options.env the environment the host file is looked for in
 * @param options.out the writer for the normal output
 * @param options.err the writer for the error lines
 * @param options.importModule loads the provider's module from its URL
 */
export async function main(argv: string[], { fetch: fetchImpl, home, cwd = process.cwd(), env = process.env, out = (line) => { process.stdout.write(`${line}\n`); }, err = (line) => { process.stderr.write(`${line}\n`); }, importModule }: {
  fetch?: typeof fetch; home?: string; cwd?: string; env?: Record<string, string | undefined>; out?: (line: string) => void; err?: (line: string) => void; importModule?: (url: string) => Promise<unknown>;
} = {}): Promise<number> {
  const flags = readFlags(argv);
  if ("refusal" in flags) return refuseFlags(err, flags.refusal);
  if (flags.help) {
    out(USAGE);
    return EXIT.paired;
  }
  return pairOrReport(siteFor(flags.root, { cwd, env, home }), { fetch: fetchImpl, home, out, err, importModule });
}

function refuseFlags(err: (line: string) => void, refusal: string): number {
  err(`messaging:pair: ${refusal}\n${USAGE}`);
  return EXIT.refused;
}

type PairDeps = NonNullable<Parameters<typeof main>[1]> & { out: (line: string) => void; err: (line: string) => void; };

/**
 * The place to read for `root`, `cwd`, `env` and `home`: a `--root` names a project and reads its file, and the implicit current directory goes through the host's site rule.
 * @param root the project root named by --root, or undefined
 * @param places where the host file is looked for
 * @param places.cwd the current directory
 * @param places.env the environment
 * @param places.home the home directory
 */
function siteFor(root: string | undefined, { cwd, env, home }: { cwd: string; env: Record<string, string | undefined>; home: string | undefined; }): MessagingSite {
  if (root !== undefined) return { root: resolve(root), hostPath: "", ticketOnly: false };
  return messagingSiteOf({ cwd, hostPath: hostFilePath(env, home) });
}

/**
 * Pairs for the messaging at `site`, and turns a failure into its line on the error stream of `deps`.
 * The chairman's IDs reach the chairman file only this way, so they are never copied into the project.
 * @param site the messaging place to pair for
 * @param deps the injected ports and writers
 */
async function pairOrReport(site: MessagingSite, deps: PairDeps): Promise<number> {
  try {
    return await pairConfigured(site, deps);
  } catch (error) {
    return reportFailure(error, deps.err);
  }
}

/**
 * Runs the `pair` step of the plugin the messaging at `site` names, with `deps` as `main` was given them.
 * @param site the messaging place whose plugin pairs
 * @param deps the ports and writers `main` was given
 */
async function pairConfigured(site: MessagingSite, deps: PairDeps): Promise<number> {
  const { fetch: fetchImpl, home, out, err, importModule } = deps;
  const config = hostMessagingConfig({ ...site, home });
  if (!config.enabled) return notPairedSaying(out, `messaging: OFF (${messagingOffPlace(site)}); there is nothing to pair`);
  const { module } = await loadMessagingModule(config.provider, { importModule });
  if (module.pair === undefined) return notPairedSaying(err, `messaging:pair: the messaging plugin ${config.provider} offers no pairing: its chairman file is written another way`);
  return await module.pair({ tokenFile: config.tokenFile ?? "", chairmanFile: config.chairmanFile ?? "", print: out }, messagingPluginDeps({ fetch: fetchImpl, home, log: err })) === 0 ? EXIT.paired : EXIT.notPaired;
}

/**
 * Writes `line` with `say` and returns the "not paired" code.
 * @param say the writer for the line
 * @param line the text to write
 */
function notPairedSaying(say: (line: string) => void, line: string): number {
  say(line);
  return EXIT.notPaired;
}

/**
 * The line for `error` on `err`; what is not an `Error` is thrown on.
 * @param error the thrown value
 * @param err the writer for the error line
 */
function reportFailure(error: unknown, err: (line: string) => void): number {
  if (!(error instanceof Error)) throw error;
  return notPairedSaying(err, `messaging:pair: ${error instanceof MessagingConfigRefusal ? "MALFORMED -- " : ""}${error.message}`);
}

/**
 * The flags are read before anything starts, since a poll started by `--help` makes Telegram answer the listener's next poll with a 409. The parse is strict, so a flag this command does not have is refused by name, never ignored.
 * @param argv the arguments after the program name
 */
function readFlags(argv: string[]): { help: boolean; root: string | undefined; } | { refusal: string; } {
  try {
    const { values } = parseArgs({ args: argv, options: { root: { type: "string" }, help: { type: "boolean", short: "h" } } });
    return { help: values.help === true, root: values.root };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { refusal: error.message };
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
