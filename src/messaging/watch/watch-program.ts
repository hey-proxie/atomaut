import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { FAILURE_LEDGER_FILE } from "../../failures/failure-ledger.ts";
import { stateEntryPath } from "../../host/host-config.ts";
import { hostFilePath } from "../../install/paths.ts";
import { settingsRootOf } from "../../lib/state-files/settings-root.ts";
import { HOME_CHECKOUT, homeProjectDeclaration,TICKET_ONLY_CHECKOUT } from "../../project/project-config.ts";
import { CANARY_STATE_FILE, machineryFlagOn, parseCanaryState } from "../../ticket-mode/seat-prompt/canary-state.ts";
import { doesTicketHostSetMessaging, readMessagingConfig } from "../config.ts";
import { MessagingConfigRefusalError, PROJECT_FILE } from "../config/refusal.ts";
import { REFUSE_ASKING_ANNOUNCEMENTS_FLAG } from "../core.ts";
import { createLedger } from "../ledger/ledger.ts";
import { defaultLedgerPath, isAccountDeclared, trackerRepository } from "../ledger/state.ts";
import type { Readers } from "../placeholders.types.ts";
import { pluginProviders } from "../providers/plugin.ts";
import type { MessagingProvider } from "../providers/provider-contract.types.ts";
import { SecretFileRefusalError } from "../providers/secret.ts";
import { createGhReader } from "../replies/gh-reader.ts";
import type { IncidentReaders } from "../sources/incidents.types.ts";
import type { BuildProviderInput, ConfiguredWatch, ErrorClass, ExitCodeInput, ExitSignal, LineWriter, MainDependencies, ProviderTable, ProviderToStartInput, ReaderAndRefuses, ReaderAndRefusesInput, RefusalInput, StartedProvider, StartRefusal, WatchArgumentsInput, WatchNeeds, WatchReader, WatchSite } from "../watch.types.ts";
import { hostReaders } from "./host-readers.ts";
import { runWatch } from "./pass.ts";
import { hostFiles } from "./watch-list/host-files.ts";
import { createWatchReaders } from "./watch-list/real-readers.ts";

export { assertReadOnlyGh } from "../replies/gh-read-only-guard.ts";
export { createGhReader } from "../replies/gh-reader.ts";

const IDLE_ACTIONS = new Set(["duplicate", "held", "held-back", "already-cleared", "resolved-before-sent", "abandoned"]);
const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });

/** The only methods a reader has. A fixture reader that throws on every OTHER name is how the tests prove the run is read-only. */
export const READ_METHODS = Object.freeze(["issuesLabelled", "issueComments", "mergedPullsSince", "redPulls"]);

/**
 * What a caller may leave out. A spread and not parameter defaults: each default is a branch, and `main` was past the complexity limit. `root` is `HOME_CHECKOUT`
 * and NOT `process.cwd()` (#3485): the unit in tool form runs from the TOOL's checkout, which holds no `.agent-org/`, so a cwd root exited 2 on the project declaration.
 */
const DEFAULT_DEPS = () => ({
  root: HOME_CHECKOUT, env: process.env, home: homedir(), now: Date.now, github: undefined as WatchReader | undefined, readers: undefined as IncidentReaders | undefined,
  watchReaders: undefined as Readers | undefined,
  providers: pluginProviders() as ProviderTable, fetch: globalThis.fetch,
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/**
 * The exit code: 0 done (or off), 1 something failed this tick, 2 refused to start.
 * @param dependencies the injected dependencies, each optional
 * @param dependencies.root the checkout being watched
 * @param dependencies.env the process environment
 * @param dependencies.home the home whose ledger is written
 * @param dependencies.now the clock
 * @param dependencies.github the injected GitHub reader, if any
 * @param dependencies.readers the injected host readers, if any
 * @param dependencies.watchReaders the injected watch readers, if any
 * @param dependencies.providers the providers by name
 * @param dependencies.fetch the fetch the providers use
 * @param dependencies.out says a line on stdout
 * @param dependencies.err says a line on stderr
 * @param dependencies.refusesAskingAnnouncements whether announcements that ask are refused
 */
export async function main(dependencies: MainDependencies = {}): Promise<number> {
  const { root, env, home, now, github, readers, watchReaders, providers, fetch: fetchImpl, out, err, refusesAskingAnnouncements } = { ...DEFAULT_DEPS(), ...dependencies };
  const configured = configToWatch({ root, home, env, out, err });
  if ("exit" in configured) return configured.exit;
  const started = await providerToStart({ config: configured.config, env, github, providers, fetch: fetchImpl, err });
  if ("exit" in started) return started.exit;
  const { reader, refuses } = readerAndRefuses({ github, refusesAskingAnnouncements, err });
  const result = await runWatch(await watchArguments({ refuses, reader, provider: started.provider, root, config: configured.config, github, readers, watchReaders, now, home, env, err }));
  for (const { key, action } of result.decisions) if (!IDLE_ACTIONS.has(action)) out(`${key}: ${action}`);
  return exitCodeOf(result);
}

function configToWatch({ root, home, env, out, err }: WatchSite): ExitSignal | ConfiguredWatch {
  if (root === TICKET_ONLY_CHECKOUT) return { exit: exitWithNoProject(hostFilePath(env, home), { out, err }) };
  const config = loadConfig(root, home, err);
  if (config === null) return { exit: EXIT.refused };
  if (!config.enabled) return { exit: EXIT.ok };
  return { config };
}

/** The exit code of a host with no project, which has nothing to watch: one OFF line on `out` when no messaging is set in the host file at `hostPath` (HEY-374), silent when there is (a timer would repeat it), and a refusal on `err` when the file cannot be read. */
function exitWithNoProject(hostPath: string, { out, err }: Pick<WatchSite, "out" | "err">): number {
  try {
    if (!doesTicketHostSetMessaging(hostPath)) out(`messaging: OFF (no messaging is set in ${hostPath}); nothing to watch`);
    return EXIT.ok;
  } catch (error) {
    reportRefusal(error, MessagingConfigRefusalError, err);
    return EXIT.refused;
  }
}

async function providerToStart({ config, env, github, providers, fetch: fetchImpl, err }: ProviderToStartInput): Promise<ExitSignal | StartedProvider> {
  const refusal = refusalToStart({ config, env, github, providers });
  if (refusal !== null) {
    err(`messaging:watch: ${refusal.message}`);
    return { exit: refusal.code };
  }
  const provider = await buildProvider({ config, providers, fetch: fetchImpl, err });
  return provider === null ? { exit: EXIT.failed } : { provider };
}

/**
 * The reader and the refusal flag: an INJECTED `github` is a test's, and the flag is read from the state only for a real host, as the readers are: a test that injects `github` says
 * what it means with `refusesAskingAnnouncements`.
 * @param need whose reader and flag are built
 * @param need.github the injected reader, if any
 * @param need.refusesAskingAnnouncements the caller's own flag, if any
 * @param need.err says a line
 * @returns the reader and the flag the watch runs with
 */
function readerAndRefuses({ github, refusesAskingAnnouncements, err }: ReaderAndRefusesInput): ReaderAndRefuses {
  const reader = github ?? createGhReader();
  const refuses = refusesAskingAnnouncements ?? (github === undefined && isCanaryFlagOn(REFUSE_ASKING_ANNOUNCEMENTS_FLAG, err));
  return { reader, refuses };
}

/**
 * The one pass's arguments: the reader, the provider and the repo, the summary and the release repos, the readers and watch readers of a real host, and the ledger.
 * @param need what the pass is asked with
 * @param need.refuses whether announcements that ask are refused
 * @param need.reader the reader the sources read through
 * @param need.provider the messaging provider
 * @param need.root the checkout being watched
 * @param need.config the loaded configuration
 * @param need.github the injected reader, if any
 * @param need.readers the injected readers, if any
 * @param need.watchReaders the injected watch readers, if any
 * @param need.now the clock
 * @param need.home the home whose ledger the pass writes
 * @param need.env the environment, which may name the host file
 * @param need.err says a line
 * @returns the arguments `runWatch` takes
 */
async function watchArguments({ refuses, reader, provider, root, config, github, readers, watchReaders, now, home, env, err }: WatchArgumentsInput): Promise<WatchNeeds> {
  return {
    refusesAskingAnnouncements: refuses, failureLogPath: refuses ? stateEntryPath(FAILURE_LEDGER_FILE) : null,
    github: reader, provider, repo: trackerRepository(root), summary: config.summary, releaseRepos: github === undefined ? declaredCodeRepos(root) : [], milestonesPath: config.milestones,
    readers: readers ?? (github === undefined ? hostReaders({ root, home, env, err, github: reader }) : undefined),
    watchReaders: watchReaders ?? (github === undefined ? createWatchReaders(trackerRepository(root), { now, files: await hostFiles({ root, err: (line) => err(`messaging:watch: ${line}`) }) }) : undefined),
    ledger: createLedger({ path: defaultLedgerPath(home, env), now }), now, log: err,
  };
}

/**
 * The provider, or null after saying why it could not be built (the line names the file and never holds a secret).
 * @param need what the provider is built from
 * @param need.config the messaging configuration
 * @param need.providers the providers by name
 * @param need.fetch the fetch the provider uses
 * @param need.err says a line
 */
async function buildProvider({ config, providers, fetch: fetchImpl, err }: BuildProviderInput): Promise<MessagingProvider | null> {
  try {
    return await providers[config.provider](config, { fetch: fetchImpl, log: err });
  } catch (error) {
    return reportRefusal(error, SecretFileRefusalError, err);
  }
}

/**
 * Says an `expected` refusal on `write` and returns null; any other `error` is thrown on.
 * @param error what was thrown
 * @param expected the class of refusal that is reported
 * @param write says a line
 */
function reportRefusal(error: unknown, expected: ErrorClass, write: LineWriter): null {
  if (!(error instanceof expected)) throw error;
  write(`messaging:watch: ${error.message}`);
  return null;
}

/**
 * Whether a machinery flag is ON in the canary state (agent-org#1222). Read here, in `main`, and handed to the core as a boolean, because the core reads no
 * file. An absent state is OFF; an unreadable one is OFF too, with a line saying so, so a broken state file keeps the guard off and never stops the watch.
 * @param name the machinery flag's name in the canary state
 * @param writeLine says a line
 */
function isCanaryFlagOn(name: string, writeLine: LineWriter): boolean {
  try {
    const path = stateEntryPath(CANARY_STATE_FILE);
    return machineryFlagOn(parseCanaryState(existsSync(path) ? readFileSync(path, "utf8") : null), name);
  } catch (error) {
    writeLine(`messaging:watch: ${CANARY_STATE_FILE} is unreadable (${String((error as Error).message).split("\n", 1)[0]}); ${name} reads OFF.`);
    return false;
  }
}

/**
 * Why this program will not start, or null. Without a declared account, `gh` would spend a person's stored credentials, so the run refuses to start.
 * @param need what the program is asked with
 * @param need.config the loaded configuration
 * @param need.env the process environment
 * @param need.github the injected reader, if any
 * @param need.providers the providers by name
 */
function refusalToStart({ config, env, github, providers }: RefusalInput): StartRefusal | null {
  if (github === undefined && !isAccountDeclared(env)) {
    return { code: EXIT.refused, message: "no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to read as whoever `gh` last logged in as (#1967)" };
  }
  if (providers[config.provider] === undefined) {
    return { code: EXIT.failed, message: `messaging.provider is "${config.provider}" and this program has no implementation of it yet (row 3, ${homeProjectDeclaration().tracker[0].repo}#2902)` };
  }
  return null;
}

export function exitCodeOf({ decisions, failures, unanswered }: ExitCodeInput): number {
  const refused = decisions.some(({ action }) => action === "failed" || action === "invalid");
  return refused || failures.length > 0 || unanswered.length > 0 ? EXIT.failed : EXIT.ok;
}

/**
 * Null after saying why.
 * @param root the checkout being watched
 * @param home the home whose configuration is read
 * @param writeLine says a line
 */
function loadConfig(root: string, home: string, writeLine: LineWriter): ReturnType<typeof readMessagingConfig> | null {
  try {
    return readMessagingConfig(resolve(root), { home });
  } catch (error) {
    return reportRefusal(error, MessagingConfigRefusalError, writeLine);
  }
}

/**
 * Every repository the project declares as code, each once: the packages whose releases the chairman is told about. `root` is the checkout, and the
 * declaration is under its settings root (HEY-2).
 */
export function declaredCodeRepos(root: string): string[] {
  const declarationPath = join(settingsRootOf(root), PROJECT_FILE);
  const declared = JSON.parse(readFileSync(declarationPath, "utf8"))?.code;
  const repos = Array.isArray(declared) ? declared.map((entry) => entry?.repo).filter((repository) => typeof repository === "string" && /^[\w.-]+\/[\w.-]+$/.test(repository)) : [];
  return [...new Set(repos)];
}
