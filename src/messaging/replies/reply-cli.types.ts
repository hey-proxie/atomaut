import type { MessagingOn } from "../config.ts";
import type { isSpokenProvider } from "../providers/plugin.ts";
import type { MessagingProvider } from "../providers/provider-contract.types.ts";
import type { Prepared, PrepareOptions, SendOutcome } from "./reply.types.ts";
import type { run } from "./reply-cli-fixture.ts";

/** The dependencies a provider is built with: the fetch function it uses, when a test replaces it. */
export type ProviderDependencies = { fetch?: typeof fetch; };

/** Builds a messaging provider from its configuration and dependencies. */
export type ProviderFactory = (config: MessagingOn, dependencies: ProviderDependencies) => MessagingProvider | Promise<MessagingProvider>;

/** The home directory and environment a host path is resolved from. */
export type HostPathInput = { home: string; env: Record<string, string | undefined>; };

/** Asserts that an argument list is one the command may run, and throws when it is not. */
export type ArgvAssertion = (argv: readonly string[]) => void;

/** Runs one command with its arguments and resolves with what it printed. */
export type CommandRunner = (argv: string[]) => Promise<string>;

/** Writes one line to an output or error stream. */
export type LineWriter = (line: string) => void;

/** The text to send and the ref of the chairman's message it answers, as the command line gives them. */
export type CommandMessage = { text: string; replyTo: string | undefined; };

/** The configuration a send starts under, when the command may start. */
export type StartConfigured = { config: MessagingOn; };

/** The reason the command refuses to start. */
export type StartRefused = { refusal: string; };

/** A configuration to send under, with the readers that check the text. */
export type CheckedCommand = { config: MessagingOn; readers: PrepareOptions["readers"]; };

/** The limits a reply to a provider is held to, from the provider's capabilities. */
export type ReplyLimits = { spoken?: boolean; maxText?: number; };

/** The fleet state files a host names, under the project's runs folder. */
export type FleetStatePaths = { statePath: string; capturesPath: string; };

/** The project root, the wake ledger resolver and the error writer the host files are read with. */
export type HostFilesInput = { root: string; wakeLedger: () => Promise<string>; err: LineWriter; };

/** The files `{{fleet.*}}` and `{{gate.*}}` read: the fleet state, and the tick's completion record when the host names one. */
export type HostFiles = { fleet: FleetStatePaths; gateRecordPath?: string; };

/** The two streams a command writes to, as lines. */
export type OutputStreams = { out: LineWriter; err: LineWriter; };

/** A reply that was refused, with its problems and any text that could be sent instead. */
export type RefusedOutcome = Extract<SendOutcome, { outcome: "refused"; }>;

/** A text that was checked and would be sent, as a dry run reads it. */
export type CheckedOutcome = Extract<Prepared, { outcome: "checked"; }>;

/** The arguments of the command line once parsed. */
export type CommandLine = { text: string | undefined; replyTo: string | undefined; dryRun: boolean; };

/** What one run of the command returned: its exit code, its output, the fake provider, the ledger and its path. */
export type CliRun = Awaited<ReturnType<typeof run>>;

/** Which of the host files a test writes into the project: the fleet-watch files, and the tick completion record. */
export type HostFileOptions = { files?: boolean; gate?: boolean; };

/** What the command runs on: the host it is in, the clock, the providers and readers, and the two streams. */
export type CommandDependencies = {
  root: string; env: Record<string, string | undefined>; home: string; now: () => number; fetch: typeof fetch;
  providers: Record<string, ProviderFactory>; isSpoken: typeof isSpokenProvider; readStdin: () => Promise<string>;
  wakeLedgerPath: (input: HostPathInput) => Promise<string>; gh: (argv: readonly string[]) => Promise<string>; systemctl: CommandRunner;
  out: LineWriter; err: LineWriter;
};
