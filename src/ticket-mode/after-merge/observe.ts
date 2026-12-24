// @ts-check
/** The readers use only what the board holds or can ask through its existing seams, so none of them adds to a plugin contract. */
import { subjectOf, WAIT_ITEM_SEPARATOR, type Wait } from "../wait-on/wait-types.ts";
import { dayOf, weekOf, weekStart, WEEK_MS, type CiLedger, type WeekCi } from "../ci-spend/ledger.ts";
import type { Entry as DependencyEntry } from "../dependency-updates/filed.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent, RunEventKind } from "../queue/run-log.ts";
import type { StackSettle } from "../../plugins/contracts/code-host.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { closeCheck, EVIDENCE_CHARS, type CheckRecord, type ChecksFile } from "./checks.ts";
import { earliestByRepository, stackReading, type StackWatch } from "./stack-merge.ts";
import { loopHourVerdict, verdictEvidence, type LoopReadings } from "./loop-hour.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The longest window a spec may name. */
export const WINDOW_MAX_MS = 31 * DAY_MS;

/** The shortest window of a `ci-total` spec: the two weeks it compares. */
const CI_TOTAL_WINDOW_MIN_MS = 2 * WEEK_MS;

/** How long after the second week of a `ci-total` window it is judged: its last runs have to complete, be read and reach the ledger. It is the longest a hosted job may run. */
const CI_TOTAL_SETTLE_MS = 6 * HOUR_MS;

/** The shortest window of a `loop-hour` spec: the hour it judges. */
const LOOP_HOUR_WINDOW_MIN_MS = HOUR_MS;

/** What a spec of the second family adds: whether it passes on nothing happening in its window (`absent`) or on something happening (`present`), and how long the window is. */
type Windowed = Readonly<{ pass: PassMode; windowMs: number }>;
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

/** The kinds of the second family. */
export const WINDOWED_KINDS: readonly string[] = ["run-log", "merge-queue", "ci-history", "doctor", "release-assets", "stack-merge", "ci-total", "loop-hour"] satisfies readonly WindowedSpec["kind"][];

/**
 * Whether a spec is of the second family. PURE.
 * @param spec the spec to test
 */
export const isWindowed = (spec: ObserveSpec): spec is WindowedSpec => WINDOWED_KINDS.includes(spec.kind);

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

/**
 * How long the board watches for an event that has to happen (the first four specs) before it hands the check to an agent: a week from when it began to watch.
 * A person's session is no runner, so a check whose event never came goes to an agent.
 */
export const EVENT_WATCH_MS = 7 * DAY_MS;

/**
 * When a watched check's window closes, from its `spec`, when it `began` and when the board began to watch it (`from`): its length from when it began, or from `from` while the change is not installed yet; for an event spec,
 * {@link EVENT_WATCH_MS} from `from`. PURE.
 */
export const windowEnd = ({ spec, began, from }: Watch): number => (isWindowed(spec) ? windowedEnd(spec, began ?? from) : from + EVENT_WATCH_MS);

/** When the window of `spec` begun at `start` closes. A `ci-total` window stays open until the second week it compares is judged, however short it was written. PURE. */
const windowedEnd = (spec: WindowedSpec, start: number): number => (spec.kind === "ci-total" ? Math.max(start + spec.windowMs, comparedWeeks(start).judgedAt) : start + spec.windowMs);

/** The two weeks a `ci-total` window begun at `began` compares: the first whole ISO week from then on and the one after it, and when they are judged. Nothing from before `began` is in them. PURE. */
function comparedWeeks(began: number): Readonly<{ first: number; second: number; judgedAt: number }> {
  const first = weekStart(began) === began ? began : weekStart(began) + WEEK_MS;
  return { first, second: first + WEEK_MS, judgedAt: first + 2 * WEEK_MS + CI_TOTAL_SETTLE_MS };
}

/** The specs, as a plan writes them: the kind, then its one argument. */
export const OBSERVE_FORMS = [
  "sweep-ticket [<repo>:<package>]", "review <pull request URL>", "queue-merge <owner/repo>", "wake [fleetJob|ciRun|pullRequest|ticket]",
  "run-log <event kind> [<text>]", "merge-queue <owner/repo> [<failed job>]", "ci-history <owner/repo> <workflow> [<branch>]", "doctor <host> <check>", "release-assets <owner/repo> <asset> [<count>]", "stack-merge <owner/repo>", "ci-total", "loop-hour",
] as const;

/** Every kind of event a run's log holds: a record, so a kind added to the log fails the typecheck here until `run-log` can name it. */
const RUN_EVENT_KIND_SET: Readonly<Record<RunEventKind, true>> = {
  queued: true, planned: true, started: true, round: true, "round-dropped": true, "decision-held": true, "pr-opened": true, verdict: true, rereview: true, standoff: true, cap: true, "needs-you": true, "push-check": true, "command-stopped": true, "ticket-process": true, answered: true, "pane-input": true, "auto-answered": true, published: true, merged: true,
  "base-merge": true, "cancelled-rerun": true, "tracker-write": true, "outcome-unread": true, wake: true, finished: true, dismissed: true, removed: true, requeued: true,
};

/** The kinds of event a run's log holds, which `run-log` names. */
export const RUN_EVENT_KINDS = Object.keys(RUN_EVENT_KIND_SET) as readonly RunEventKind[];

/** The fields a plan gives a spec of the second family beside `Observe:`. */
export type ObserveFields = Readonly<{ pass?: string; window?: string }>;

const WINDOW = /^(\d+)\s*(m|h|d)$/;

const SCOPE = /^[^:\s]+:\S+$/;
const PULL_URL = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/\d+$/;
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;
const WAIT_KINDS: readonly string[] = ["fleetJob", "ciRun", "pullRequest", "ticket"] satisfies readonly Wait["kind"][];

/**
 * Whether a word is an `owner/name` repository. PURE.
 * @param word the word to test, when the plan gives one
 */
const isRepository = (word: string | undefined): word is string => word !== undefined && REPOSITORY.test(word);

/**
 * Whether a spec has between `least` and `most` arguments. PURE.
 * @param args the words after the kind
 * @param least the fewest arguments the spec may have
 * @param most the most arguments the spec may have
 */
const hasArguments = (args: readonly string[], least: number, most: number): boolean => args.length >= least && args.length <= most;

/**
 * Whether the optional count of a `release-assets` spec is absent or a number from 1 to 99. PURE.
 * @param word the count as the plan writes it, or none
 */
const isCount = (word: string | undefined): boolean => word === undefined || /^[1-9]\d?$/.test(word);

/**
 * A spec read from a plan's `Observe:` field, with the `Pass:` and `Window:` fields beside it, or why it is not one of {@link OBSERVE_FORMS}. The first four take neither field (they are an event that has to happen); the others
 * need both. PURE.
 * @param text the spec as the plan's `Observe:` field writes it
 * @param fields the plan's `Pass:` and `Window:` fields
 */
export function parseObserve(text: string, fields: ObserveFields = {}): ObserveSpec | string {
  const words = wordsOf(text.trim());
  const [kind, ...args] = words;
  const unknown = `\`${text.trim()}\` is not one of ${OBSERVE_FORMS.map((form) => `\`${form}\``).join(", ")}`;
  if (WINDOWED_KINDS.includes(kind)) return windowedSpec(kind, args, fields);
  if (fields.pass !== undefined || fields.window !== undefined) return `\`${kind ?? ""}\` takes no Pass or Window: they belong to ${WINDOWED_KINDS.map((each) => `\`${each}\``).join(", ")}`;
  return firstFamilySpec(kind, args, unknown);
}

/**
 * A spec of the first family -- an event that has to happen, taking neither Pass nor Window -- read from
 * its kind and arguments, or why it is not one of them.
 *
 * @param kind the spec's first word, when the text had one
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function firstFamilySpec(kind: string | undefined, args: readonly string[], unknown: string): ObserveSpec | string {
  switch (kind) {
    case "sweep-ticket": return sweepTicketSpec(args, unknown);
    case "review": return reviewSpec(args, unknown);
    case "queue-merge": return queueMergeSpec(args, unknown);
    case "wake": return wakeSpec(args, unknown);
    default: return unknown;
  }
}

/**
 * The `sweep-ticket` spec: no argument, or exactly one `owner:repo` scope.
 *
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function sweepTicketSpec(args: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = args;
  if (args.length === 0) return { kind: "sweep-ticket" };
  return args.length === 1 && SCOPE.test(argument) ? { kind: "sweep-ticket", scope: argument } : unknown;
}

/**
 * The `review` spec: exactly one pull request URL.
 *
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function reviewSpec(args: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = args;
  return args.length === 1 && PULL_URL.test(argument) ? { kind: "review", url: argument } : unknown;
}

/**
 * The `queue-merge` spec: exactly one `owner/name` repository.
 *
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function queueMergeSpec(args: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = args;
  return args.length === 1 && REPOSITORY.test(argument) ? { kind: "queue-merge", repository: argument } : unknown;
}

/**
 * The `wake` spec: no argument, or exactly one wait kind.
 *
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function wakeSpec(args: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = args;
  if (args.length === 0) return { kind: "wake" };
  return args.length === 1 && WAIT_KINDS.includes(argument) ? { kind: "wake", wait: argument as Wait["kind"] } : unknown;
}

/**
 * A spec of the second family read from its words, or why it is not one. PURE.
 * @param kind the spec's first word
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 */
function windowedSpec(kind: string, args: readonly string[], fields: ObserveFields): WindowedSpec | string {
  const unknown = unknownSpecOf(kind, args);
  switch (kind) {
    case "run-log": return runLogSpec(args, fields);
    case "merge-queue": return mergeQueueSpec(args, fields, unknown);
    case "ci-history": return ciHistorySpec(args, fields, unknown);
    case "doctor": return doctorSpec(args, fields, unknown);
    case "stack-merge": return stackMergeSpec(args, fields, unknown);
    case "ci-total": return args.length > 0 ? unknown : presentSpecWithWindow("ci-total", fields, { ms: CI_TOTAL_WINDOW_MIN_MS, words: "14d, the two weeks it compares" });
    case "loop-hour": return args.length > 0 ? unknown : presentSpecWithWindow("loop-hour", fields, { ms: LOOP_HOUR_WINDOW_MIN_MS, words: "1h, the hour it judges" });
    default: return releaseAssetsSpec(args, fields, unknown);
  }
}

/**
 * Why `[kind, ...args]` is not the form the spec is read as: the form is the declared one the kind starts
 * with, else the kind itself.
 *
 * @param kind the spec's first word
 * @param args the words after the kind
 * @returns the refusal naming the form
 */
function unknownSpecOf(kind: string, args: readonly string[]): string {
  const form = OBSERVE_FORMS.find((each) => each.startsWith(kind)) ?? kind;
  return `\`${[kind, ...args].join(" ")}\` is not \`${form}\``;
}

/**
 * The `run-log` spec: an event kind that has to happen, with an optional `match` text and a window of
 * `absent` or `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @returns the spec, or why it is not one
 */
function runLogSpec(args: readonly string[], fields: ObserveFields): WindowedSpec | string {
  const [first] = args;
  const rest = args.slice(1).join(" ");
  if (!RUN_EVENT_KINDS.includes(first as RunEventKind)) return `\`run-log\` names the event kind "${first ?? ""}", which is not one of ${RUN_EVENT_KINDS.join(", ")}`;
  const window = windowedOf(fields, "run-log", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "run-log", event: first as RunEventKind, ...(rest === "" ? {} : { match: rest }), ...window };
}

/**
 * The `merge-queue` spec: an `owner/name` repository, with an optional `match` text and a window of
 * `absent` or `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function mergeQueueSpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first] = args;
  const rest = args.slice(1).join(" ");
  if (first === undefined || !REPOSITORY.test(first)) return unknown;
  const window = windowedOf(fields, "merge-queue", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "merge-queue", repository: first, ...(rest === "" ? {} : { match: rest }), ...window };
}

/**
 * The `ci-history` spec: an `owner/name` repository and a workflow, with an optional branch and a window
 * of `absent` or `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function ciHistorySpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second, third] = args;
  if (!isRepository(first) || !hasArguments(args, 2, 3)) return unknown;
  const window = windowedOf(fields, "ci-history", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "ci-history", repository: first, workflow: second, ...(third === undefined ? {} : { branch: third }), ...window };
}

/**
 * The `doctor` spec: a host and a check, with a window of `absent` or `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function doctorSpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second] = args;
  if (!hasArguments(args, 2, 2)) return unknown;
  const window = windowedOf(fields, "doctor", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "doctor", host: first, check: second, ...window };
}

/**
 * The `stack-merge` spec: an `owner/name` repository, with a window that must be `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function stackMergeSpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first] = args;
  if (!isRepository(first) || !hasArguments(args, 1, 1)) return unknown;
  const window = windowedOf(fields, "stack-merge", ["present"]);
  return typeof window === "string" ? window : { kind: "stack-merge", repository: first, ...window };
}

/**
 * The `release-assets` spec: an `owner/name` repository, an asset, an optional count and a window that
 * must be `present`. It is the form the second family's kinds end at.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function releaseAssetsSpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second, third] = args;
  if (!isRepository(first) || !hasArguments(args, 2, 3) || !isCount(third)) return unknown;
  const window = windowedOf(fields, "release-assets", ["present"]);
  return typeof window === "string" ? window : { kind: "release-assets", repository: first, asset: second, count: Number(third ?? 1), ...window };
}

/** The `kind` of spec that only passes on something happening and takes no argument, read from its `fields` with a window of at least `least`, its length and the words for it, or why they are not that. PURE. */
function presentSpecWithWindow(kind: "ci-total" | "loop-hour", fields: ObserveFields, least: Readonly<{ ms: number; words: string }>): WindowedSpec | string {
  const window = windowedOf(fields, kind, ["present"]);
  if (typeof window === "string") return window;
  return window.windowMs < least.ms ? `\`${kind}\`: the window is shorter than ${least.words}` : { kind, ...window };
}

/**
 * The pass condition and window a spec of the second family is given, or why they are not. PURE.
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param fields.pass the pass condition as the plan writes it
 * @param fields.window the window as the plan writes it
 * @param kind the spec's kind
 * @param passes the pass conditions the kind allows
 */
function windowedOf({ pass, window }: ObserveFields, kind: string, passes: readonly PassMode[]): Windowed | string {
  const given = pass === undefined ? "" : pass.trim().replace(/^`+(.*?)`+$/, "$1");
  if (!passes.includes(given as PassMode)) return `\`${kind}\` needs \`Pass: ${passes.join(" | ")}\`${given === "" ? "" : `, not "${given}"`}`;
  const windowMs = parseWindow(window);
  return typeof windowMs === "string" ? `\`${kind}\`: ${windowMs}` : { pass: given as PassMode, windowMs };
}

/**
 * A window as a plan writes it ("30m", "6h", "7d"), in milliseconds, or why it is not one. PURE.
 * @param text the window as the plan writes it, when it gives one
 */
export function parseWindow(text: string | undefined): number | string {
  const given = text === undefined ? "" : text.trim().replace(/^`+(.*?)`+$/, "$1");
  const [, count, unit] = WINDOW.exec(given) ?? [];
  if (count === undefined) return `the window ${given === "" ? "is missing" : `"${given}" is not a number of minutes, hours or days, such as 30m, 6h or 7d`}`;
  const ms = Number(count) * (unit === "m" ? MINUTE_MS : unit === "h" ? HOUR_MS : DAY_MS);
  if (ms <= 0) return "the window is empty";
  return ms > WINDOW_MAX_MS ? "the window is longer than 31 days" : ms;
}

/**
 * Words as a plan writes them: separated by white space, a double-quoted run being one word. PURE.
 * @param text the text the plan gives
 */
function wordsOf(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, bare]) => quoted ?? bare);
}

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
export type DoctorLine = Readonly<{ name: string; ok: boolean; detail: string; warning?: true; fix?: string | null; at?: number }>;

/** A release of a repository: its tag, when it was published (epoch milliseconds) and the names of its assets. */
export type Release = Readonly<{ tag: string; at: number; assets: readonly string[] }>;

/**
 * Whether a dependency store key is one of `scope`'s (`<repo>:<package>`), at any major: a major update's key is `<repo>:<package>@<major>`, its package in lower case. PURE.
 * @param key the dependency store key
 * @param scope the `<repo>:<package>` scope, or none for any
 */
const inScope = (key: string, scope: string | undefined): boolean => scope === undefined || key.toLowerCase().startsWith(`${scope.toLowerCase()}@`);

/**
 * The dependency sweep's keys whose request filed a ticket. PURE.
 * @param tickets the sweep's requests by key
 */
export const filedKeys = (tickets: Readonly<Record<string, DependencyEntry>>): string[] => Object.entries(tickets).filter(([, entry]) => entry.state === "filed").map(([key]) => key);

/** The causes of a round a person's word queued: Respond, approving draft pull requests, and talking to the run. */
const PERSON_ROUNDS: readonly string[] = ["asked", "approved", "talk"];

/**
 * Whether an event records a person's action on a run: an answer of any kind (the terminal's included), something a person typed into its pane (HEY-5), or a round a person queued. PURE.
 * @param event one event of a run's log
 */
const byPerson = (event: RunEvent): boolean => event.kind === "answered" || (event.kind === "pane-input" && event.by === "person") || (event.kind === "round" && PERSON_ROUNDS.includes(event.cause));

/**
 * One line of evidence, cut to the length a close takes. PURE.
 * @param evidence the evidence as it was written
 */
const fitted = (evidence: string): string => (evidence.length > EVIDENCE_CHARS ? `${evidence.slice(0, EVIDENCE_CHARS - 1)}…` : evidence);

/**
 * The pull requests the open checks that watch for a review name, once each. PURE.
 * @param file the board's checks
 */
export const watchedReviewUrls = (file: ChecksFile): string[] => [...new Set(Object.values(file.checks).flatMap((check) => {
  const spec = check.state === "open" ? check.observe?.spec : undefined;
  return spec?.kind === "review" ? [spec.url] : [];
}))];

/**
 * The `ci-history` specs the open board checks with a windowed watch hold, once each by repository, workflow and branch. A watch that has not begun while its change is not installed is not looked at (`watchStep`), so its runs are not read either. PURE.
 * @param file the board's checks
 * @param installed whether a check's change is in a release installed on this host; absent: every change reads as installed
 */
export function watchedCiHistories(file: ChecksFile, installed?: (check: CheckRecord) => boolean): Extract<WindowedSpec, { kind: "ci-history" }>[] {
  const specs = Object.values(file.checks).flatMap((check) => {
    const watch = windowedWatchOf(check);
    if (watch === null || watch.spec.kind !== "ci-history") return [];
    return watch.began === undefined && installed?.(check) === false ? [] : [watch.spec];
  });
  return [...new Map(specs.map((spec) => [JSON.stringify([spec.repository, spec.workflow, spec.branch]), spec] as const)).values()];
}

/**
 * The repositories whose `stack-merge` watches the open board checks hold, each with the earliest time a watch of it began (its window, or now while the board has not begun it): the time the sweep reads settles from. A watch that has
 * not begun while its change is not installed is not looked at (`watchStep`), so its repository is not read either. PURE.
 *
 * @param file the checks
 * @param now the clock, in epoch milliseconds
 * @param installed whether a check's change is in a release installed on this host; absent: every change reads as installed
 */
export function watchedStackMerges(file: ChecksFile, now: number, installed?: (check: CheckRecord) => boolean): StackWatch[] {
  return earliestByRepository(Object.values(file.checks).flatMap((check) => stackWatchOf(check, now, installed)));
}

/**
 * The repository a check's `stack-merge` watch reads and when it began, as a one-item list, or none for any other check or a watch that has not begun while its change is not installed. PURE.
 *
 * @param check one check of the board's file
 * @param now the clock, in epoch milliseconds
 * @param installed whether a check's change is in a release installed on this host
 */
function stackWatchOf(check: CheckRecord, now: number, installed?: (check: CheckRecord) => boolean): StackWatch[] {
  const watch = windowedWatchOf(check);
  if (watch === null || watch.spec.kind !== "stack-merge") return [];
  if (watch.began === undefined && installed?.(check) === false) return [];
  return [{ repository: watch.spec.repository, since: watch.began ?? now }];
}

/**
 * Whether any open check watches the dependency sweep: only then is its file read. PURE.
 * @param file the board's checks
 */
export const watchesSweep = (file: ChecksFile): boolean => Object.values(file.checks).some((check) => check.state === "open" && check.observe?.spec.kind === "sweep-ticket");

/** The file with the dependency sweep's filed keys `filed` recorded on each open `sweep-ticket` check that has none yet, so only a ticket filed after it began to watch passes it. Returns `file` itself when none needs them. PURE. */
export function withFiledBaselines(file: ChecksFile, filed: readonly string[]): ChecksFile {
  const needing = Object.values(file.checks).filter((check) => check.state === "open" && check.observe?.spec.kind === "sweep-ticket" && check.observe.filed === undefined);
  if (needing.length === 0) return file;
  return { checks: { ...file.checks, ...Object.fromEntries(needing.map((check) => [check.id, { ...check, observe: { ...check.observe!, filed: [...filed] } }])) } };
}

/**
 * Each open, watched check the facts pass, with its evidence. PURE over the facts.
 * @param file the board's checks
 * @param facts what the readers read
 */
export function observedChecks(file: ChecksFile, facts: ObserveFacts): { id: string; evidence: string }[] {
  return Object.values(file.checks).flatMap((check) => {
    const evidence = observed(check, facts);
    return evidence === null ? [] : [{ id: check.id, evidence }];
  });
}

/**
 * The evidence the board passes an open, watched check with, or null when it has not seen what the check's spec names. PURE over the facts.
 * @param check the check to judge
 * @param facts what the readers read
 */
export function observed(check: CheckRecord, facts: ObserveFacts): string | null {
  const watch = check.observe;
  if (check.state !== "open" || watch === undefined || isWindowed(watch.spec)) return null;
  const evidence = seen(watch, facts);
  return evidence === null ? null : fitted(evidence);
}

/**
 * What the reader of a watch's spec saw, or null. PURE over the facts.
 * @param watch the watch being read
 * @param facts what the readers read
 */
function seen(watch: Watch, facts: ObserveFacts): string | null {
  const { spec } = watch;
  switch (spec.kind) {
    case "sweep-ticket": return sweepTicket(spec, watch, facts);
    case "review": return review(spec, facts);
    case "queue-merge": return queueMerge(spec, watch, facts);
    case "wake": return wakeNoted(spec, watch, facts) ?? wakeLogged(spec, watch, facts);
    default: return null;
  }
}

/**
 * A ticket the dependency sweep filed, for a key it had not filed when the board began to watch.
 * @param spec the `sweep-ticket` spec
 * @param spec.scope the `<repo>:<package>` scope, or none for any
 * @param watch the watch of the check
 * @param watch.filed the sweep's filed keys when the watch began
 * @param facts what the readers read
 */
function sweepTicket({ scope }: Extract<ObserveSpec, { kind: "sweep-ticket" }>, { filed }: Watch, facts: ObserveFacts): string | null {
  if (filed === undefined || facts.dependencyTickets === null) return null;
  const before = new Set(filed);
  for (const [key, entry] of Object.entries(facts.dependencyTickets)) {
    if (entry.state === "filed" && !before.has(key) && inScope(key, scope)) return `${entry.ticket} filed by the dependency sweep for ${key}`;
  }
  return null;
}

/**
 * A review standing on the named pull request's current head.
 * @param spec the `review` spec
 * @param spec.url the pull request's URL
 * @param facts what the readers read
 */
function review({ url }: Extract<ObserveSpec, { kind: "review" }>, facts: ObserveFacts): string | null {
  const state = facts.reviewOn(url);
  return state === null ? null : `review ${state} on ${url}`;
}

/**
 * A pull request in the repository that merged after the board began to watch, on a run whose log records no action of a person's.
 * @param spec the `queue-merge` spec
 * @param spec.repository the repository whose pull requests are watched
 * @param watch the watch of the check
 * @param watch.from when the board began to watch
 * @param facts what the readers read
 */
function queueMerge({ repository }: Extract<ObserveSpec, { kind: "queue-merge" }>, { from }: Watch, facts: ObserveFacts): string | null {
  for (const [key, events] of Object.entries(facts.queue.runLog ?? {})) {
    if (events.some(byPerson)) continue;
    const merge = events.find((event) => event.kind === "merged" && event.at >= from && PULL_URL.exec(event.url)?.[1] === repository);
    if (merge?.kind === "merged") return `${pullLabel(merge.url)} merged with no person (run ${key})`;
  }
  return null;
}

/** A run whose worker the board woke, after the watch's `from`, because what the run declared it waits on (of the spec's `wait` kind, when it names one) finished or failed: read from the `working` note of each run in `facts`. */
function wakeNoted({ wait }: Extract<ObserveSpec, { kind: "wake" }>, { from }: Watch, facts: ObserveFacts): string | null {
  for (const entry of facts.queue.entries) {
    const note = entry.working;
    if (note?.woke === undefined || note.woke.why === "late" || note.woke.at < from) continue;
    const items = (note.ended ?? note.waits ?? []).filter((item) => wait === undefined || item.kind === wait);
    if (wait !== undefined && items.length === 0) continue;
    return `${entry.ticket.key} woken by the board on ${items.map(subjectOf).join("; ") || "its declared wait"}`;
  }
  return null;
}

/** A run whose log in `facts` has a `wake` event after the watch's `from` for a finished or failed wait (of the spec's `wait` kind, when it names one). The log outlasts the `working` note, so a run whose card was dismissed still counts (HEY-43). A prompt herdr refused woke nobody. */
function wakeLogged({ wait }: Extract<ObserveSpec, { kind: "wake" }>, { from }: Watch, facts: ObserveFacts): string | null {
  const counts = (event: RunEvent): event is WakeLogged => event.kind === "wake" && event.accepted && event.why !== "late" && event.at >= from && (wait === undefined || endedOn(event, wait));
  for (const [key, events] of Object.entries(facts.queue.runLog ?? {})) {
    const woken = events.find(counts);
    if (woken !== undefined) return `${key} woken by the board on ${woken.wait} (${woken.why})`;
  }
  return null;
}

/** A `wake` event of a run's log. */
type WakeLogged = Extract<RunEvent, { kind: "wake" }>;

/** Whether a wake is known to have ended on an item of kind `wait`, from its `why` and the items its `wait` field `declared`: a finished wait ended every one, and a failed one ended some, which the event does not name, so then every item must be of the kind. PURE. */
function endedOn({ why, wait: declared }: WakeLogged, wait: Wait["kind"]): boolean {
  const ofKind = (item: string): boolean => item.startsWith(`${wait} `);
  const items = declared.split(WAIT_ITEM_SEPARATOR);
  return why === "finished" ? items.some(ofKind) : items.every(ofKind);
}

/**
 * The file with each of `passes` closed passed by the board, with its evidence. A check closed meanwhile stays as it was. PURE.
 * @param file the board's checks
 * @param passes the checks to close, each with its evidence
 * @param now the clock, in epoch milliseconds
 */
export function closeObserved(file: ChecksFile, passes: readonly { id: string; evidence: string }[], now: number): ChecksFile {
  return passes.reduce((next, { id, evidence }) => {
    const closed = closeCheck(next, id, { result: "passed", evidence, by: "board" }, now);
    return closed.ok ? closed.file : next;
  }, file);
}

/**
 * A date as the evidence says it: the day and the minute, in UTC. PURE.
 * @param at the time, in epoch milliseconds
 */
const stamp = (at: number): string => new Date(at).toISOString().slice(0, 16).replace("T", " ");

/** Whether `text` holds `match`, ignoring case; any text holds no match. PURE. */
const holds = (text: string, match: string | undefined): boolean => match === undefined || text.toLowerCase().includes(match.toLowerCase());

/** What watching a windowed check once comes to: a result with its evidence, the check handed to an agent with why, or the watch as it now stands. */
export type Step = Readonly<{ close: { result: "passed" | "failed"; evidence: string } } | { handoff: string } | { watch: Watch }>;

/**
 * The releases published since the window began, oldest first. PURE.
 * @param releases the repository's releases
 * @param began when the window began, in epoch milliseconds
 */
const releasesSince = (releases: readonly Release[], began: number): Release[] => releases.filter((release) => release.at >= began).sort((a, b) => a.at - b.at);

/**
 * A sighting as the evidence quotes it: its text, and when it happened when the source says. PURE.
 * @param sighting the sighting to quote
 */
const quoted = (sighting: Sighting): string => `${sighting.text}${sighting.at === undefined ? "" : ` at ${stamp(sighting.at)}`}`;

/**
 * The watch of an open `board` check, or null for any other check. PURE.
 * @param check the check to look at
 */
export const openWatchOf = (check: CheckRecord): Watch | null => (check.state === "open" && check.runner === "board" && check.observe !== undefined ? check.observe : null);

/** A watch whose spec is windowed. */
type WindowedWatch = Watch & Readonly<{ spec: WindowedSpec }>;

/**
 * The watch of an open `board` check whose spec is windowed, or null for any other check. PURE.
 * @param check the check to look at
 */
function windowedWatchOf(check: CheckRecord): WindowedWatch | null {
  const watch = openWatchOf(check);
  return watch !== null && isWindowed(watch.spec) ? (watch as WindowedWatch) : null;
}

/** The file after every windowed check the board watches was looked at once: a result closes the check (failed on the first breach, passed when its window closes clean), a window that cannot say hands the check to an agent, and any other keeps its watch updated. Returns `file` itself when nothing changed. PURE over the facts.
 * @param file the board's checks
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
export function watchWindows(file: ChecksFile, facts: ObserveFacts, now: number): ChecksFile {
  return Object.values(file.checks).reduce((next, check) => {
    const step = watchStep(check, facts, now);
    if (step === null) return next;
    if ("close" in step) {
      const closed = closeCheck(next, check.id, { ...step.close, by: "board" }, now);
      return closed.ok ? closed.file : next;
    }
    if ("handoff" in step) return { checks: { ...next.checks, [check.id]: { ...check, runner: "agent", handedOff: step.handoff } } };
    return step.watch === check.observe ? next : { checks: { ...next.checks, [check.id]: { ...check, observe: step.watch } } };
  }, file);
}

/**
 * What watching one windowed check comes to, or null while its change is not installed (the window has not begun) or the check is not a windowed one the board watches. PURE over the facts.
 * @param check the check to watch
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
export function watchStep(check: CheckRecord, facts: ObserveFacts, now: number): Step | null {
  const watch = windowedWatchOf(check);
  if (watch === null || awaitsInstall(watch, check, facts)) return null;
  const begun: WindowedWatch = watch.began === undefined ? { ...watch, began: now } : watch;
  switch (begun.spec.kind) {
    case "release-assets": return releaseStep(begun.spec, begun, facts, now);
    case "stack-merge": return stackStep(begun, facts, now);
    case "ci-total": return ciTotalStep(begun, facts, now);
    case "loop-hour": return loopHourStep(begun, facts, now);
    default: return sightingStep(begun.spec, begun, facts, now);
  }
}

/**
 * Whether the window of `watch` has not begun because the change of `check` does not read as installed in `facts`. PURE over the facts.
 * A window is about the release that carries its change, and the time before that release reaches this host says nothing, so the window begins when the change first reads as installed and a sighting before that is no breach.
 */
const awaitsInstall = (watch: Watch, check: CheckRecord, facts: ObserveFacts): boolean => watch.began === undefined && facts.installed?.(check) === false;

/**
 * A stack-merge window (HEY-23): the first stacked pull request of the repository that a BOT settled since the window began passes it, with the repository, the number and who settled it. A stacked pull request a person settled is no pass: the
 * window stays open, and the handoff when it closes names each one with the user, so a verifier can fail the check citing it. A source the code host could not answer is no answer: the check is kept, or handed to an agent when the window closes. PURE over the facts.
 *
 * @param watch the begun watch of a `stack-merge` check
 * @param facts what the board reads
 * @param now the clock, in epoch milliseconds
 */
function stackStep(watch: Watch, facts: ObserveFacts, now: number): Step {
  const { spec } = watch;
  if (spec.kind !== "stack-merge") return { watch };
  const settles = facts.stackSettles?.(spec.repository) ?? null;
  if (settles === null) return closedOrKept(watch, spec.windowMs, now, `could not read the stacked pull requests of ${spec.repository} from the code host`);
  const reading = stackReading(settles, spec.repository, watch.began ?? now);
  if ("passed" in reading) return { close: { result: "passed", evidence: fitted(reading.passed) } };
  return closedOrKept({ ...watch, reads: (watch.reads ?? 0) + 1 }, spec.windowMs, now, `did not see ${describeSpec(spec)}${reading.people}`);
}

/**
 * A ci-total window (HEY-26): once the second whole week since it began has ended and settled, the CI ledger's two weeks are compared. A ledger that cannot be read is no answer: the check is kept, or handed to an agent when the window closes. PURE over the facts.
 *
 * @param watch the begun watch of a `ci-total` check
 * @param facts what the board reads
 * @param now the clock, in epoch milliseconds
 */
function ciTotalStep(watch: WindowedWatch, facts: ObserveFacts, now: number): Step {
  const ledger = facts.ciLedger?.() ?? null;
  if (ledger === null) return closedOrKept(watch, watch.spec.windowMs, now, "could not read the CI ledger");
  const { first, second, judgedAt } = comparedWeeks(watch.began ?? now);
  if (now < judgedAt) return { watch };
  if (ledger.since > dayOf(first)) return { handoff: `the ledger began on ${ledger.since}, after the week of ${dayOf(first)} started` };
  return weeksVerdict(weekOf(ledger.days, first), weekOf(ledger.days, second));
}

/**
 * The week `after` passes against the week `before` when its weighted CI minutes are fewer, and fails otherwise, citing both. A first week with no minutes, or a second with no jobs, cannot be compared, and hands the check to an agent: a
 * week nothing was recorded in is not a fall. A second week whose jobs weigh nothing is one. PURE.
 */
function weeksVerdict(before: WeekCi, after: WeekCi): Step {
  if (before.weighted === 0 || after.jobs === 0) return { handoff: `the ledger holds no minutes for the week of ${before.weighted === 0 ? before.from : after.from}` };
  const evidence = `week of ${before.from}: ${before.weighted} weighted min; week of ${after.from}: ${after.weighted}`;
  return { close: { result: after.weighted < before.weighted ? "passed" : "failed", evidence } };
}

/**
 * A loop-hour window (HEY-42): once an hour of it has passed, the last hour is judged, and a pass or a fail closes the check with the readings. An hour that decides nothing keeps the check, with why on its watch,
 * until the window closes and an agent is handed it. PURE over the facts.
 *
 * @param watch the begun watch of a `loop-hour` check
 * @param facts what the board reads
 * @param now the clock, in epoch milliseconds
 */
function loopHourStep(watch: WindowedWatch, facts: ObserveFacts, now: number): Step {
  if (now - (watch.began ?? now) < HOUR_MS) return { watch };
  const readings = facts.loopReadings?.() ?? null;
  const verdict = readings === null ? null : loopHourVerdict(readings, now);
  if (verdict !== null && verdict.result !== "undecided") return { close: { result: verdict.result, evidence: fitted(verdictEvidence(verdict)) } };
  const why = verdict?.why ?? "the instance's minute record and draw reports could not be read";
  return closedOrKept(watch.undecided === why ? watch : { ...watch, undecided: why }, watch.spec.windowMs, now, `could not decide it: ${why}`);
}

/** The windowed specs whose source is a list of sightings: every one but the four with a reader of their own. */
type SightingSpec = Exclude<WindowedSpec, { kind: "release-assets" | "stack-merge" | "ci-total" | "loop-hour" }>;

/**
 * A release-assets window: the first `count` releases since it began each need the asset. One of them without it fails the window; all of them with it pass it; a later release is not looked at, since the contract was met or broken by then. PURE over the facts.
 * @param spec the `release-assets` spec
 * @param watch the watch of the check
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
function releaseStep(spec: Extract<WindowedSpec, { kind: "release-assets" }>, watch: Watch, facts: ObserveFacts, now: number): Step {
  const releases = facts.releases?.(spec.repository) ?? null;
  if (releases === null) return closedOrKept(watch, spec.windowMs, now, "could not be read from this host");
  const next = releasesSince(releases, watch.began ?? now).slice(0, spec.count);
  const lacking = next.find((release) => !release.assets.some((asset) => holds(asset, spec.asset)));
  if (lacking !== undefined) return { close: { result: "failed", evidence: fitted(`release ${lacking.tag} of ${spec.repository} (${stamp(lacking.at)}) has no ${spec.asset} asset`) } };
  if (next.length >= spec.count) return { close: { result: "passed", evidence: fitted(`${describeSpec(spec)}: ${next.map((release) => release.tag).join(", ")}`) } };
  return closedOrKept({ ...watch, reads: (watch.reads ?? 0) + 1 }, spec.windowMs, now, `saw ${next.length} of ${spec.count} releases in ${windowWords(spec.windowMs)}`);
}

/**
 * A window as a person reads it: the largest whole unit it is. PURE.
 * @param ms the window's length, in milliseconds
 */
function windowWords(ms: number): string {
  if (ms % DAY_MS === 0) return `${ms / DAY_MS} d`;
  return ms % HOUR_MS === 0 ? `${ms / HOUR_MS} h` : `${Math.round(ms / MINUTE_MS)} min`;
}

/**
 * The watch as it stands, or, once its window has closed without a result, the check handed to an agent: the board cannot say what it did not see.
 * A source the board could not read is never a clean window. The deadline is {@link windowEnd}, which for a `ci-total` watch is later than its
 * written length; `windowMs` only words the handoff. PURE.
 * @param watch the windowed watch being judged
 * @param windowMs the window's written length, in milliseconds
 * @param now the clock, in epoch milliseconds
 * @param why what the board could not read or see
 */
function closedOrKept(watch: Watch, windowMs: number, now: number, why: string): Step {
  return now >= windowEnd(watch) ? { handoff: `the window of ${windowWords(windowMs)} closed and the board ${why}` } : { watch };
}

/**
 * What a windowed spec watches, as the evidence and the handoff say it. PURE.
 * @param spec the windowed spec
 */
export function describeSpec(spec: WindowedSpec): string {
  switch (spec.kind) {
    case "run-log": return `a ${spec.event} event in the run log${spec.match === undefined ? "" : ` naming "${spec.match}"`}`;
    case "merge-queue": return `a removal from ${spec.repository}'s merge queue${spec.match === undefined ? "" : ` naming "${spec.match}"`}`;
    case "ci-history": return `a failed ${spec.workflow} run of ${spec.repository}${spec.branch === undefined ? "" : ` on ${spec.branch}`}`;
    case "doctor": return `${spec.host}'s doctor ${spec.pass === "absent" ? "failing" : "passing"} ${spec.check}`;
    case "release-assets": return `${spec.count === 1 ? "the next release" : `the next ${spec.count} releases`} of ${spec.repository} carrying ${spec.asset}`;
    case "stack-merge": return `a stacked pull request of ${spec.repository} settled by a bot`;
    case "ci-total": return "a fall in the weekly CI total";
    case "loop-hour": return "a decided hour of the event loop and page reads";
  }
}

/**
 * The result of one look at a windowed watch's source: a breach fails an `absent` window at once, citing the event; a window that closes clean passes it; a sighting passes a `present` one. PURE over the facts.
 * @param spec the windowed spec
 * @param watch the watch of the check
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
function sightingStep(spec: SightingSpec, watch: Watch, facts: ObserveFacts, now: number): Step {
  const sightings = sightingsOf(spec, facts, now);
  if (sightings === null) return closedOrKept(watch, spec.windowMs, now, `could not read ${describeSpec(spec).replace(/^an? /, "")}'s source from this host`);
  const began = watch.began ?? now;
  const { fresh, baseline } = freshSightings(sightings, watch, began);
  const next: Watch = { ...watch, began, seen: baseline, reads: (watch.reads ?? 0) + 1 };
  if (spec.pass === "absent") return absentStep(spec, next, { breach: fresh[0], now, facts });
  if (fresh[0] !== undefined) return { close: { result: "passed", evidence: fitted(quoted(fresh[0])) } };
  return closedOrKept(next, spec.windowMs, now, `did not see ${describeSpec(spec)}`);
}

/**
 * An `absent` window of `spec` as `watch` has it: the first `breach` fails it at once, citing the event; with none, it passes once it has closed by `now`. A doctor read of `facts` that began before the window ended has
 * not seen the whole of it, so the pass waits for the next one. PURE over the facts.
 */
function absentStep(spec: SightingSpec, watch: Watch, { breach, now, facts }: Readonly<{ breach: Sighting | undefined; now: number; facts: ObserveFacts }>): Step {
  const began = watch.began ?? now;
  if (breach !== undefined) return { close: { result: "failed", evidence: fitted(`${quoted(breach)}: ${describeSpec(spec)} inside the ${windowWords(spec.windowMs)} window from ${stamp(began)}`) } };
  const seenTo = spec.kind === "doctor" ? facts.doctorReadAt ?? now : now;
  if (seenTo < windowEnd(watch)) return { watch };
  const clean = `no ${describeSpec(spec).replace(/^an? /, "")} from ${stamp(began)} to ${stamp(now)} (${windowWords(spec.windowMs)} window, read ${watch.reads} times)`;
  const said = spec.kind === "doctor" ? detailsOf(namedLines(spec, facts)) : "";
  return { close: { result: "passed", evidence: fitted(said === "" ? clean : `${clean}: ${said}`) } };
}

/** What `lines` say, those that say anything. PURE. */
const detailsOf = (lines: readonly DoctorLine[]): string => lines.map((line) => line.detail).filter((detail) => detail !== "").join("; ");

/**
 * The sightings a look at the source adds to what the window already saw: the ones not in its baseline, and none that happened before the window began, earliest first. The baseline is the sightings with no time that were there at the first look. PURE.
 * @param sightings what the source showed on this look
 * @param watch the watch of the check
 * @param began when the window began, in epoch milliseconds
 */
function freshSightings(sightings: readonly Sighting[], watch: Watch, began: number): Readonly<{ fresh: Sighting[]; baseline: string[] }> {
  const baseline = new Set(watch.seen ?? sightings.filter((sighting) => sighting.at === undefined).map(({ id }) => id));
  const fresh = sightings.filter((sighting) => !baseline.has(sighting.id) && (sighting.at === undefined || sighting.at >= began)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return { fresh, baseline: [...baseline] };
}

/**
 * What the source of a windowed spec showed, or null when it could not be read. A release-assets, stack-merge, ci-total or loop-hour spec is judged by a step of its own, not here. PURE over the facts.
 * @param spec the windowed spec
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
function sightingsOf(spec: WindowedSpec, facts: ObserveFacts, now: number): readonly Sighting[] | null {
  switch (spec.kind) {
    case "run-log": return runLogSightings(spec, facts);
    case "merge-queue": return mergeQueueSightings(spec, facts);
    case "ci-history": return facts.ciFailures?.(spec.repository, spec.workflow, spec.branch) ?? null;
    case "doctor": return doctorSightings(spec, facts, now);
    case "release-assets":
    case "stack-merge":
    case "ci-total":
    case "loop-hour": return null;
  }
}

/**
 * The events of the run log of the kind the spec names, each as a sighting. PURE.
 * @param spec the `run-log` spec
 * @param spec.event the kind of event named
 * @param spec.match the text the event must hold, when the spec names one
 * @param facts what the readers read
 */
function runLogSightings({ event, match }: Extract<WindowedSpec, { kind: "run-log" }>, facts: ObserveFacts): Sighting[] {
  return Object.entries(facts.queue.runLog ?? {}).flatMap(([key, events]) => events.flatMap((each) => {
    if (each.kind !== event) return [];
    const words = Object.entries(each).filter(([name, value]) => name !== "kind" && typeof value === "string").map(([, value]) => value as string).join(" ");
    return holds(words, match) ? [{ id: `${key}@${each.at}:${each.kind}`, at: each.at, text: `${key}: ${each.kind}${words === "" ? "" : ` ${words}`}` }] : [];
  }));
}

/**
 * The removals from a repository's merge queue the board recorded on its runs, each as a sighting with no time: the board records the count, so the removals there when the window began are the baseline. PURE.
 * @param spec the `merge-queue` spec
 * @param spec.repository the repository whose queue is watched
 * @param spec.match the text the removal must hold, when the spec names one
 * @param facts what the readers read
 */
function mergeQueueSightings({ repository, match }: Extract<WindowedSpec, { kind: "merge-queue" }>, facts: ObserveFacts): Sighting[] {
  return facts.queue.entries.flatMap((entry) => Object.entries(entry.queueHeads ?? {}).flatMap(([url, head]) => {
    if (PULL_URL.exec(url)?.[1] !== repository) return [];
    const jobs = (head.jobs ?? []).join(", ");
    if (!holds(`${jobs} ${head.note ?? ""}`, match)) return [];
    return Array.from({ length: head.removals }, (_, index) => ({ id: `${url}@${head.head}#${index + 1}`, text: `${pullLabel(url)} removed from the merge queue${jobs === "" ? "" : ` (failed: ${jobs})`}` }));
  }));
}

/**
 * The lines of the host's doctor in `facts` that carry the check the spec names; none when it cannot be read. PURE over the facts.
 * @param spec the `doctor` spec
 * @param spec.host the host whose doctor is read
 * @param spec.check the name the doctor's check must contain
 * @param facts what the readers read
 */
const namedLines = ({ host, check }: Extract<WindowedSpec, { kind: "doctor" }>, facts: ObserveFacts): DoctorLine[] =>
  facts.doctor?.(host)?.filter((line) => line.name.toLowerCase().includes(check.toLowerCase())) ?? [];

/**
 * The lines of a host's doctor the spec asks for: the named check failing for `absent`, passing for `present`. Null when the host's doctor cannot be read, or shows no such check, so a clean window is never read from nothing. PURE.
 * @param spec the `doctor` spec
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
function doctorSightings(spec: Extract<WindowedSpec, { kind: "doctor" }>, facts: ObserveFacts, now: number): Sighting[] | null {
  const { host, pass } = spec;
  const named = namedLines(spec, facts);
  if (named.length === 0) return null;
  return named.filter((line) => line.ok === (pass === "present")).map((line) => ({ id: `${host}:${line.name}`, at: line.at ?? now, text: `${host} doctor: ${line.name} ${line.ok ? "ok" : "not ok"}${line.detail === "" ? "" : ` (${line.detail})`}` }));
}

/**
 * Whether any open board check watches a source that is read from outside the queue, so the sweep reads it only then: the code host's workflow runs, a host's doctor, a repository's releases. PURE.
 * @param file the board's checks
 */
export const watchedSources = (file: ChecksFile): ReadonlySet<WindowedSpec["kind"]> =>
  new Set(Object.values(file.checks).flatMap((check) => {
    const watch = windowedWatchOf(check);
    return watch !== null && isWindowed(watch.spec) ? [watch.spec.kind] : [];
  }));

/**
 * What any spec watches for, as a ticket's Run detail says it. PURE.
 * @param spec the event, merge or wait the check watches for
 */
export function describeObserve(spec: ObserveSpec): string {
  switch (spec.kind) {
    case "sweep-ticket": return `a ticket filed by the dependency sweep${spec.scope === undefined ? "" : ` for ${spec.scope}`}`;
    case "review": return `a review on ${spec.url}`;
    case "queue-merge": return `a pull request merged in ${spec.repository} with no person`;
    case "wake": return `the board waking a run on its declared wait${spec.wait === undefined ? "" : ` (${spec.wait})`}`;
    case "ci-total": return describeSpec(spec);
    default: return `${spec.pass === "absent" ? "no " : ""}${describeSpec(spec).replace(/^an? /, "")} within ${windowWords(spec.windowMs)}`;
  }
}
