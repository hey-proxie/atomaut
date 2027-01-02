/** What a reviewer plugin needs of core at run time: the loader of the gate, and what only a board has. */
import type { DeclaredRepository } from "../../project/declared-clone.types.ts";
import type { MemoryFolderPlace } from "../../ticket-mode/memory-folder/place.types.ts";
import type { CodexLimitHelpers } from "../../ticket-mode/review-limits/review-limits.ts";
import type { CodeHost } from "../contracts/code-host.types.ts";
import type { ReviewerGate } from "./reviewer-gate.types.ts";

/** What a clone's repository is found with beside its origin: the project's declared code repositories, and the owner a clone with no readable origin is listed under (HEY-706). */
export type CloneReads = Readonly<{ code: readonly DeclaredRepository[]; owner: string }>;

/** An agent herdr lists in a session: its label (the seat's) and its status. */
export type ListedReviewer = { label: string; status: string; paneless?: boolean };

/**
 * What a reviewer needs of a BOARD: its herdr session and runner, the activated code host, the instance's name and the head each seat's reviewer was started for, and beside them the functions the atomic
 * reviewer calls (seat names, the herdr listing, the claim protocol, the verdict reader), each as the function and its signature (structural, as {@link ReviewerGate} is). Only a board has them.
 */
export type ReviewerBoard = Readonly<{
  /** The herdr session the tickets' reviewers run in. */
  session: string;
  /** Runs `herdr` with the arguments, and answers what it printed (throws when it fails). */
  run: (commandArguments: string[]) => string;
  /** {@link ReviewerBoard.run} without holding the loop (A11-379): it resolves what `herdr` printed, and rejects where `run` throws. The reviewer port runs every `herdr` call through it. */
  runAsync: (commandArguments: string[]) => Promise<string>;
  /** The code host every read of a pull request goes through, asked when it is used (the code host is activated beside the reviewer). */
  codeHost: () => CodeHost;
  /** The host's checkouts by repository name (`host.json`'s `clones`). */
  clones: Readonly<Record<string, string>>;
  /** The URL of the `origin` of the clone at `path`, as the board's sweeps last read it, or undefined (HEY-706). It runs no program. */
  originOf: (path: string) => string | undefined;
  /** The clone of `repository` (`owner/name`) by the clones' origins, whatever key lists it, or undefined (HEY-706). */
  cloneOf: (repository: string, reads: CloneReads) => Readonly<{ key: string; path: string }> | undefined;
  /** The repository the clone listed as `key` is the checkout of, by its origin, or undefined when neither that nor the declaration says (HEY-706). */
  repositoryOf: (key: string, reads: CloneReads) => string | undefined;
  /** This instance's name (`tickets.instance`): the holder a head's claim names. */
  instance: string;
  /** The head each seat's reviewer was started for, by seat label, which the pool keeps across a restart. */
  heads: Map<string, string>;
  /** The base each session's private `TMPDIR` is made under (A11-303): a reviewer is started with `<tmpBase>/run-t-<its label>`. Absent: it is started with none, as a board that gives its sessions none does. */
  tmpBase?: string;
  /** The memory folders' place (HEY-487): an inside reviewer is started with a memory folder there. Absent: it is started with none. */
  memoryFolders?: MemoryFolderPlace | undefined;
  /** Puts a reviewer's pane in its scope before its agent starts (HEY-553). Absent: the pane is scoped by the minute's sweep. */
  scopePane?: (label: string, pane: string) => Promise<void>;
  /** When each OTHER instance was last seen under the claim's context on any head (epoch ms, by instance name), which the pool keeps across a restart (A11-172): a restart within the lease still knows a second instance is there. */
  seen: Map<string, number>;
  attribution: Readonly<{
    /** The seat that `label` names: the key of its repository (`""` for the primary's) and its pull request's number, or null for a label that is no reviewer's. */
    reviewerInstance(label: string): Readonly<{ key: string; number: number }> | null;
    reviewerSeat(seat: Readonly<{ repoKey: string; number: number }>): string;
    /** The reviewer key of each of `clones` (the host's clones by the clone's name), made from the name and distinct from every other clone's and from `declared`, the project's keys (A11-259). */
    cloneKeys(clones: Readonly<Record<string, string>>, declared: readonly string[]): ReadonlyMap<string, string>;
  }>;
  herdr: Readonly<{
    ORG_SESSION: string;
    firstLine(error: unknown): string;
    /** The name herdr addresses a seat's agent by, made from `label` (A11-241): the label itself when herdr accepts it, else a shortened one. */
    agentName(label: string): string;
    /** The agents herdr lists, through `run`, in the session `options` names, or null when it lists none it can read. */
    readAgents(run: (commandArguments: string[]) => string, options: Readonly<{ session: string }>): ListedReviewer[] | null;
    /** {@link readAgents} over an async `run` (A11-379) and the same `options`: the same listing, as a promise. */
    readAgentsAsync(run: (commandArguments: string[]) => Promise<string>, options: Readonly<{ session: string }>): Promise<ListedReviewer[] | null>;
    /** The dialog a pane's text shows (contract 1.6, A11-221): its paragraph's lines, which are the question as the pane draws it, and the lines above them, or null when `pane` shows none. */
    readDialogLines(pane: string | null): Readonly<{ dialog: Readonly<{ question: string; choices: readonly string[] }>; paragraph: readonly string[]; above: readonly string[] }> | null;
  }>;
  claims: Readonly<{
    REVIEW_LEASE_MS: number;
    claimHead(claim: Readonly<{ instance: string; now: number; read: () => Promise<readonly Readonly<{ id: number; description: string; created: number }>[]>; write: (description: string) => Promise<void>; wait?: (ms: number) => Promise<void>; rereview?: boolean; otherSeen?: () => number | null }>): Promise<ReviewerClaimAnswer>;
    /** The other instances among the claim entries of `seen`, each with when it was last seen (A11-172). */
    othersSeenIn(seen: Readonly<{ entries: readonly Readonly<{ id: number; description: string; created: number }>[]; instance: string }>): Map<string, number>;
    releasedDescriptionOf(release: Readonly<{ instance: string; now: number }>): string;
  }>;
  verdict: Readonly<{
    headMatches(stated: string | null, head: string): boolean;
    /** The verdict that `text` carries: its word (`convinced`, `not-convinced`, or another reading) and the head it names. */
    reviewVerdict(text: string): Readonly<{ verdict: string; head: string | null }>;
    /** Whether `login` is the account the gate's reviewer posts as here, however GitHub spells an App's (`<slug>[bot]` or `app/<slug>`): its reviews are the standing ones, and any other account's are not (HEY-146). */
    isReviewerAuthor(login: string): boolean;
  }>;
}>;

/**
 * What the claim on a head answers (`claimHead`): this instance won it, another holds it, a review is finished on it, the claim could not be made (at `step`), or GitHub refused the write of it
 * and this instance is the only one there is (`alone`, A11-172).
 */
export type ReviewerClaimAnswer = Readonly<{ outcome: "won"; tookOver: string | null }> | Readonly<{ outcome: "held"; instance: string; since: number }>
  | Readonly<{ outcome: "finished"; description: string }> | Readonly<{ outcome: "unclaimed"; reason: string; step: "read" | "write" | "readback" }>
  | Readonly<{ outcome: "alone"; reason: string }>;

/**
 * What a reviewer plugin needs of core at run time, since it imports core's types only (A11-161): THE GATE STAYS CORE'S, shared with the org's own reviewer, so the plugin is handed its
 * loader. `loadGate` reads the gate's modules and KEEPS a refusal (a host with no `primary` cannot load them) rather than throwing it; `gateRefusal` says it, once `loadGate` has run; `gate` is the modules, and
 * throws the refusal. `board` is the board's collaborators and the functions it calls, and THROWS in a process that is not a board (doctor, onboard, the Settings page's checks), which asks nothing of it.
 */
export type ReviewerHelpers = Readonly<{
  loadGate(): Promise<void>;
  gateRefusal(): string | null;
  gate(): ReviewerGate;
  board(): ReviewerBoard;
  /** Codex's limits (HEY-397): the reading a start is chosen by, when a window is spent, and the line `doctor` says. */
  codex: CodexLimitHelpers;
}>;
