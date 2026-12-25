// @ts-check
/** Reads a plan's `Observe:` field, with its `Pass:` and `Window:` fields, into a check's spec, or says why the text is not one. */
import type { Wait } from "../../wait-on/wait-types.ts";
import type { RunEventKind } from "../../queue/run-log.types.ts";
import { CI_TOTAL_WINDOW_MIN_MS, DAY_MS, HOUR_MS, LOOP_HOUR_WINDOW_MIN_MS, MINUTE_MS, PULL_URL, WINDOW_MAX_MS, WINDOWED_KINDS, type ObserveSpec, type PassMode, type Windowed, type WindowedSpec } from "./watch-model.ts";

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
    case "ci-total": case "loop-hour": return argumentlessSpec(kind, args, fields);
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

function argumentlessSpec(kind: string, args: readonly string[], fields: ObserveFields): WindowedSpec | string {
  if (args.length > 0) return unknownSpecOf(kind, args);
  return kind === "ci-total"
    ? presentSpecWithWindow("ci-total", fields, { ms: CI_TOTAL_WINDOW_MIN_MS, words: "14d, the two weeks it compares" })
    : presentSpecWithWindow("loop-hour", fields, { ms: LOOP_HOUR_WINDOW_MIN_MS, words: "1h, the hour it judges" });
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
