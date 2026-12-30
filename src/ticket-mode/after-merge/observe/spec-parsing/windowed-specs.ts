// @ts-check
/** Reads the specs watched over a window, which take `Pass:` and `Window:` fields, or says why the words are not one. */
import type { RunEventKind } from "../../../queue/run-log.types.ts";
import type { ObserveFields } from "../spec-parsing.types.ts";
import { CI_TOTAL_WINDOW_MIN_MS, LOOP_HOUR_WINDOW_MIN_MS } from "../watch-model.ts";
import type { PassMode, Windowed, WindowedSpec } from "../watch-model.types.ts";
import { OBSERVE_FORMS } from "./observe-forms.ts";
import { parseWindow } from "./window-text.ts";
import type { WindowFloor } from "./windowed-specs.types.ts";

/** Every kind of event a run's log holds: a record, so a kind added to the log fails the typecheck here until `run-log` can name it. */
const EVERY_RUN_EVENT_KIND: Readonly<Record<RunEventKind, true>> = {
  queued: true, planned: true, started: true, round: true, "round-dropped": true, "decision-held": true, "pr-opened": true, verdict: true, rereview: true, standoff: true, cap: true, "needs-you": true, "push-check": true, "command-stopped": true, "ticket-process": true, answered: true, "pane-input": true, "auto-answered": true, published: true, merged: true,
  "base-merge": true, "cancelled-rerun": true, "tracker-write": true, "outcome-unread": true, "request-ended": true, wake: true, finished: true, resumed: true, "talk-dropped": true, dismissed: true, removed: true, requeued: true,
};

/** The kinds of event a run's log holds, which `run-log` names. */
export const RUN_EVENT_KINDS = Object.keys(EVERY_RUN_EVENT_KIND) as readonly RunEventKind[];
export const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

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
 * A spec of the second family read from its words, or why it is not one. PURE.
 * @param kind the spec's first word
 * @param commandArguments the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 */
export function windowedSpec(kind: string, commandArguments: readonly string[], fields: ObserveFields): WindowedSpec | string {
  const unknown = unknownSpecOf(kind, commandArguments);
  switch (kind) {
    case "run-log": { return runLogSpec(commandArguments, fields); }
    case "merge-queue": { return mergeQueueSpec(commandArguments, fields, unknown); }
    case "ci-history": { return ciHistorySpec(commandArguments, fields, unknown); }
    case "doctor": { return doctorSpec(commandArguments, fields, unknown); }
    case "stack-merge": { return stackMergeSpec(commandArguments, fields, unknown); }
    case "ci-total": case "loop-hour": { return argumentlessSpec(kind, commandArguments, fields); }
    default: { return releaseAssetsSpec(commandArguments, fields, unknown); }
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
