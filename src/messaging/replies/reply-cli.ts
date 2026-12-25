import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

import { completionPath } from "../../lib/tick-completion.ts";
import { hostFilePath } from "../../install/paths.ts";
import { hostMessagingConfig, MessagingConfigRefusal, type MessagingOn, type MessagingSite, messagingOffPlace, messagingSiteOf } from "../config.ts";
import { createLedger, describeError, readLedgerLines } from "../ledger/ledger.ts";
import { createGhReaders } from "../placeholders.ts";
import type { AsyncRowsRun } from "../../plugins/contracts/code-host-rows-facts.ts";
import { rows } from "../../plugins/rows.ts";
import { isSpokenProvider, pluginProviders } from "../providers/plugin.ts";
import { createReply, prepareReply } from "./reply.ts";
import { SecretFileRefusal } from "../providers/secret.ts";
import { isAccountDeclared, defaultLedgerPath, trackerRepo as trackerRepository } from "../ledger/state.ts";

/**
 * Text that looks like a flag is refused wherever it arrived, because a `--` separator or stdin hands words over unparsed, so the check sits on the text and not in the parser.
 * Off is a refusal and not a success, because a caller of this command believes it is speaking to the chairman, so exit 0 would be a lie.
 * Exit 2 also covers a command that could not start, since none of those mends itself by retrying.
 * The only provider is the configured one, with read-only readers, so a placeholder cannot become a write.
 */
export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });
const GH_TIMEOUT_MS = 60_000;
const GH_MAX_BUFFER = 8_000_000;
const execFileAsync = promisify(execFile);

/** What `createGhReaders` is allowed to ask `gh`: a GET of a repository path, or a pull request's review decision. */
const READ_PATH = /^repos\/[\w.-]+\/[\w.-]+\/[\w./?=&,%:-]+$/;
const PR_VIEW_FLAGS = new Set(["--repo", "--json"]);

/**
 * `gh`, as the code host starts it, behind the read-only check: asked when the first call is made, not when the runner is.
 * @param argv the arguments after `gh`
 */
const guardedGh: AsyncRowsRun = (argv) => rows().asyncRunnerWith({ timeoutMs: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER, echo: false, guard: assertReadOnlyGh })(argv);

/**
 * `gh api <path>` and nothing after the path (a GET is the default, and every flag that changes it is a token this refuses), or `gh pr view <n> --repo R --json F`.
 * @param argv the arguments after `gh`
 * @throws {Error} on anything else
 */
export function assertReadOnlyGh(argv: readonly string[]) {
  const isApiRead = argv.length === 2 && argv[0] === "api" && READ_PATH.test(argv[1]);
  const isPrView = argv[0] === "pr" && argv[1] === "view" && /^\d+$/.test(argv[2] ?? "") && argv.slice(3).every((token, at) => (at % 2 === 0 ? PR_VIEW_FLAGS.has(token) : !token.startsWith("-")));
  if (!isApiRead && !isPrView) throw new Error(`chairman:reply reads only: \`gh ${argv.join(" ")}\` is not a read it makes`);
}

/** The providers this command can reach, keyed by `messaging.provider`: the messaging plugins the registry holds (A11-162), each building through its plugin. */
const PROVIDERS: Record<string, (config: import("../config.ts").MessagingOn, dependencies: { fetch?: typeof fetch; }) => any> = pluginProviders({ announcements: false });

/** What a caller may leave out. A spread and not parameter defaults, as `watch.ts` does. */
const DEFAULT_DEPS = () => ({
  root: process.cwd(), env: process.env as Record<string, string | undefined>, home: homedir(), now: Date.now, fetch: globalThis.fetch,
  providers: PROVIDERS, isSpoken: isSpokenProvider, readStdin, wakeLedgerPath: hostWakeLedgerPath, gh: guardedGh, systemctl: guardedRunner("systemctl", assertReadOnlySystemctl),
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/**
 * Where the tick writes its completion record, resolved the way `watch.ts` does (`stateEntryPath("wake-ledger")`). IMPORTED WHEN ASKED, not at the top:
 * `host-config.ts` resolves the checkout at import, and this command is a leaf that loads outside a configured host (`state.ts`), so a host that cannot answer
 * must cost `{{gate.*}}` and nothing else.
 * @param options the home directory and the environment the path is resolved from
 * @param options.home the home directory
 * @param options.env the environment variables
 */
async function hostWakeLedgerPath({ home, env }: { home: string; env: Record<string, string | undefined>; }): Promise<string> {
  const { stateEntryPath } = await import("../../host/host-config.ts");
  return stateEntryPath("wake-ledger", { home, env });
}

/** Returns what is on stdin; "" for a terminal, which would otherwise hang waiting for a person */
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks = await Array.fromAsync(process.stdin);
  return Buffer.concat(chunks).toString("utf8");
}

function guardedRunner(file: string, assertRead: (argv: readonly string[]) => void): (argv: string[]) => Promise<string> {
  return async (argv) => {
    assertRead(argv);
    const { stdout } = await execFileAsync(file, argv, { timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER, encoding: "utf8" });
    return stdout;
  };
}

/**
 * @param argv the arguments that would be given to `systemctl`
 * @throws {Error} unless it is `--user show <unit> -p <properties>`, the one question `createGhReaders` asks systemd
 */
export function assertReadOnlySystemctl(argv: readonly string[]) {
  if (argv[0] !== "--user" || argv[1] !== "show") throw new Error(`chairman:reply reads only: \`systemctl ${argv.join(" ")}\` is not a read it makes`);
}

/**
 * Returns the exit code
 * @param argv the arguments after the script: the text (or stdin), `--to <message ref>` and `--dry-run`
 * @param dependencies the command's dependencies, replacing the defaults for any it names
 */
export async function main(argv: string[], dependencies: Partial<ReturnType<typeof DEFAULT_DEPS>> = {}): Promise<number> {
  const resolved = { ...DEFAULT_DEPS(), ...dependencies };
  try {
    return await replyFromCommandLine(argv, resolved);
  } catch (error) {
    return reportFailure(error, resolved.err);
  }
}

type CommandDependencies = ReturnType<typeof DEFAULT_DEPS>;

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
 * The configuration to send `message` under, or why the command refuses to start, as `dependencies` find the host.
 * @param message the text to send and the message it replies to
 * @param message.text the text to send
 * @param message.replyTo the ref of the chairman's message it answers
 * @param dependencies the command's dependencies
 */
function checkStart(message: { text: string; replyTo: string | undefined; }, dependencies: CommandDependencies): { config: MessagingOn; } | { refusal: string; } {
  const { env, home } = dependencies;
  const flag = flagShapedWord(message.text);
  if (flag !== undefined) return { refusal: flagRefusal(flag) };
  const config = hostMessagingConfig({ ...commandSite(dependencies), home });
  if (!config.enabled) return { refusal: offRefusal(dependencies) };
  if (!isAccountDeclared(env)) return { refusal: "chairman:reply: no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to read as whoever `gh` last logged in as (#1967)" };
  if (!isKnownInbound(message.replyTo, defaultLedgerPath(home))) {
    return { refusal: `chairman:reply: REFUSED --to ${message.replyTo}: no message from the chairman with that ref is in the ledger, so the reply would answer nothing; nothing was sent` };
  }
  return { config };
}

/**
 * Where `dependencies` read the host's messaging (HEY-104, HEY-175): the blank root when the host file the command runs on, found as `messaging:listen` finds it, is a ticket-only host's (that host has
 * no project, and the liaison seat the board starts there runs from a folder of its own), else the directory `dependencies.root` names, as an absolute path.
 * @param dependencies the command's dependencies
 */
function commandSite(dependencies: CommandDependencies): MessagingSite {
  return messagingSiteOf({ cwd: dependencies.root, hostPath: hostFilePath(dependencies.env, dependencies.home) });
}

/**
 * Why the command refuses, for the host `dependencies` describe, whose messaging is off: it names the place it read.
 * @param dependencies the command's dependencies
 */
function offRefusal(dependencies: CommandDependencies): string {
  return `chairman:reply: messaging is OFF (${messagingOffPlace(commandSite(dependencies))}); nothing was sent`;
}

/**
 * Writes `line` with `err` and returns the refused code.
 * @param err the function that writes an error line
 * @param line the line to write
 */
function refuseSaying(err: (line: string) => void, line: string): number {
  err(line);
  return EXIT.refused;
}

/**
 * The readers over the host `dependencies` describe. A ticket-only host has no project, so it names no tracker repository, fleet files or tick, and the placeholders that read them refuse by name.
 * @param dependencies the command's dependencies
 */
async function commandReaders(dependencies: CommandDependencies) {
  const { env, home, now, wakeLedgerPath, gh, systemctl, err } = dependencies;
  const { root, ticketOnly: hasNoProject } = commandSite(dependencies);
  const files = hasNoProject ? {} : await hostFiles({ root, wakeLedger: () => wakeLedgerPath({ home, env }), err });
  return createGhReaders({ gh, systemctl, repo: hasNoProject ? undefined : trackerRepository(root), ...files, now });
}

/**
 * Builds the provider the configuration in `checked` names, sends `message` through the checks with its readers, and reports what became of it on the streams of `dependencies`.
 * @param message the text to send and the message it replies to
 * @param message.text the text to send
 * @param message.replyTo the ref of the chairman's message it answers
 * @param checked the configuration to send under and the readers that check the text
 * @param checked.config the messaging configuration that names the provider
 * @param checked.readers the readers that resolve placeholders
 * @param dependencies the command's dependencies
 */
async function sendChecked(message: { text: string; replyTo: string | undefined; }, checked: { config: MessagingOn; readers: Parameters<typeof prepareReply>[1]["readers"]; }, dependencies: CommandDependencies): Promise<number> {
  const { home, now, out, err } = dependencies;
  const provider = await configuredProvider(checked.config, dependencies);
  const reply = createReply({ send: (outgoing) => provider.send(outgoing), ledger: createLedger({ path: defaultLedgerPath(home), now }), readers: checked.readers, now, ...replyLimits(provider.capabilities ?? {}) });
  return report(await reply.send(message.text, { replyTo: message.replyTo }), { out, err });
}

/**
 * The provider `config` names, built by one of the `providers` over `fetchImpl`.
 * @param config the messaging configuration that names the provider
 * @param dependencies the command's dependencies
 * @param dependencies.providers the providers keyed by name
 * @param dependencies.fetch the fetch function the provider uses
 */
function configuredProvider(config: MessagingOn, { providers, fetch: fetchImpl }: CommandDependencies) {
  return providers[config.provider](config, { fetch: fetchImpl });
}

/**
 * What a reply to a provider with these `spoken` and `maxText` capabilities is held to. A written one keeps `reply.ts`'s own limit, since a provider may
 * declare a longer `maxText` than a reply should be.
 * @param capabilities the provider's capabilities
 * @param capabilities.spoken whether the provider speaks rather than writes
 * @param capabilities.maxText the longest text the provider declares
 */
function replyLimits({ spoken, maxText }: { spoken?: boolean; maxText?: number; }): { spoken?: boolean; maxText?: number; } {
  return spoken === true ? { spoken, maxText } : {};
}

/**
 * `replyLimits` for a dry run of `config`. It builds the provider only when `dependencies` find its manifest says spoken, so a probe of a written one holds no token.
 * @param config the messaging configuration of the dry run
 * @param dependencies the command's dependencies
 */
async function dryRunLimits(config: MessagingOn, dependencies: CommandDependencies): Promise<ReturnType<typeof replyLimits>> {
  return dependencies.isSpoken(config.provider) ? replyLimits((await configuredProvider(config, dependencies)).capabilities) : {};
}

/**
 * The line for `error` on `err` and its exit code; what is not an `Error` is thrown on.
 * @param error the failure to report
 * @param err the function that writes an error line
 */
function reportFailure(error: unknown, err: (line: string) => void): number {
  if (!(Error.isError(error))) throw error;
  err(`chairman:reply: ${error instanceof MessagingConfigRefusal ? "MALFORMED -- " : ""}${describeError(error)}`);
  return exitCodeFor(error);
}

/**
 * The exit code: a refusal that retrying cannot mend (usage, config, secrets) is `refused`, anything else `failed`
 * @param error the failure to classify
 */
function exitCodeFor(error: Error): number {
  const isUsage = (error as NodeJS.ErrnoException).code?.startsWith?.("ERR_PARSE_ARGS") === true;
  return isUsage || error instanceof MessagingConfigRefusal || error instanceof SecretFileRefusal ? EXIT.refused : EXIT.failed;
}

/**
 * The files `{{fleet.*}}` and `{{gate.*}}` read, named the way `watch.ts`'s `hostReaders` names them for the watcher: the two files `fleet-watch` writes under the
 * project's `runs/`, and the tick's completion record beside the wake ledger. Without them those placeholders refuse ("this host named no fleet-watch state files").
 * Returns no `gateRecordPath` when the host could not name one, said on `err`
 * @param options the project root, the wake ledger path resolver and the error writer
 * @param options.root the project root
 * @param options.wakeLedger resolves the wake ledger path
 * @param options.err the function that writes an error line
 */
async function hostFiles({ root, wakeLedger, err }: { root: string; wakeLedger: () => Promise<string>; err: (line: string) => void; }): Promise<{ fleet: { statePath: string; capturesPath: string; }; gateRecordPath?: string; }> {
  const fleet = { statePath: join(root, "runs", "fleet-watch-state.json"), capturesPath: join(root, "runs", "fleet-captures-state.json") };
  try {
    return { fleet, gateRecordPath: completionPath(await wakeLedger()) };
  } catch (error) {
    err(`chairman:reply: this host could not name the work-tick completion record, so {{gate.*}} will refuse: ${describeError(error)}`);
    return { fleet };
  }
}

/**
 * Returns the exit code
 * @param result the outcome of the send
 * @param streams the functions that write the output and error lines
 * @param streams.out the function that writes an output line
 * @param streams.err the function that writes an error line
 */
function report(result: Awaited<ReturnType<ReturnType<typeof createReply>["send"]>>, { out, err }: { out: (line: string) => void; err: (line: string) => void; }): number {
  if (result.outcome === "sent") {
    out(`chairman:reply: sent ${result.messageRef}`);
    return EXIT.ok;
  }
  if (result.outcome === "refused") {
    for (const line of refusalLines(result)) err(line);
    return EXIT.refused;
  }
  err(`chairman:reply: FAILED, the provider did not deliver it: ${result.error}`);
  return EXIT.failed;
}

/**
 * Returns one line per problem, then the corrected text when the readers' values make it pass, then the sendable text
 * @param refusal the refused outcome of the send
 * @param refusal.problems the problems found with the text
 * @param refusal.sendable the text that could be sent instead, when there is one
 * @param refusal.corrected the corrected text, when the readers' values make it pass
 */
function refusalLines({ problems, sendable, corrected }: Extract<Awaited<ReturnType<ReturnType<typeof createReply>["send"]>>, { outcome: "refused"; }>): string[] {
  const lines = problems.map(({ placeholder, reason }) => `chairman:reply: REFUSED ${placeholder ?? "(free text)"}: ${reason}`);
  if (corrected !== undefined) lines.push(`chairman:reply: corrected, send this instead (every fact in it is re-read when it goes): ${corrected}`);
  if (sendable !== undefined) lines.push(`chairman:reply: sendable instead: ${sendable}`);
  return lines;
}

/**
 * Everything `send` does short of the provider and the ledger: the same checks, the same readers.
 * Returns the exit code
 * @param text the text to check
 * @param dependencies the readers, the clock and the limits the check uses
 * @param streams the functions that write the output and error lines
 * @param streams.out the function that writes an output line
 * @param streams.err the function that writes an error line
 */
async function dryRun(text: string, dependencies: Parameters<typeof prepareReply>[1], { out, err }: { out: (line: string) => void; err: (line: string) => void; }): Promise<number> {
  const prepared = await prepareReply(text, dependencies);
  if (prepared.outcome === "refused") return report({ ...prepared }, { out, err });
  for (const line of dryRunLines(prepared)) out(line);
  return EXIT.ok;
}

/**
 * What `--dry-run` prints for a text that WOULD send: the text as it would go, then what each placeholder resolved to.
 * @param prepared the checked text
 * @param prepared.text the text as it would go
 * @param prepared.values what each placeholder resolved to
 */
function dryRunLines({ text, values }: Extract<Awaited<ReturnType<typeof prepareReply>>, { outcome: "checked"; }>): string[] {
  const resolved = Object.entries(values).map(([placeholder, value]) => `chairman:reply:   ${placeholder} = ${value}`);
  return ["chairman:reply: dry run, would send:", text, ...resolved, "chairman:reply: dry run: nothing was sent and nothing was written to the ledger"];
}

function flagRefusal(word: string): string {
  return `chairman:reply: REFUSED ${JSON.stringify(word)}: it starts with "--", so it reads as a flag and not as words to the chairman. This command takes \`--to <ref>\`, \`--dry-run\` and the text, `
    + "and nothing else (it asks no session); reword the text. Nothing was sent";
}

/**
 * A word is flag-shaped when it is `--` and a letter: `--session=liaison`, `--to`. ANY word, not only the first, because `as of 20:59Z --session=liaison` is the same
 * mistake with a sentence in front of it. `--` followed by a letter and not `--` alone, so an em-dash typed as ` -- ` or a rule of dashes is still prose.
 * Returns the first such word
 * @param text the text to look in
 */
function flagShapedWord(text: string): string | undefined {
  return text.split(/\s+/).find((word) => /^--[A-Za-z]/.test(word));
}

/**
 * Returns the parsed arguments; the text is undefined when it is to be read from stdin
 * @param argv the arguments after the script
 */
function parseCommandLine(argv: string[]): { text: string | undefined; replyTo: string | undefined; dryRun: boolean; } {
  const { values, positionals } = parseArgs({ args: argv, options: { to: { type: "string" }, "dry-run": { type: "boolean" } }, allowPositionals: true });
  return { text: positionals.length > 0 ? positionals.join(" ") : undefined, replyTo: values.to, dryRun: values["dry-run"] === true };
}

/**
 * `--to` names the chairman's message this answers, and `messaging:measure` reads time-to-answer off it, so a ref no inbound line holds would be a reply that answers nothing.
 * Returns true when it is absent (recorded as null) or the ref of a message the ledger took in
 * @param replyTo the `--to` ref, when one was given
 * @param ledgerPath the path of the ledger to look in
 */
function isKnownInbound(replyTo: string | undefined, ledgerPath: string): boolean {
  return replyTo === undefined || readLedgerLines(ledgerPath).some((line) => line.direction === "in" && line.messageRef === replyTo);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
