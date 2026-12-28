// @ts-check
/** Reads a plan's `Observe:` field, with its `Pass:` and `Window:` fields, into a check's spec, or says why the text is not one. */
import type { RunEventKind } from "../../queue/run-log.types.ts";
import type { Wait } from "../../wait-on/index.types.ts";
import type { ObserveFields, WindowFloor } from "./spec-parsing.types.ts";
import { CI_TOTAL_WINDOW_MIN_MS, DAY_MS, HOUR_MS, LOOP_HOUR_WINDOW_MIN_MS, MINUTE_MS, PULL_URL, WINDOW_MAX_MS, WINDOWED_KINDS } from "./watch-model.ts";
import type { ObserveSpec, PassMode, Windowed, WindowedSpec } from "./watch-model.types.ts";

/** The specs, as a plan writes them: the kind, then its one argument. */
export const OBSERVE_FORMS = [
  "sweep-ticket [<repo>:<package>]", "review <pull request URL>", "queue-merge <owner/repo>", "wake [fleetJob|ciRun|pullRequest|ticket]",
  "run-log <event kind> [<text>]", "merge-queue <owner/repo> [<failed job>]", "ci-history <owner/repo> <workflow> [<branch>]", "doctor <host> <check>", "release-assets <owner/repo> <asset> [<count>]", "stack-merge <owner/repo>", "ci-total", "loop-hour",
] as const;

/** Every kind of event a run's log holds: a record, so a kind added to the log fails the typecheck here until `run-log` can name it. */
const EVERY_RUN_EVENT_KIND: Readonly<Record<RunEventKind, true>> = {
  queued: true, planned: true, started: true, round: true, "round-dropped": true, "decision-held": true, "pr-opened": true, verdict: true, rereview: true, standoff: true, cap: true, "needs-you": true, "push-check": true, "command-stopped": true, "ticket-process": true, answered: true, "pane-input": true, "auto-answered": true, published: true, merged: true,
  "base-merge": true, "cancelled-rerun": true, "tracker-write": true, "outcome-unread": true, wake: true, finished: true, resumed: true, "talk-dropped": true, dismissed: true, removed: true, requeued: true,
};

/** The kinds of event a run's log holds, which `run-log` names. */
export const RUN_EVENT_KINDS = Object.keys(EVERY_RUN_EVENT_KIND) as readonly RunEventKind[];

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
 * @param commandArguments the words after the kind
 * @param least the fewest arguments the spec may have
 * @param most the most arguments the spec may have
 */
const hasArguments = (commandArguments: readonly string[], least: number, most: number): boolean => commandArguments.length >= least && commandArguments.length <= most;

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
  const [kind, ...commandArguments] = words;
  if (WINDOWED_KINDS.includes(kind)) return windowedSpec(kind, commandArguments, fields);
  if (fields.pass !== undefined || fields.window !== undefined) return `\`${kind ?? ""}\` takes no Pass or Window: they belong to ${WINDOWED_KINDS.map((each) => `\`${each}\``).join(", ")}`;
  const unknown = `\`${text.trim()}\` is not one of ${OBSERVE_FORMS.map((form) => `\`${form}\``).join(", ")}`;
  return firstFamilySpec(kind, commandArguments, unknown);
}

/**
 * A spec of the first family -- an event that has to happen, taking neither Pass nor Window -- read from
 * its kind and arguments, or why it is not one of them.
 *
 * @param kind the spec's first word, when the text had one
 * @param commandArguments the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function firstFamilySpec(kind: string | undefined, commandArguments: readonly string[], unknown: string): ObserveSpec | string {
  switch (kind) {
    case "sweep-ticket": { return sweepTicketSpec(commandArguments, unknown);
    }
    case "review": { return reviewSpec(commandArguments, unknown);
    }
    case "queue-merge": { return queueMergeSpec(commandArguments, unknown);
    }
    case "wake": { return wakeSpec(commandArguments, unknown);
    }
    default: { return unknown;
    }
  }
}

/**
 * The `sweep-ticket` spec: no argument, or exactly one `owner:repo` scope.
 *
 * @param commandArguments the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function sweepTicketSpec(commandArguments: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = commandArguments;
  if (commandArguments.length === 0) return { kind: "sweep-ticket" };
  return commandArguments.length === 1 && SCOPE.test(argument) ? { kind: "sweep-ticket", scope: argument } : unknown;
}

/**
 * The `review` spec: exactly one pull request URL.
 *
 * @param commandArguments the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function reviewSpec(commandArguments: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = commandArguments;
  return commandArguments.length === 1 && PULL_URL.test(argument) ? { kind: "review", url: argument } : unknown;
}

/**
 * The `queue-merge` spec: exactly one `owner/name` repository.
 *
 * @param commandArguments the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function queueMergeSpec(commandArguments: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = commandArguments;
  return commandArguments.length === 1 && REPOSITORY.test(argument) ? { kind: "queue-merge", repository: argument } : unknown;
}

/**
 * The `wake` spec: no argument, or exactly one wait kind.
 *
 * @param commandArguments the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function wakeSpec(commandArguments: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = commandArguments;
  if (commandArguments.length === 0) return { kind: "wake" };
  return commandArguments.length === 1 && WAIT_KINDS.includes(argument) ? { kind: "wake", wait: argument as Wait["kind"] } : unknown;
}

/**
 * A spec of the second family read from its words, or why it is not one. PURE.
 * @param kind the spec's first word
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 */
function windowedSpec(kind: string, commandArguments: readonly string[], fields: ObserveFields): WindowedSpec | string {
  const unknown = unknownSpecOf(kind, commandArguments);
  switch (kind) {
    case "run-log": { return runLogSpec(commandArguments, fields);
    }
    case "merge-queue": { return mergeQueueSpec(commandArguments, fields, unknown);
    }
    case "ci-history": { return ciHistorySpec(commandArguments, fields, unknown);
    }
    case "doctor": { return doctorSpec(commandArguments, fields, unknown);
    }
    case "stack-merge": { return stackMergeSpec(commandArguments, fields, unknown);
    }
    case "ci-total": case "loop-hour": { return argumentlessSpec(kind, commandArguments, fields);
 }
    default: { return releaseAssetsSpec(commandArguments, fields, unknown);
    }
  }
}

/**
 * Why `[kind, ...commandArguments]` is not the form the spec is read as: the form is the declared one the kind starts
 * with, else the kind itself.
 *
 * @param kind the spec's first word
 * @param commandArguments the words after the kind
 * @returns the refusal naming the form
 */
function unknownSpecOf(kind: string, commandArguments: readonly string[]): string {
  const form = OBSERVE_FORMS.find((each) => each.startsWith(kind)) ?? kind;
  return `\`${[kind, ...commandArguments].join(" ")}\` is not \`${form}\``;
}

/**
 * The `run-log` spec: an event kind that has to happen, with an optional `match` text and a window of
 * `absent` or `present`.
 *
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @returns the spec, or why it is not one
 */
function runLogSpec(commandArguments: readonly string[], fields: ObserveFields): WindowedSpec | string {
  const [first] = commandArguments;
  if (!RUN_EVENT_KINDS.includes(first as RunEventKind)) return `\`run-log\` names the event kind "${first ?? ""}", which is not one of ${RUN_EVENT_KINDS.join(", ")}`;
  const rest = commandArguments.slice(1).join(" ");
  const window = windowedOf(fields, "run-log", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "run-log", event: first as RunEventKind, ...(rest !== "" && { match: rest }), ...window };
}

/**
 * The `merge-queue` spec: an `owner/name` repository, with an optional `match` text and a window of
 * `absent` or `present`.
 *
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function mergeQueueSpec(commandArguments: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first] = commandArguments;
  if (first === undefined || !REPOSITORY.test(first)) return unknown;
  const rest = commandArguments.slice(1).join(" ");
  const window = windowedOf(fields, "merge-queue", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "merge-queue", repository: first, ...(rest !== "" && { match: rest }), ...window };
}

/**
 * The `ci-history` spec: an `owner/name` repository and a workflow, with an optional branch and a window
 * of `absent` or `present`.
 *
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function ciHistorySpec(commandArguments: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second, third] = commandArguments;
  if (!isRepository(first) || !hasArguments(commandArguments, 2, 3)) return unknown;
  const window = windowedOf(fields, "ci-history", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "ci-history", repository: first, workflow: second, ...(third !== undefined && { branch: third }), ...window };
}

/**
 * The `doctor` spec: a host and a check, with a window of `absent` or `present`.
 *
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function doctorSpec(commandArguments: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second] = commandArguments;
  if (!hasArguments(commandArguments, 2, 2)) return unknown;
  const window = windowedOf(fields, "doctor", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "doctor", host: first, check: second, ...window };
}

/**
 * The `stack-merge` spec: an `owner/name` repository, with a window that must be `present`.
 *
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function stackMergeSpec(commandArguments: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first] = commandArguments;
  if (!isRepository(first) || !hasArguments(commandArguments, 1, 1)) return unknown;
  const window = windowedOf(fields, "stack-merge", ["present"]);
  return typeof window === "string" ? window : { kind: "stack-merge", repository: first, ...window };
}

/**
 * The `release-assets` spec: an `owner/name` repository, an asset, an optional count and a window that
 * must be `present`. It is the form the second family's kinds end at.
 *
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function releaseAssetsSpec(commandArguments: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second, third] = commandArguments;
  if (!isRepository(first) || !hasArguments(commandArguments, 2, 3) || !isCount(third)) return unknown;
  const window = windowedOf(fields, "release-assets", ["present"]);
  return typeof window === "string" ? window : { kind: "release-assets", repository: first, asset: second, count: Number(third ?? 1), ...window };
}

/**
 * The `ci-total` or `loop-hour` spec, which takes no argument and passes on something happening.
 *
 * @param kind the spec's first word
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @returns the spec, or why it is not one
 */
function argumentlessSpec(kind: string, commandArguments: readonly string[], fields: ObserveFields): WindowedSpec | string {
  if (commandArguments.length > 0) return unknownSpecOf(kind, commandArguments);
  return kind === "ci-total"
    ? presentSpecWithWindow("ci-total", fields, { ms: CI_TOTAL_WINDOW_MIN_MS, words: "14d, the two weeks it compares" })
    : presentSpecWithWindow("loop-hour", fields, { ms: LOOP_HOUR_WINDOW_MIN_MS, words: "1h, the hour it judges" });
}

/** The `kind` of spec that only passes on something happening and takes no argument, read from its `fields` with a window of at least `least`, its length and the words for it, or why they are not that. PURE. */
function presentSpecWithWindow(kind: "ci-total" | "loop-hour", fields: ObserveFields, least: WindowFloor): WindowedSpec | string {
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
  const ms = Number(count) * (unit === "m" ? MINUTE_MS : (unit === "h" ? HOUR_MS : DAY_MS));
  if (ms <= 0) return "the window is empty";
  return ms > WINDOW_MAX_MS ? "the window is longer than 31 days" : ms;
}

/**
 * Words as a plan writes them: separated by white space, a double-quoted run being one word. PURE.
 * @param text the text the plan gives
 */
function wordsOf(text: string): string[] {
  return text.matchAll(/"([^"]*)"|(\S+)/g).map(([, quoted, bare]) => quoted ?? bare).toArray();
}
