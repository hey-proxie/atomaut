/**
 * Types of the competition's stage: what it is asked, what it reads and runs with, and the folders it works in.
 */
import type { Box, Builder, Built as Ran, Launch, Launcher, ReadyCase, RunHost, Toolchain } from "../../ticket-eval/run/run.types.ts";
import type { CompetitiveSettings } from "../settings/index.types.ts";
import type { ReviewerOf } from "./review/review.types.ts";

/** What one stage is started with, as its request file holds it. */
export type StageRequest = Readonly<{
  version: 1;
  ticket: Readonly<{ key: string; title: string; description: string; branch: string }>;
  /** The step of a stepped plan the builds are of, or null. */
  step: number | null;
  /** The repository's name, without its owner. */
  repository: string;
  /** The checkout the default branch is fetched into and read from. */
  clone: string;
  /** The default branch. */
  base: string;
  /** Where the record, the patches and the builders' logs are kept. */
  folder: string;
  attachments: readonly string[];
  /** The ticket's model and effort. */
  model: string;
  effort: string;
}>;

/** What the stage reads and runs with, on a real host or a test's. */
export type StageHost = Readonly<{
  host: RunHost;
  /** `tickets.competitive` as the host file has it now, nothing when it is absent or cannot be read. */
  settings: SettingsOf;
  /** The builder that runs `model`, starting its program with `launch`. */
  builderOf: (model: string, launch: Launcher) => Builder;
  /** The reviewer that runs `model`, starting its programs with `launch`. */
  reviewerOf: ReviewerOf;
  /** What a builder or a check is started as, such as under the host's budget. */
  wrap: (launch: Launch) => Launch;
  /** Aborted when the ticket is removed. */
  cancelled: AbortSignal;
  /** How often the switch is read while a program runs. */
  pollMs: number;
  /** Says why no competition runs, or what a builder's model was replaced for. */
  log: (line: string) => void;
}>;

/** What `budget run` is found with. */
export type BudgetHost = Readonly<{ toolRoot: string; env: Readonly<Record<string, string | undefined>> }>;

/** What starts a program that ends with the stage: a builder or a check as the host wraps it, under its budget; the brief and the install as they are. */
export type Launchers = Readonly<{ launch: Launcher; unbudgeted: Launcher }>;

/** One stage under way: its request, its host, the folder its work is done in, and what starts its programs. */
export type StageRun = Readonly<{ request: StageRequest; stage: StageHost; work: string; toolchain: Toolchain; deadline: () => number }> & Launchers;

/** The starting tree, ready for the builders and the checks: its one commit and how the repository checks itself. */
export type Start = Readonly<{ ready: Pick<ReadyCase, "tree" | "branch">; check: string }>;

/** What one builder is asked to do, beside its request. */
export type Attempt = Readonly<{ candidate: "a" | "b"; model: string; maxUsd: number }>;

/** What one build came to before its change is read, with the folder it was made in. */
export type Tried = Readonly<{ place: Box; ran: Ran }>;

/** A build whose named model was refused, and the dollars that took. */
export type Refused = Readonly<{ attempt: Attempt; spent: number }>;

/** Whether the strategy is still on, as it is read each time. */
export type SettingsOf = () => CompetitiveSettings | undefined;

/** One check: the tree it runs on, and the patch applied to it first, or null for the tree as it is. */
export type CheckAsk = Readonly<{ name: string; start: Start; patch: string | null }>;

/** A check's tree, and the command run on it. */
export type UnmarkedAsk = CheckAsk & Readonly<{ isUnmarked?: boolean }>;

export type CommandAsk = UnmarkedAsk & Readonly<{ command: string }>;

/** Where the setting is read from, and where a refusal is said. */
export type SettingsRead = Readonly<{ path: string; text: (path: string) => string; log: (line: string) => void }>;

/** The switch as it is watched while programs run: `signal` is aborted once it is off. */
export type Watch = Readonly<{ signal: AbortSignal; read: () => void; stop: () => void }>;

/** What a stage under way is made from. */
export type Taken = Readonly<{ request: StageRequest; stage: StageHost; work: string; settings: CompetitiveSettings }>;

/** What one stage holds while it runs: the run, whether the strategy is still on, and what gives it all back. */
export type Claim = Readonly<{ run: StageRun; isOn: () => boolean; release: () => void }>;

/** Makes the starting tree, once. */
export type Starter = () => Promise<Start>;

/** The starting commit, as it is kept. */
export type Base = Readonly<{ sha: string; branch: string }>;
