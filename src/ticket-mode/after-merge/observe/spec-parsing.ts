// @ts-check
/** Reads a plan's `Observe:` field, with its `Pass:` and `Window:` fields, into a check's spec, or says why the text is not one. */
import type { Wait } from "../../wait-on/index.types.ts";
import type { ObserveFields } from "./spec-parsing.types.ts";
import { OBSERVE_FORMS } from "./spec-parsing/observe-forms.ts";
import { REPOSITORY, windowedSpec } from "./spec-parsing/windowed-specs.ts";
import { PULL_URL, WINDOWED_KINDS } from "./watch-model.ts";
import type { ObserveSpec } from "./watch-model.types.ts";

const SCOPE = /^[^:\s]+:\S+$/;
const WAIT_KINDS: readonly string[] = ["fleetJob", "ciRun", "pullRequest", "ticket"] satisfies readonly Wait["kind"][];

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
    case "sweep-ticket": { return sweepTicketSpec(commandArguments, unknown); }
    case "review": { return reviewSpec(commandArguments, unknown); }
    case "queue-merge": { return queueMergeSpec(commandArguments, unknown); }
    case "wake": { return wakeSpec(commandArguments, unknown); }
    default: { return unknown; }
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
 * Words as a plan writes them: separated by white space, a double-quoted run being one word. PURE.
 * @param text the text the plan gives
 */
function wordsOf(text: string): string[] {
  return text.matchAll(/"([^"]*)"|(\S+)/g).map(([, quoted, bare]) => quoted ?? bare).toArray();
}
