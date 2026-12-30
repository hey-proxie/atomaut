/**
 * `messaging:listen` (a11ign/a11ign#2907): THE LONG-RUNNING PROGRAM THE `chairman-listen` UNIT RUNS. It reads the ids and the token its provider
 * keeps in files, takes the single-instance lock, and hands what the provider hears to the inbound core until it is told to stop.
 * `poll.ts` is the loop; this file is everything that has to be true BEFORE the loop starts, and the exit code after it.
 *
 * **ONE LISTENER, AND TWO THINGS ENFORCE IT.** The lock file (`listener-lock.ts`) refuses a second instance on this host, naming the pid that holds it; a
 * `409 Conflict` from Telegram refuses one anywhere else (another host with the same token, a `messaging:pair` still running). Neither is
 * retried: a listener that waits for the other to stop is a second poller the moment it does.
 *
 * **NOTHING IS SENT TO A WORKER FROM HERE.** `handle` says `forward` for an accepted message and `createForwarder` hands it to `answers.ts`
 * (#2908), which checks it with `isAccepted` and writes the chairman-attributed comment and the labels; the chairman is told what happened.
 * What is NOT an answer (a message that replies to nothing the organisation asked) goes to row 10's `converse`, which queues it for the `liaison` and nobody else.
 *
 * **THE QUEUE LOADS ON THE FIRST MESSAGE, AND ONLY `converse.ts` NAMES IT.** `prompt-session.ts` and `handoff-queue.ts` read the project's declaration when they are
 * imported and REFUSE without it (the `chairman-listen` unit sets `$ATOMAUT_HOST`, #3064). A message `converse` could not queue for that reason is TOLD to the
 * chairman (a send) and ledgered `refused` by `tellingWhenUndelivered`, never dropped. When that send fails too, the notice is sent again every minute, up to
 * three times (`retryUndeliveredNotices`, A11-502), and a last failure is said on the journal.
 *
 * **THE GITHUB WRITES ARE THE UNIT'S ACCOUNT, NEVER THE PERSON'S (#1967).** This is the one program here that writes to GitHub, so it refuses to
 * start where no account is declared, as `watch.ts` does for its reads; a ticket-only host is the exception `listenerGithub` explains.
 *
 * EXIT CODES: 0 stopped when told to (or messaging is off, or `--help`), 1 failed while running, 2 REFUSED to start or told to stop by Telegram (a flag it
 * does not have, config, secrets, no chairman paired yet, the lock, a 409). The unit does not restart a 2: a refusal does not mend itself, and restarting one
 * that is a 409 makes this listener the second poller in a fight.
 *
 * #3443: THE LISTENER IS LONG-RUNNING AND HOLDS ITS MODULES, so its journal's first line says which atomaut version it loaded: the proof that a move of the tool
 * checkout was followed by a restart, and the line `orchestrator`'s read-back after a move looks for.
 */

import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

import { hostFilePath } from "../install/paths.ts";
import { REFUSED_EXIT } from "../install/refused-exit.ts";
import { attemptAsync } from "../lib/attempt.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { ANSWER_PREFIX } from "../project/project-vocabulary.ts";
import { interruptSession } from "../sessions/interrupt-session-program.ts";
import { createAnswers } from "./answers.ts";
import type { GithubWriter } from "./answers.types.ts";
import { speaking } from "./answers/spoken.ts";
import type { LineSink } from "./chats.types.ts";
import { doesTicketHostSetMessaging, hostMessagingConfig, TICKET_HOST_SETS_MESSAGING } from "./config.ts";
import type { MessagingOn } from "./config.types.ts";
import { MessagingConfigRefusal } from "./config/refusal.ts";
import { converseFor, RECIPIENT } from "./converse.ts";
import { heardFrom, inboundRef } from "./converse/message-ref.ts";
import { createInbound } from "./inbound.ts";
import type { Accepted } from "./inbound.types.ts";
import { createIntentHandler } from "./intent.ts";
import { createLedger, describeError } from "./ledger/ledger.ts";
import { defaultLedgerPath, isAccountDeclared, readChairman, trackerRepository } from "./ledger/state.ts";
import type { AcceptedConsumer, AcceptedHandler, AnswerWiring, Chairman, ClearKeyboard, ConversePorts, ForwarderPorts, ListenerWiringSite, MainDependencies, NotWrittenFailure, NotWrittenPorts, OutgoingMessage, PollingStart, ProjectSite, QueuedDelivery, QueuedRetry, RefusalMarked, StopFunction, Streams, TellPorts } from "./listen.types.ts";
import { sendNotice, startNoticeRetries } from "./listen/notice-retries.ts";
import { acquireLock, ListenerLockHeld } from "./listener-lock.ts";
import { createOffsetStore } from "./offsets.ts";
import type { Readers } from "./placeholders.types.ts";
import { messagingListener } from "./providers/plugin.ts";
import type { MessagingProvider } from "./providers/provider-contract.types.ts";
import { SecretFileRefusal } from "./providers/secret.ts";
import { createGithubWriter } from "./replies/github-writer.ts";
import { listenUntilReplaced, loadedRoot } from "./watch/release-watch.ts";
import { hostFiles } from "./watch/watch-list/host-files.ts";
import { createWatchReaders } from "./watch/watch-list/real-readers.ts";
export { NOTICE_MAX_AGE_MS, NOTICE_MAX_TRIES, NOTICE_RETRY_EVERY_MS, retryUndeliveredNotices, startNoticeRetries, undeliveredNotices } from "./listen/notice-retries.ts";
export { acquireLock, ListenerLockHeld, processStart } from "./listener-lock.ts";

export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: REFUSED_EXIT });

export const USAGE = [
  "usage: messaging:listen [-h | --help]",
  "  Long-running: hands what the project's provider hears (Telegram's updates, or a microphone) to the inbound core. One listener per host; the `chairman-listen` unit runs it.",
  "  It takes no flags but --help: the project comes from $ATOMAUT_HOST, and a second instance is refused.",
  "  -h, --help    print this and exit: nothing is read, no lock is taken and no request is made",
].join("\n");
const LOCK_FILE = "listener.lock";
const OFFSET_FILE = "offset.json";
/**
 * A PROVIDER WITH AN `identity` NEEDS NO CHAIRMAN FILE (HEY-70): it vouches for who speaks, so the listener mints for these ids, which name no account.
 * `inbound` needs integers, and `accept` checks the identity and not these.
 */
export const ROOM_CHAIRMAN = Object.freeze({ userId: 1, chatId: 1 });

/** The label that wakes `ceo` with the answer: the vocabulary's answer prefix and the session, never a literal (`project-vocabulary.test.ts` refuses one). */
const ANSWER_LABEL = `${ANSWER_PREFIX}ceo`;
const NO_ACCOUNT = "no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to write as whoever `gh` last logged in as (#1967)";
const WRITE_FAILED_TEXT = "Could not reach GitHub to record that. Nothing was written; do it again to retry.";

/**
 * What a caller may leave out. A spread and not parameter defaults, as `watch.ts` does. `root` is `HOME_CHECKOUT` and NOT `process.cwd()` (#3485): the unit in
 * tool form runs from the TOOL's checkout, which holds no `.agent-org/`, so a cwd root exited 2 on the project declaration; `$ATOMAUT_HOST` names the project there,
 * and where it is unset the installed layout still answers the directory the command ran in.
 */
const DEFAULT_DEPS = () => ({
  root: HOME_CHECKOUT, home: homedir(), now: Date.now, fetch: globalThis.fetch, signal: undefined as AbortSignal | undefined,
  sleep: (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }),
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
  onForward: undefined as AcceptedHandler | undefined,
  converse: undefined as AcceptedHandler | undefined,
  github: undefined as GithubWriter | undefined,
  readers: undefined as Readers | undefined,
  env: process.env as Record<string, string | undefined>,
  interruptSeat: () => interruptSession({ label: RECIPIENT }),
  provider: undefined as MessagingProvider | undefined, conversePorts: undefined as ConversePorts | undefined, entry: process.argv[1] as string | undefined, loaded: loadedRoot(import.meta.url),
});

async function listen(dependencies: Parameters<typeof main>[0], config: MessagingOn): Promise<void> {
  const resolved = { ...DEFAULT_DEPS(), ...dependencies };
  const paired = config.chairmanFile === null ? null : readChairman(config.chairmanFile);
  const lock = acquireLock(join(stateDirectory(resolved.home, resolved.env), LOCK_FILE));
  let stopRetries: StopFunction = noRetries;
  try {
    await pollForMessages({ config, paired, state: stateDirectory(resolved.home, resolved.env), keepStop: (stop) => (stopRetries = stop) }, resolved);
  } finally {
    await stopRetries();
    lock.release();
  }
}

export type ListenerDependencies = ReturnType<typeof DEFAULT_DEPS>;
/** `DEFAULT_DEPS` with a caller's `overrides`: what `listen` resolves, for a test that wires a listener of its own. */
export const listenerDependencies = (overrides: Partial<ListenerDependencies>): ListenerDependencies => ({ ...DEFAULT_DEPS(), ...overrides });

/** A stop that does nothing, the stop of notice retries before they start. */
const noRetries: StopFunction = async () => {};

/**
 * The polling itself, with the `config`, the `paired` chairman (null with no chairman file) and `state` directory `listen` read. `keepStop` is handed the notice retries' stop as soon as they start, so `listen`'s `finally` stops them, and the drain's waits, however the polling ends; `deps` are `main`'s, with the defaults in.
 * @param start the config, the paired chairman and the state directory the polling starts from
 * @param start.config the config the polling is for
 * @param start.paired the paired chairman, or null with no chairman file
 * @param start.state the state directory the polling keeps its offsets in
 * @param start.keepStop keeps the notice retries' stop until the listener ends
 * @param dependencies what the listener is given, with the defaults in
 */
async function pollForMessages({ config, paired, state, keepStop }: PollingStart, dependencies: ListenerDependencies): Promise<void> {
  const { now, sleep, err, signal } = dependencies;
  const { ledger, chairman, inbound, provider, send, conversation, answers, ending } = await wireListener({ config, paired }, dependencies);
  retryQueuedEveryMinute(conversation, { until: ending.signal, log: err });
  const stopping = stoppableBy(signal);
  keepStop(endingWaits(ending, startNoticeRetries({ ledger, send, now, log: err, signal: stopping })));
  await listenUntilReplaced(listeningProvider(provider, config), {
    inbound, offsets: createOffsetStore(offsetPathOf(state, config, provider), { log: err }), chairman, sleep, log: err, signal: stopping,
    onIntent: createIntentHandler({ provider, ledger, log: err, interruptSeat: dependencies.interruptSeat }),
    onForward: forwarderOf(dependencies, { answers, ledger, send, conversation, provider }),
  }, { state, now, started: { entry: dependencies.entry, loaded: dependencies.loaded } });
}

/** The `provider`, REFUSED when it cannot listen, naming the one `config` asks for. */
function listeningProvider(provider: MessagingProvider, config: Pick<MessagingOn, "provider">): MessagingProvider {
  if (provider.listen === undefined) throw new Error(`messaging.provider ${config.provider} cannot listen: its plugin offers no inbound loop`);
  return provider;
}

/**
 * The forwarder an accepted message goes to: the one `dependencies` give, or else the answers path, which tells the chairman when a message cannot be delivered.
 * @param dependencies what the listener is given, with `onForward`, `converse` and `interruptSeat` optional
 * @param wired the answers path, ledger, send, conversation and provider the listener is wired with
 */
function forwarderOf(dependencies: ListenerDependencies, wired: Pick<Awaited<ReturnType<typeof wireListener>>, "answers" | "ledger" | "send" | "conversation" | "provider">): AcceptedHandler {
  const { answers, ledger, send, conversation, provider } = wired;
  const { converse, err, onForward } = dependencies;
  return onForward ?? createForwarder({ answers, send, converse: tellingWhenUndelivered({ ledger, send, converse: converse ?? conversation.forward }), log: err, clearKeyboard: clearKeyboardOf(provider) });
}

/**
 * The offset file of the listener under `state`, for the provider's own events.
 * @param state the state directory the offset file is kept in
 * @param config the messaging config the listener runs with
 * @param provider the provider whose offsets these are
 */
function offsetPathOf(state: string, config: MessagingOn, provider: Pick<MessagingProvider, "identity">): string {
  return join(state, offsetFileOf(config, provider));
}

/** A `provider` with an `identity` numbers its own events, far above Telegram's update ids, so the one `config` names keeps its offset apart: Telegram asked from it would forget every update. */
function offsetFileOf(config: MessagingOn, provider: Pick<MessagingProvider, "identity">): string {
  return provider.identity === undefined ? OFFSET_FILE : `offset-${config.provider}.json`;
}

/** How often the listener looks again for an order the liaison has not been given. */
const RETRY_QUEUED_MS = 60_000;

/**
 * Asks `conversation` every minute to deliver what is queued for the liaison, until `until` ends, and says a try that failed on `log`. Nothing else on the machine delivers it, so a message whose
 * first wait ended would otherwise lie in the queue until the next message came.
 */
export function retryQueuedEveryMinute(conversation: QueuedDelivery, { until, log }: QueuedRetry): void {
  const attempt = async (): Promise<void> => {
    const tried = await attemptAsync(() => conversation.deliverQueued());
    if (!tried.ok) log(`messaging:listen: the queue could not be tried again: ${describeError(tried.error)}`);
  };
  const timer = setInterval(() => void attempt(), RETRY_QUEUED_MS);
  until.addEventListener("abort", () => clearInterval(timer), { once: true });
}

/** `stop`, after ending the drain's waits through `ending`: a `herdr agent wait` left running would keep a listener that has ended alive. */
function endingWaits(ending: AbortController, stop: StopFunction): StopFunction {
  return () => {
    ending.abort();
    return stop();
  };
}

/**
 * The ledger, the provider and the two consumers of what comes in, built in this order from `config`, the `paired` chairman and `deps`; `ending` ends a drain's wait. The provider is the listening one of the plugin the project
 * names (A11-162): it reads the token and the chairman's chat id as the listener always did, and not the announcements channel. The queue is `prompt:session`'s own, at the path it and the
 * gate resolve from no `--ledger`: a message for the liaison lands where the liaison's next wake reads it.
 * @param site the config and the paired chairman the listener is wired for
 * @param site.config the config the listener is wired for
 * @param site.paired the paired chairman, or null with no chairman file
 * @param dependencies what the listener is given, with the defaults in
 */
export async function wireListener({ config, paired }: ListenerWiringSite, dependencies: ListenerDependencies) {
  const ending = new AbortController();
  const ledger = createLedger({ path: defaultLedgerPath(dependencies.home, dependencies.env), now: dependencies.now });
  const provider = dependencies.provider ?? await messagingListener(config, { fetch: dependencies.fetch, sleep: dependencies.sleep, log: dependencies.err });
  const chairman = paired ?? roomChairman(config, provider);
  const inbound = createInbound({ ledger, chairman, identity: provider.identity });
  const send = speaking(provider.capabilities, (message: OutgoingMessage) => provider.send(message));
  const conversation = converseFor(provider.capabilities, { chairman, ledger, send, now: dependencies.now, live: config.liveDelivery, until: ending.signal, ...dependencies.conversePorts });
  const answers = await listenerAnswers({ ledger, chairman, conversation }, dependencies);
  return { ledger, chairman, inbound, provider, send, conversation, answers, ending };
}

/** The ids of a listener whose `config` names no chairman file. REFUSES a `provider` that declares no identity either: nothing would say who is speaking. */
export function roomChairman(config: Pick<MessagingOn, "provider">, provider: Pick<MessagingProvider, "identity">): Chairman {
  if (provider.identity !== undefined) return ROOM_CHAIRMAN;
  throw Object.assign(new Error(`messaging.provider ${config.provider} has no chairman file and declares no identity`), { refusal: true });
}

/**
 * The answers path over `ledger` for `chairman`. `explain` and `stuck` order the liaison through the one module that queues (`conversation`, from `converse.ts`); nothing else here can. `deps` bring a test's own `github` and `readers`.
 * @param wiring the ledger, the chairman and the conversation the answers path is built over
 * @param wiring.ledger the ledger the answers are written to
 * @param wiring.chairman the chairman the answers are for
 * @param wiring.conversation the queue the liaison orders go through
 * @param dependencies what the listener is given, with the defaults in
 */
async function listenerAnswers({ ledger, chairman, conversation }: AnswerWiring, dependencies: ListenerDependencies) {
  const { root, now, err, github, readers } = dependencies;
  const verifying = readers ?? (github === undefined ? await verifyingReaders({ root, now, err }) : undefined);
  return createAnswers({ ledger, github: github ?? listenerGithub(dependencies), chairman, answerLabel: ANSWER_LABEL, now, readers: verifying, orders: { liaison: (order) => conversation.orderLiaison(order) } });
}

/**
 * The GitHub the answers path of the listener on `root` writes through. **A TICKET-ONLY HOST IS THE ONE HOST THAT LISTENS WITH NO ACCOUNT DECLARED in `env`** (`listenWhenConfigured` refuses any other):
 * it has no rows for a request to be asked on, so its listener (the voice microphone loop) writes nothing to GitHub, and its `listener` service declares no `GH_CONFIG_DIR`, as the host's other services do not.
 * There it is {@link refusingGithub}, so a write that ever reached it is refused and never made as whoever `gh` last logged in as (#1967).
 */
export function listenerGithub({ root, env }: Pick<ListenerDependencies, "root" | "env">): GithubWriter {
  return root === TICKET_ONLY_CHECKOUT && !isAccountDeclared(env) ? refusingGithub() : createGithubWriter();
}

/** A GitHub writer that refuses every call, naming why: no account is declared. */
function refusingGithub(): GithubWriter {
  return { readRow: refuseWrite, comment: refuseWrite, removeLabel: refuseWrite, addLabel: refuseWrite };
}

/** Refuses a GitHub call, naming that no account is declared. */
const refuseWrite = async (): Promise<never> => { throw new Error(NO_ACCOUNT); };

/**
 * The walk-through's `Verify:` reads: the watcher's own, over read-only `gh` and `systemctl`, for the project's tracker. A caller that injected its own `github` is a test's and has none unless it brings them.
 * **A WALK IS AN OPTIONAL CAPABILITY OF A LISTENER THAT ANSWERS REQUESTS, SO IT DOES NOT TAKE THE LISTENER DOWN:** a project with no readable tracker is told on the journal, and a procedure is then refused
 * on its first press (`answers.ts`: no readers, nothing written) while every other request is answered as it was.
 *
 * `{{fleet.*}}` and `{{gate.*}}` read the files `hostFiles` names, so a `Verify:` over a worker power-on can be read (#3646). A ticket-only host ({@link TICKET_ONLY_CHECKOUT}) has no `project.json` and no
 * rows to walk, so it has none and says nothing.
 * @param site the site to read: its `root` is the checkout the walk-through reads
 */
export const verifyingReaders = async (site: Parameters<typeof projectReaders>[0]): Promise<Readers | undefined> => site.root === TICKET_ONLY_CHECKOUT ? undefined : projectReaders(site);

/**
 * The walk-through readers of the project checked out at `root`, or none when its tracker or its host files cannot be read, which is said on `err`.
 * @param site the checkout to read, with `now` for the clock and `err` for the reads that failed
 */
async function projectReaders(site: ProjectSite): Promise<Readers | undefined> {
  const { root, now, err } = site;
  try {
    return createWatchReaders(trackerRepository(root), { now, files: await hostFiles({ root, err: (line) => err(`messaging:listen: ${line}`) }) });
  } catch (error) {
    err(`messaging:listen: walk-throughs are off, so a procedure brief is refused: ${describeError(error)}`);
    return undefined;
  }
}

/**
 * What the listener does with an accepted value: it answers a request on its row and tells the chairman what happened, and hands anything else to
 * `converse`. `send` speaks to the chairman's chat, so a reply needs no chat id, and a button press is NOT answered again here: `runListener` stops
 * the spinner of every press before the core sees it, and Telegram takes one answer per query.
 *
 * A message the answers path says can no longer be answered has its keyboard taken off FIRST (a11ign/a11ign#3423), so a second press cannot happen while the
 * reply is on its way; a failure to do it is logged and does not stop the reply, which is what the chairman is owed.
 *
 * A reply that carries `actions` is sent with them, and `recordSent` is told the sent message's ref (a11ign/a11ign#3425: the walk's next step is a message the ledger must know to understand a press under it).
 *
 * `clearKeyboard` is the provider's; a caller with none draws no keyboards.
 * @param ports the answers path, which answers each accepted value, with `send`, `converse`, `log` and `clearKeyboard` the listener's other ports
 */
export function createForwarder(ports: ForwarderPorts): AcceptedConsumer {
  return (accepted) => forwardAccepted(accepted, ports);
}

async function forwardAccepted(accepted: Accepted, ports: ForwarderPorts): Promise<void> {
  const answered = await attemptAsync(() => ports.answers.answer(accepted));
  if (!answered.ok) return tellNotWritten({ updateId: accepted.updateId, error: answered.error }, { send: ports.send, log: ports.log });
  const result = answered.value;
  if (result.action !== "reply") return ports.converse(accepted);
  if (result.clearKeyboard !== null) await takeKeyboardOff(ports, result.clearKeyboard);
  const sent = await ports.send({ text: result.text, ...(result.actions !== undefined && { actions: result.actions }) });
  result.recordSent?.(String(sent?.messageRef));
}

/**
 * Takes the keyboard off a message the reply is sent under. A failure is logged and the reply goes on: the chairman is owed the reply, not the keyboard.
 * @param ports the forwarder's ports, with `clearKeyboard` and `log`
 * @param messageRef the message whose keyboard is taken off
 */
async function takeKeyboardOff(ports: ForwarderPorts, messageRef: Parameters<ClearKeyboard>[0]): Promise<void> {
  if (ports.clearKeyboard === undefined) return;
  const cleared = await attemptAsync(() => ports.clearKeyboard?.(messageRef));
  if (!cleared.ok) ports.log(`messaging:listen: could not take the keyboard off message ${messageRef}: ${Error.isError(cleared.error) ? cleared.error.message : String(cleared.error)}`);
}

/** `failure` is the update that could not be answered. It is in the ledger already, so it will not come again; the chairman is told through `ports`, and the next press resumes from the last step recorded. */
async function tellNotWritten(failure: NotWrittenFailure, ports: NotWrittenPorts): Promise<void> {
  ports.log(`messaging:listen: update ${failure.updateId} could not be answered: ${Error.isError(failure.error) ? failure.error.message : String(failure.error)}`);
  await ports.send({ text: WRITE_FAILED_TEXT });
}

/**
 * The forwarder's `clearKeyboard` for a provider: the provider's own (messaging contract 1.1), and nothing to do for one without it, which draws no keyboards.
 * @param provider the provider whose `clearKeyboard` is called
 */
export function clearKeyboardOf(provider: Pick<MessagingProvider, "clearKeyboard">): ClearKeyboard {
  return async (messageRef) => { await provider.clearKeyboard?.(messageRef); };
}

/**
 * A message `converse` could not take, because it threw before it wrote a ledger line of its own (the queue would not load, which is what a missing
 * `$ATOMAUT_HOST` looks like, or would not run), is TOLD to the chairman as not delivered and ledgered `refused`, then thrown. One `converse` did account
 * for keeps its own line, and its throw stands: a second line would say the same message was refused after it was queued.
 * @param ports the ledger the refusals are written to, with `send` and `converse` the listener's ports for the notice and the queue
 */
export function tellingWhenUndelivered(ports: TellPorts): AcceptedConsumer {
  return (accepted) => deliverOrRefuse(accepted, ports);
}

async function deliverOrRefuse(accepted: Accepted, ports: TellPorts): Promise<void> {
  try {
    await ports.converse(accepted);
  } catch (error) {
    if (ports.ledger.read().some((line) => line.origin === "converse" && line.updateId === accepted.updateId)) throw error;
    await refuse(accepted, error, ports);
  }
}

async function refuse(accepted: Accepted, cause: unknown, ports: TellPorts): Promise<never> {
  const ack = await sendNotice(ports.send, inboundRef(accepted));
  ports.ledger.append({
    direction: "in", origin: "converse", updateId: accepted.updateId, messageRef: inboundRef(accepted), ...heardFrom(accepted), verdict: "refused", handoff: null,
    ackRef: ack.ref, error: describeError(cause),
  });
  if (ack.error !== null) throw new Error("the queue could not be reached and the chairman could not be told", { cause: ack.error });
  throw new Error(`the queue could not be reached (message update ${accepted.updateId})`, { cause });
}

/**
 * One signal that also aborts on SIGTERM and SIGINT, so `systemctl stop` ends a long poll at once.
 * @param given the signal the caller gave, or none
 */
function stoppableBy(given: AbortSignal | undefined): AbortSignal {
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (given?.aborted === true) stop();
  given?.addEventListener("abort", stop, { once: true });
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  return controller.signal;
}

/**
 * Where the listener keeps its lock and offset: beside the ledger it shares with the watcher.
 * @param home the home directory the ledger is in
 * @param environment the environment, which may name the host file
 */
export function stateDirectory(home: string, environment: Readonly<Record<string, string | undefined>>): string {
  return dirname(defaultLedgerPath(home, environment));
}

/**
 * Returns the exit code. THE FLAGS ARE READ BEFORE ANYTHING ELSE (a11ign/agent-org#513): `--help` once ran the poller, which Telegram answers with a 409 to the listener that is already running.
 * @param dependencies what the listener is given: each field is optional, and a field left out takes its default
 */
export async function main(dependencies: MainDependencies = {}): Promise<number> {
  const resolved = { ...DEFAULT_DEPS(), ...dependencies };
  return exitForFlags(dependencies.argv ?? [], resolved) ?? await listenOrReport(dependencies, resolved);
}

/** The exit code when the flags in `argv` already decide it (`--help`, or one this command does not have), written through `streams`; undefined to carry on. */
function exitForFlags(argv: string[], streams: Streams): number | undefined {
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

/** Says `line`, a refusal, on `err`, and returns its exit code. Under launchd `bin.ts` turns it into 0, so it is not restarted (`install/refused-exit.ts`). */
function exitRefusing(line: string, { err }: Streams): number {
  return exitSaying(EXIT.refused, err, line);
}

/** Writes `line` with `say` and returns `code`. */
function exitSaying(code: number, say: LineSink, line: string): number {
  say(line);
  return code;
}

/**
 * Listens, and turns a failure into its line on the journal and its exit code. `deps` are `main`'s as given, `resolved` the same with the defaults in.
 * @param dependencies what `main` was given
 * @param resolved the same with the defaults in
 */
async function listenOrReport(dependencies: Parameters<typeof main>[0], resolved: ListenerDependencies): Promise<number> {
  try {
    return await listenWhenConfigured(dependencies, resolved);
  } catch (error) {
    return reportFailure(error, resolved);
  }
}

/**
 * Listens when `resolved` says messaging is on and its writes have an account; `deps` are what `listen` is handed.
 * OFF IS SILENT AND CONSTRUCTS NOTHING: no secret is read, no lock taken, no directory made.
 * @param dependencies what `listen` is handed
 * @param resolved what messaging says, with the defaults in
 */
async function listenWhenConfigured(dependencies: Parameters<typeof main>[0], resolved: ListenerDependencies): Promise<number> {
  const { env, github } = resolved;
  const config = configOrExit(resolved);
  if (typeof config === "number") return config;
  if (github === undefined && !isAccountDeclared(env) && resolved.root !== TICKET_ONLY_CHECKOUT) {
    return exitRefusing(`messaging:listen: ${NO_ACCOUNT}`, resolved);
  }
  await listen(dependencies, config);
  return EXIT.ok;
}

/**
 * The messaging to listen for, or the exit code of a listener that has nothing to run. A host with a project reads its project's `messaging` key, and an absent key is OFF. A host with no project
 * (ticket-only, HEY-102, or bare, HEY-374; its checkout is the blank {@link TICKET_ONLY_CHECKOUT}) reads `tickets.messaging` of its host file, and an ABSENT key is OFF and exit 0, with a line that says
 * where messaging is set: a service that refused was started again by launchd for ever. `resolved` says where the host file is and where its words go.
 */
function configOrExit(resolved: ListenerDependencies): MessagingOn | number {
  const { root, home, out, env } = resolved;
  const hostPath = hostFilePath(env, home);
  if (root !== TICKET_ONLY_CHECKOUT) {
    const config = hostMessagingConfig({ root, hostPath, home });
    return config.enabled ? config : exitSaying(EXIT.ok, out, "messaging: OFF (no `messaging` key in .agent-org/project.json); nothing to listen for");
  }
  if (!doesTicketHostSetMessaging(hostPath)) return exitSaying(EXIT.ok, out, `messaging: OFF (no messaging is set in ${hostPath}); nothing to listen for. ${TICKET_HOST_SETS_MESSAGING}`);
  const config = hostMessagingConfig({ root, hostPath, home });
  return config.enabled ? config : exitSaying(EXIT.ok, out, `messaging: OFF (\`tickets.messaging.enabled\` is false in ${hostPath}); nothing to listen for`);
}

/** The line for `error` on `streams` and its exit code; what is not an `Error` is thrown on. */
function reportFailure(error: unknown, streams: Streams): number {
  if (!(Error.isError(error))) throw error;
  const line = `messaging:listen: ${error instanceof MessagingConfigRefusal ? "MALFORMED -- " : ""}${error.message}`;
  if (exitCodeFor(error) === EXIT.refused) return exitRefusing(line, streams);
  return exitSaying(EXIT.failed, streams.err, line);
}

/**
 * The exit code: a refusal that restarting cannot mend is `refused`, anything else `failed`.
 * A provider says a failure restarting cannot mend with `refusal: true` (messaging contract 1.1): two pollers on one bot is one.
 * @param error the failure
 */
function exitCodeFor(error: unknown): number {
  const isRefusal = error instanceof MessagingConfigRefusal || error instanceof SecretFileRefusal || error instanceof ListenerLockHeld
    || (error as RefusalMarked | null)?.refusal === true;
  return isRefusal ? EXIT.refused : EXIT.failed;
}
