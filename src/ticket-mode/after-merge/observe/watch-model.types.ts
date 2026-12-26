// @ts-check
/** The types of the board's check watches and the specs a plan gives them, with the facts the readers hand in. */
import type { Wait } from "../../wait-on/index.types.ts";
import type { CiLedger } from "../../ci-spend/ledger.types.ts";
import type { Entry as DependencyEntry } from "../../dependency-updates/filed.types.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { RunEventKind } from "../../queue/run-log.types.ts";
import type { StackSettle } from "../../../plugins/contracts/code-host.types.ts";
import type { CheckRecord } from "../checks.ts";
import type { LoopReadings } from "../loop-hour.types.ts";

/** What a spec of the second family adds: whether it passes on nothing happening in its window (`absent`) or on something happening (`present`), and how long the window is. */
export type Windowed = Readonly<{ pass: PassMode; windowMs: number }>;
/** Whether a window passes when nothing of the kind happens in it (`absent`, failing on the first that does), or when something does (`present`). */
export type PassMode = "absent" | "present";

/**
 * What the board watches for to pass a check by itself: the dependency sweep filing a ticket (for one `<repo>:<package>`, or any), a review landing on a pull request's head, a run's pull request in a repository
 * merging with no person's action on the run, or the board waking a worker on its declared wait (of one kind, or any).
 * An After-merge line is free text, and a run waiting on a fleet job cannot be matched to an event reliably, so the plan names the event in a short spec.
 * Each reader closes its check on that event and nothing else.
 */
export type ObserveSpec =
  | Readonly<{ kind: "sweep-ticket"; scope?: string }>
  | Readonly<{ kind: "review"; url: string }>
  | Readonly<{ kind: "queue-merge"; repository: string }>
  | Readonly<{ kind: "wake"; wait?: Wait["kind"] }>
  | WindowedSpec;

/**
 * The specs of the second family (A11-302), each over one source: an event of the run log, optionally with a text in it; a removal of a pull request of a repository from the merge queue, optionally with a failed job named; a failed workflow
 * run of a repository's branch; a check of a host's doctor, failing (`absent`) or ok (`present`); the next `count` releases of a repository each carrying an asset (`pass` is `present`: the first release without it is the breach); a pull request
 * of a repository that is in a stack and that a bot queued or merged (HEY-23, `pass` is `present`); a fall in the weighted CI minutes from the first whole week of the window to the second (HEY-26, `pass` is `present`);
 * an hour with a run live throughout that decides the event loop and page reads, passed or failed (HEY-42, `pass` is `present`).
 */
export type WindowedSpec =
  | (Windowed & Readonly<{ kind: "run-log"; event: RunEventKind; match?: string }>)
  | (Windowed & Readonly<{ kind: "merge-queue"; repository: string; match?: string }>)
  | (Windowed & Readonly<{ kind: "ci-history"; repository: string; workflow: string; branch?: string }>)
  | (Windowed & Readonly<{ kind: "doctor"; host: string; check: string }>)
  | (Windowed & Readonly<{ kind: "release-assets"; repository: string; asset: string; count: number }>)
  | (Windowed & Readonly<{ kind: "stack-merge"; repository: string }>)
  | (Windowed & Readonly<{ kind: "ci-total" }>)
  | (Windowed & Readonly<{ kind: "loop-hour" }>);

/** What the board keeps of a check it watches: when it began to watch, and what it has read since. */
export type Watch = Readonly<{
  spec: ObserveSpec;
  /** When the board began to watch: the check's listing, or the migration that gave it this spec. */
  from: number;
  /** For `sweep-ticket`, the dependency sweep's filed keys then. */
  filed?: readonly string[];
  /** For a windowed spec: when the check's change first read as installed, which is when its window began. */
  began?: number;
  /** For a windowed spec: the ids of the sightings with no time that were there when the window began, which are no breach. */
  seen?: readonly string[];
  /** For a windowed spec: how many times the source was read since the window began. */
  reads?: number;
  /** For `loop-hour`: why the last hour looked at decided nothing (HEY-42). */
  undecided?: string;
}>;

/** The two weeks a `ci-total` window compares: the start of the first and of the second, and when both are judged. */
export type ComparedWeeks = Readonly<{ first: number; second: number; judgedAt: number }>;

/** What the readers read: the dependency sweep's requests by key (null when its file could not be read), the queue's runs and run log, and the review standing on a pull request's current head. */
export type ObserveFacts = Readonly<{
  dependencyTickets: Readonly<Record<string, DependencyEntry>> | null;
  queue: Pick<Queue, "entries" | "runLog">;
  /** The newest approving or change-requesting review on the pull request's current head; null when there is none, or it cannot be read. */
  reviewOn: (url: string) => "APPROVED" | "CHANGES_REQUESTED" | null;
  /** The failed workflow runs of a repository's branch (the default when none is named), each as a sighting, or null when the code host could not be asked (A11-302). Absent: the host cannot be asked. */
  ciFailures?: (repository: string, workflow: string, branch: string | undefined) => readonly Sighting[] | null;
  /** The lines of a host's doctor, or null when that host's doctor cannot be read from here (A11-302). Absent: no host's can. */
  doctor?: (host: string) => readonly DoctorLine[] | null;
  /** When the read of those lines began (HEY-28): the board keeps a read for some minutes. Absent: they are read now. */
  doctorReadAt?: number;
  /** The releases of a repository with the assets each carries, or null when they cannot be read from here (A11-302). Absent: none can. */
  releases?: (repository: string) => readonly Release[] | null;
  /** The stacked pull requests of a repository settled since its watches began, each with who settled it, or null when the code host could not be asked (HEY-23). Absent: the host cannot be asked. */
  stackSettles?: (repository: string) => readonly StackSettle[] | null;
  /** The CI ledger (HEY-26): the day it began and its days, or null when it cannot be read. Absent: it cannot be. */
  ciLedger?: () => Pick<CiLedger, "since" | "days"> | null;
  /** The instance's minutes and the pages' draw reports (HEY-42), or null when they cannot be read. Absent: they cannot be. */
  loopReadings?: () => LoopReadings | null;
  /** Whether the check's change is in a release installed on this host (A11-302): a window begins when it first is. Absent: every change reads as installed. */
  installed?: (check: CheckRecord) => boolean;
}>;

/** One thing a source showed that a windowed spec looks for: a stable `id`, its `text` as the evidence quotes it, and when it happened when the source says (`at`). A sighting with no time is judged against what was there when the window began. */
export type Sighting = Readonly<{ id: string; text: string; at?: number }>;

/** One line of a host's doctor: the name of the check, whether it is ok, and what it says; and, when the doctor gives them, whether a failing check is only a warning, and the command that fixes it (A11-504). `at` is when what failed it happened, for a row that looks back over time; a line without it says how the host stands now (HEY-28). */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- `doctorLineOf` writes a null `fix` for a check that has none, and `isLine` accepts a line from the child that leaves it out, as host-doctor.test.ts feeds it.
export type DoctorLine = Readonly<{ name: string; ok: boolean; detail: string; warning?: true; fix?: string | null; at?: number }>;

/** A release of a repository: its tag, when it was published (epoch milliseconds) and the names of its assets. */
export type Release = Readonly<{ tag: string; at: number; assets: readonly string[] }>;

/** What watching a windowed check once comes to: a result with its evidence, the check handed to an agent with why, or the watch as it now stands. */
export type Step = Readonly<{ close: { result: "passed" | "failed"; evidence: string } } | { handoff: string } | { watch: Watch }>;

/** A watch whose spec is windowed. */
export type WindowedWatch = Watch & Readonly<{ spec: WindowedSpec }>;
