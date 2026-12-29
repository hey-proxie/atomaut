import type { PullListener } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { Listening } from "./event-source.types.ts";
import type { ChangeHint } from "./hint.types.ts";

/** What a listen source needs: the listener of one pull request, the open pull requests, which repositories are wanted, the clock and the log. */
export type ListenSourceDependencies = Readonly<{
  /** The code host's listener on one pull request. */
  listen: (url: string, listener: PullListener) => () => void;
  /** The open pull requests of runs, newest first. */
  pulls: () => readonly string[];
  /** Whether the pull requests of `repository` (`owner/name`) are to be listened to. */
  wants: (repository: string) => boolean;
  now: () => number;
  log: (line: string) => void;
}>;

/** Where a look sends the hints it finds. */
export type Report = (hints: readonly ChangeHint[]) => void;

/** What the source remembers, by address: what stops each listener, when each attached one first did, and the failures in a row. And until when, and why, it has given up a lower-cased repository or one address, and which repositories it has said are refused for good. */
export type GivenUp = Readonly<{ until: number; reason: string }>;

/** What a listen source remembers between looks, by address or repository. */
export type Memory = Readonly<{ listeners: Map<string, () => void>; attached: Map<string, number>; failures: Map<string, number>; givenUp: Map<string, GivenUp>; refused: Set<string> }>;

/** The `gh-listen` source: it looks, reports how listening stands, and stops. */
export type ListenSource = Readonly<{
  /** Stops the listeners no longer wanted and starts the missing ones, whose hints go to `report`. */
  look(report: Report): void;
  /** How listening stands for each repository, lower-cased. */
  listening(): ReadonlyMap<string, Listening>;
  stop(): void;
}>;

/** One look: the dependencies, what is remembered, and who takes the hints. */
export type Looking = Readonly<{ deps: ListenSourceDependencies; memory: Memory; report: Report }>;

/** Whether the pull requests of a repository are listened to. */
export type WantsRepository = (repository: string) => boolean;

/** Whether a pull request's address is one to stop listening to. */
export type UrlMatch = (url: string) => boolean;
