import type { DiffReading } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Keywords } from "../../plugins/contracts/tracker-records.types.ts";
import type { AfterMergeRun } from "../after-merge/body-part.types.ts";
import type { StepPaths } from "../plan-claims/step-region.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { GitSync } from "./index.types.ts";
import type { LocalReviewRecord, TextReader } from "./local-review-record.types.ts";
import type { BranchPullsReader, PullHeadReader, StackedBase } from "./stacked-base-check.types.ts";

/** A ticket-mode run's facts, read once before anything is checked: the ticket, the tree `pr:open` runs in, and the machine's drafts setting. */
export type TicketContext = Readonly<{
  /** The ticket's key, which is also the run's owner (`ATOMAUT_TICKET`). */
  key: string;
  /** The branch the ticket's worktrees are made on (`ATOMAUT_TICKET_BRANCH`). */
  branch: string;
  /** Where the ticket's worktrees are made: `<worktreeRoot>/<key>`. */
  folder: string;
  /** The clone name of the repository this tree is, as its folder under `folder` names it, or null when the tree is not one of them. */
  treeKey: string | null;
  /**
   * Where its Region is read: each plan's `## Paths` as a Region first (`pathsAsRegion`), then the ticket's description, then the text of each plan file
   * attached to it. The first Region in it is the one read, so a plan's paths win over a Region the description names (A11-125).
   */
  regionText: string;
  /** Which section the Region in `regionText` came from, as the pass line says: a plan's `## Paths`, or a `## Region`. */
  regionFrom: string;
  /** The paths each step of the plans lists, which a plan step's pull request is checked against instead (HEY-527). Absent is none. */
  stepPaths?: StepPaths;
  /** Whether the machine opens pull requests ready (`tickets.drafts: false`), which the pool marks beside the run's outcome file. */
  readyRun: boolean;
  /** The pre-PR review skill the machine names (`tickets.prReview`), which the body must say ran, or null for none. */
  prReview: string | null;
  /** Whether the tree is a repository that releases with changesets: it has `.changeset/config.json`. */
  hasChangesets: boolean;
  /** The two words the tracker reads a pull request's body by, which name the ticket and say whether it completes it (A11-92). */
  keywords: Keywords;
  /**
   * The review of the local diff a create needs (A11-440), present when the pool marked the run with `tickets.localReview` on: the last review recorded for this tree, or null for none.
   * Absent is off, and nothing is checked.
   */
  localReview?: Readonly<{ record: LocalReviewRecord | null }>;
  /** The branch this tree was built on (`stack-base.json`), whose open pull request stops a create (HEY-567). Absent is none. */
  stackBase?: StackedBase;
  /** The run's own directory on the board (`<stateDir>/tickets/<key>`), where `pr:open --hold` records a hold (HEY-561). */
  runDirectory: string;
  /** This invocation holds the pull request (`--hold`, HEY-561), so it is opened as a draft whatever the machine's draft policy. */
  isHolding?: true;
  /** The ticket's After-merge lines and who runs each, which the body must name (HEY-343). Absent is none. */
  afterMerge?: readonly AfterMergeRun[];
}>;

/** The environment a ticket-mode run is started with, as the pool sets it. */
export type TicketEnvironment = Readonly<Record<string, string | undefined>>;

/** Opens the tracker the host settings name, which may take a moment to build. */
export type TrackerOpener = (settings: TicketSettings) => TicketSource | Promise<TicketSource>;

/** Whether a file exists at the path. */
export type FileExists = (path: string) => boolean;

/** What `readTicketContext` reads, each a seam a test replaces. The defaults read the host file named by the run, and the Linear key it names. */
export type TicketReadDependencies = Readonly<{
  settings?: () => TicketSettings;
  source?: TrackerOpener;
  /** `git` in the tree `pr:open` runs in. */
  git: GitSync;
  exists?: FileExists;
  /** Reads the local review's record beside the outcome file. */
  read?: TextReader;
  /** Reads a branch's pull requests from the code host, uncached. */
  pulls?: BranchPullsReader;
  /** Reads a pull request's head from the code host, uncached. */
  head?: PullHeadReader;
}>;

/** What the ticket and its plan say of a run's Region, and the After-merge lines they name. */
export type TicketRegion = Pick<TicketContext, "regionText" | "regionFrom" | "stepPaths" | "afterMerge">;

/** One check's verdict: the refusal that stops the create, or the line a passing check prints. */
export type StepVerdict = { refusal: string | null; note: string | null };

/** One check, made when its turn comes, which gives its verdict. */
export type StepCheck = () => StepVerdict;

/** What the ticket's checks say about one create: the refusal that stops it (the first one), and the lines the passing checks print. */
export type TicketChecks = { refusal: string | null; notes: string[] };

/** What the ticket's checks are made on: the ticket run's body and context, the git reads and the diff the checks use. */
export type TicketChecksInputs = { body: string; ticket: TicketContext; git: GitSync; base: string; diff: DiffReading; rootFiles?: Set<string>; isSettled?: boolean };

/** A body report, named: only its name is read by the tests that list them. */
export type NamedReport = { name: string };
