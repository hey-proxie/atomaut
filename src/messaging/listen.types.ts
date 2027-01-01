import type { Interrupted } from "../sessions/interrupt-session.types.ts";
import type { Answered, GithubWriter } from "./answers.types.ts";
import type { LineSink } from "./chats.types.ts";
import type { MessagingOn } from "./config.types.ts";
import type { createConverse } from "./converse.ts";
import type { AgentRoster, QueuePort } from "./converse.types.ts";
import type { Accepted } from "./inbound.types.ts";
import type { createLedger } from "./ledger/ledger.ts";
import type { readChairman } from "./ledger/state.ts";
import type { NoticeLedger, NoticeSend } from "./listen/notice-retries.types.ts";
import type { Readers } from "./placeholders.types.ts";

/** What one run of `main` gave back: its exit code, the lines it printed and wrote as errors, and how many requests reached the fake. */
export type FlagRun = { code: number; out: string[]; err: string[]; reached: number };

/** One wait a queue was asked to start: what ends it, and whether that had ended already. */
export type DrainWait = { until: AbortSignal | undefined; endedAtStart: boolean | undefined };

/** How a test's polling ends: quietly, or by throwing. */
export type AsyncEnding = () => Promise<void>;

/** What a test's run of the listener may be given: the installation it runs in, and the ports it is to use. */
export type ListenOverOptions = { place?: { home: string; root: string }; github?: GithubWriter; interruptSeat?: () => Interrupted };

/** An answers port that answers every update with the same outcome. */
export type AnswerStub = { answer: () => Promise<Answered> };

/** A handler of one accepted update, which may be asynchronous or not. */
export type AcceptedHandler = (accepted: Accepted) => Promise<void> | void;

/** A handler of one accepted update that always settles. */
export type AcceptedConsumer = (accepted: Accepted) => Promise<void>;

/** A test's own queue for converse: the port, its file, and the roster that says who is idle. */
export type ConversePorts = { queue: QueuePort; queuePath: string; agents: () => AgentRoster };

/** The chairman the listener answers for: the one paired, or the room's ids for a provider with an identity. */
export type Chairman = ReturnType<typeof readChairman>;

/** A function that stops the notice retries, or the drain's waits. */
export type StopFunction = () => Promise<void>;

/** Receives the stop of the notice retries as soon as they start, so the listener can end them. */
export type KeepStop = (stop: StopFunction) => void;

/** What the polling starts from: the messaging config, the paired chairman (null with no chairman file) and the state directory. */
export type PollingStart = { config: MessagingOn; paired: Chairman | null; state: string; keepStop: KeepStop };

/** The config and paired chairman the listener is wired for. */
export type ListenerWiringSite = { config: MessagingOn; paired: Chairman | null };

/** A message the listener sends to the chairman: its text, an optional reply target and its buttons. */
export type OutgoingMessage = { text: string; replyTo?: string; actions?: { label: string; data: string }[] };

/** The ledger and conversation the answers path is built over, with the chairman it answers for. */
export type AnswerWiring = {
  ledger: ReturnType<typeof createLedger>;
  chairman: Chairman;
  conversation: ReturnType<typeof createConverse>;
};

/** The checkout to read walk-through readers from, with the clock and the line sink for what fails. */
export type ProjectSite = { root: string; now: () => number; err: LineSink };

/** The ports the forwarder answers, sends, converses and clears keyboards through. */
export type ForwarderPorts = {
  answers: { answer: (accepted: Accepted) => Promise<Answered> };
  send: (message: { text: string; actions?: { label: string; data: string }[] }) => Promise<SendAnswer>;
  converse: (accepted: Accepted) => Promise<void> | void;
  log: LineSink;
  clearKeyboard?: ClearKeyboard;
};

/** Takes the keyboard off the message `messageRef` names. */
export type ClearKeyboard = (messageRef: string) => Promise<void>;

/** The update that could not be answered: its id and the error it failed with. */
export type NotWrittenFailure = { updateId: unknown; error: unknown };

/** When the listener stops trying the queue again, and where it says that a try failed. */
export type QueuedRetry = { until: AbortSignal; log: LineSink };

/** The conversation the listener asks to deliver what is queued. */
export type QueuedDelivery = { deliverQueued: () => Promise<void> };

/** The ports that tell the chairman an update could not be written: a send and a line sink. */
export type NotWrittenPorts = { send: (message: { text: string }) => Promise<unknown>; log: LineSink };

/** The ports of a message that converse could not take: the ledger, the notice send and the queue. */
export type TellPorts = {
  ledger: NoticeLedger;
  send: NoticeSend;
  converse: (accepted: Accepted) => Promise<unknown> | unknown;
};

/** What `main` is handed: each field is optional, and a field left out takes its default. */
export type MainDependencies = {
  root?: string;
  home?: string;
  now?: () => number;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  out?: LineSink;
  err?: LineSink;
  onForward?: AcceptedHandler;
  converse?: AcceptedHandler;
  github?: GithubWriter;
  readers?: Readers;
  env?: Record<string, string | undefined>;
  argv?: string[];
  entry?: string;
  loaded?: string;
};

/** The two sinks `main` writes to: its output lines and its error lines. */
export type Streams = { out: LineSink; err: LineSink };

/** An error that carries `refusal: true`, a failure restarting cannot mend. */
export type RefusalMarked = { refusal?: unknown };

/** A read that gives its value when it settles. */
export type Read = () => Promise<unknown>;

/** What a send through the forwarder's provider answers with, cut to the ref the reply is remembered under. */
export type SendAnswer = { messageRef?: string };

/** The host a listener runs on, as far as its GitHub writer asks: the checkout, and the environment that may declare an account. */
export type ListenerHost = { root: string; env: Record<string, string | undefined> };
