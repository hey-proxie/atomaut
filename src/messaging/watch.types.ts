import type { MessagingOn } from "./config.ts";
import type { createLedger } from "./ledger/ledger.ts";
import type { LedgerLine } from "./ledger/ledger.types.ts";
import type { Readers } from "./placeholders.types.ts";
import type { ProviderFactory } from "./providers/plugin.types.ts";
import type { MessagingProvider } from "./providers/provider-contract.types.ts";
import type { IncidentReaders } from "./sources/incidents.types.ts";
import type { Github } from "./sources/readers/repository.types.ts";
import type { SummaryReader } from "./sources/summary.types.ts";

/** The reads the watch asks GitHub through: a GET of a REST path, and the reads the summary counts. */
export type WatchReader = Github & SummaryReader;

/** A line writer: says one line on an output. */
export type LineWriter = (line: string) => void;

/** A `key` marks a note about one thing, logged once per distinct reason and not once per tick. */
export type Note = { reason: string; key?: string };

/** The summary a watch is declared with: when it is sent and in which timezone. */
export type SummaryDeclaration = { at: string; timezone: string; };

/** What a source is asked with on one pass: the reader, the repository, the clock, the summary, the readers and the ledger's history. */
export type SourceContext = {
  github: WatchReader; repo: string; now: number; summary: SummaryDeclaration | null; readers: IncidentReaders;
  history: LedgerLine[]; releaseRepos: readonly string[]; milestonesPath: string | null;
  watchReaders: Readers | undefined;
};

/** `unanswered` holds what should have answered and did not, which fails the run; the note that says why is in `notes`. */
export type Observed = { events: Record<string, unknown>[]; notes: Note[]; unanswered?: string[] };

/** The events and notes a source reads, without the record of what it could not answer. */
export type Reading = { events: Record<string, unknown>[]; notes: Note[]; };

/** A source the pass asks, by its name, for what it observes. */
export type Source = { name: string; observe: (context: SourceContext) => Promise<Observed> };

/** An issue or a pull request, by its repository and number. */
export type IssueRef = { repo: string; number: number };

/** A repository, by its name. */
export type RepositoryRef = { repo: string };

/** The injected dependencies of `main`, each optional. */
export type MainDependencies = {
    root?: string; env?: Record<string, string | undefined>; home?: string; now?: () => number; github?: WatchReader; readers?: IncidentReaders; watchReaders?: Readers;
    providers?: ProviderTable; fetch?: typeof fetch;
    out?: LineWriter; err?: LineWriter; refusesAskingAnnouncements?: boolean;
};

/** The checkout, home, environment and two line writers a watch is started from. */
export type WatchSite = { root: string; home: string; env: Record<string, string | undefined>; out: LineWriter; err: LineWriter; };

/** The providers by name: each makes a provider from its configuration and the context it is given. */
export type ProviderTable = Record<string, (config: MessagingOn, context: Parameters<ProviderFactory>[1]) => MessagingProvider | Promise<MessagingProvider>>;

/** A class of refusal a watch recognises, by its constructor. */
export type ErrorClass = new (...constructorArguments: never[]) => Error;

/** The exit a watch ends with, when it does not go on. */
export type ExitSignal = { exit: number; };

/** A configuration a watch goes on with. */
export type ConfiguredWatch = { config: MessagingOn; };

/** A provider a watch was started with. */
export type StartedProvider = { provider: MessagingProvider; };

/** What a watch needs to start a provider: its configuration, environment, reader, providers, fetch and error writer. */
export type ProviderToStartInput = { config: MessagingOn; env: Record<string, string | undefined>; github: unknown; providers: ProviderTable; fetch: typeof fetch; err: LineWriter; };

/** What the reader and the refusal flag are built from. */
export type ReaderAndRefusesInput = { github: WatchReader | undefined; refusesAskingAnnouncements: boolean | undefined; err: LineWriter; };

/** The reader a watch reads through, and whether it refuses announcements that ask. */
export type ReaderAndRefuses = { reader: WatchReader; refuses: boolean; };

/** What one pass of the watch is asked with. */
export type WatchArgumentsInput = { refuses: boolean; reader: WatchReader; provider: MessagingProvider; root: string; config: MessagingOn; github: WatchReader | undefined; readers: IncidentReaders | undefined; watchReaders: Readers | undefined; now: () => number; home: string; env: Record<string, string | undefined>; err: LineWriter; };

/** What a provider is built from: its configuration, the providers, the fetch and the error writer. */
export type BuildProviderInput = { config: MessagingOn; providers: ProviderTable; fetch: typeof fetch; err: LineWriter; };

/** Why a watch will not start: its exit code and the message that says so. */
export type StartRefusal = { code: number; message: string; };

/** What a watch is checked against before it starts: its configuration, environment, reader and providers. */
export type RefusalInput = { config: MessagingOn; env: Record<string, string | undefined>; github: unknown; providers: Record<string, unknown>; };

/** The decisions, failures and unanswered reads of a pass, from which its exit code is worked out. */
export type ExitCodeInput = { decisions: Pick<Decision, "action">[]; failures: string[]; unanswered: string[]; };

/** What the messenger decided for one key: its key and the action taken. */
export type Decision = { key: string; action: string; };

/** What one pass of the watch is run with. */
export type WatchNeeds = {
        github: WatchReader; provider: MessagingProvider; ledger: ReturnType<typeof createLedger>; now: () => number; repo: string; readers?: IncidentReaders;
        summary: SummaryDeclaration | null; releaseRepos?: readonly string[]; milestonesPath: string | null;
        watchReaders?: Readers; log?: LineWriter; sources?: readonly Source[];
        coreConfig?: object; refusesAskingAnnouncements?: boolean; failureLogPath: string | null;
};

/** What one pass gave: its decisions, its failures and what should have answered and did not. */
export type WatchResult = { decisions: Decision[]; failures: string[]; unanswered: string[]; };

/** What the messenger's tick is run with. */
export type TickNeeds = {
  provider: MessagingProvider; ledger: ReturnType<typeof createLedger>; now: () => number; coreConfig?: object; refusesAskingAnnouncements: boolean;
  failureLogPath: string | null; log: LineWriter; events: Record<string, unknown>[];
};

/** What the sources are chosen from: the summary, the readers, the release repositories, the milestones file and the watch readers. */
export type SourcesInput = {
        summary: SummaryDeclaration | null; readers: IncidentReaders | undefined; releaseRepos: readonly string[]; milestonesPath: string | null;
        watchReaders: Readers | undefined;
};

/** What the notes of a pass are recorded with. */
export type RecordNotesInput = { notes: Note[]; ledger: ReturnType<typeof createLedger>; history: LedgerLine[]; log: LineWriter; };

/** What the sources of a pass gathered: their events, notes, failures and unanswered reads. */
export type Gathered = { events: Record<string, unknown>[]; notes: Note[]; failures: string[]; unanswered: string[]; };
